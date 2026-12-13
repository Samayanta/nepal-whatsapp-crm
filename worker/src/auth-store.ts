// DB-backed, encrypted Baileys AuthState (DECISIONS D-019).
//
// Baileys persists two things:
//   1. `creds` — the AuthenticationCreds object (noise keys, identity,
//      the registered phone, pairing state)
//   2. signal keys — a typed set { pre-key, session, sender-key, … }
//      each addressed by (type, id)
//
// Both live in whatsapp_session_keys (migration 070), AES-256-GCM
// encrypted with the existing keyring (src/lib/whatsapp/encryption.ts
// — unchanged, `secrets:reencrypt` keeps working):
//   row('creds')        ← envelope(creds)
//   row('<type>-<id>')  ← envelope(value)
// One backup path (pg_dump covers the WhatsApp session), nothing on
// disk, nothing in Git.

import {
  initAuthCreds,
  type AuthenticationCreds,
  type AuthenticationState,
  type SignalDataSet,
  type SignalDataTypeMap,
  type SignalKeyStore,
} from '@whiskeysockets/baileys';
import type { SupabaseClient } from '@supabase/supabase-js';
import { decrypt, encrypt } from '@/lib/whatsapp/encryption';
import { log } from './logger';

const CREDS_ROW_KEY = 'creds';
const CHUNK_SIZE = 100;

// ---------------------------------------------------------------------------
// Serialization. Signal values carry binary (Uint8Array/Buffer) inside
// plain JSON objects. Tagged-base64 envelope round-trips them exactly.
// ---------------------------------------------------------------------------

interface BinaryTag {
  __baileysB64: string;
}

function replacer(_key: string, value: unknown): unknown {
  if (value instanceof Uint8Array) {
    return {
      __baileysB64: Buffer.from(value).toString('base64'),
    } satisfies BinaryTag;
  }
  return value;
}

function reviver(_key: string, value: unknown): unknown {
  if (
    value &&
    typeof value === 'object' &&
    !Array.isArray(value) &&
    '__baileysB64' in (value as Record<string, unknown>) &&
    typeof (value as BinaryTag).__baileysB64 === 'string'
  ) {
    return new Uint8Array(
      Buffer.from((value as BinaryTag).__baileysB64, 'base64')
    );
  }
  return value;
}

export function serialize(value: unknown): string {
  return JSON.stringify(value, replacer);
}

export function deserialize<T>(text: string): T {
  return JSON.parse(text, reviver) as T;
}

// ---------------------------------------------------------------------------
// The store.
// ---------------------------------------------------------------------------

function rowKey(type: string, id: string): string {
  return `${type}-${id}`;
}

/**
 * Implements Baileys' SignalKeyStore over whatsapp_session_keys.
 * `get` may be called concurrently by Baileys; reads are stateless,
 * writes are per-row upserts, so no locking is needed beyond Postgres.
 */
export class DbAuthStore implements SignalKeyStore {
  readonly db: SupabaseClient;
  readonly accountId: string;

  constructor(db: SupabaseClient, accountId: string) {
    this.db = db;
    this.accountId = accountId;
  }

  /** Load creds, or a fresh (unpaired) set when none exist. */
  async loadCreds(): Promise<AuthenticationCreds> {
    const { data, error } = await this.db
      .from('whatsapp_session_keys')
      .select('data_encrypted')
      .eq('account_id', this.accountId)
      .eq('key', CREDS_ROW_KEY)
      .maybeSingle();

    if (error) {
      log('warn', 'auth:creds_read_failed', { error: error.message });
      return initAuthCreds();
    }
    if (!data) return initAuthCreds();

    try {
      return deserialize<AuthenticationCreds>(decrypt(data.data_encrypted));
    } catch (err) {
      // Corrupt ciphertext / rotated key mismatch: the session cannot
      // be trusted; treat as unpaired. logout() semantics clear the
      // rows when the admin re-pairs.
      log('error', 'auth:creds_decrypt_failed', {
        error: err instanceof Error ? err.message : String(err),
      });
      return initAuthCreds();
    }
  }

  /** Persist the (partial) creds object. */
  async saveCreds(creds: AuthenticationCreds): Promise<void> {
    const { error } = await this.db.from('whatsapp_session_keys').upsert(
      {
        account_id: this.accountId,
        key: CREDS_ROW_KEY,
        data_encrypted: encrypt(serialize(creds)),
      },
      { onConflict: 'account_id,key' }
    );
    if (error) {
      log('error', 'auth:creds_write_failed', { error: error.message });
    }
  }

  /** True when a paired session exists (creds.registered + a me id). */
  async hasSession(): Promise<boolean> {
    const creds = await this.loadCreds();
    return Boolean(creds.registered && creds.me?.id);
  }

  /** Delete every session row for the account (logout / reset). */
  async clear(): Promise<void> {
    const { error } = await this.db
      .from('whatsapp_session_keys')
      .delete()
      .eq('account_id', this.accountId);
    if (error) {
      log('error', 'auth:clear_failed', { error: error.message });
      return;
    }
    log('info', 'auth:session_cleared', { accountId: this.accountId });
  }

  async get<T extends keyof SignalDataTypeMap>(
    type: T,
    ids: string[]
  ): Promise<{ [id: string]: SignalDataTypeMap[T] }> {
    const out: Record<string, SignalDataTypeMap[T]> = {};
    // Chunked IN queries — a cold boot asks for hundreds of pre-keys
    // at once and Postgres' parameter ceiling is 65535 but the URL
    // length bites first; 100 per round-trip keeps it small.
    for (let i = 0; i < ids.length; i += CHUNK_SIZE) {
      const slice = ids.slice(i, i + CHUNK_SIZE);
      const { data, error } = await this.db
        .from('whatsapp_session_keys')
        .select('key, data_encrypted')
        .eq('account_id', this.accountId)
        .in(
          'key',
          slice.map((id) => rowKey(String(type), id))
        );
      if (error) {
        log('warn', 'auth:key_read_failed', {
          type: String(type),
          error: error.message,
        });
        continue;
      }
      for (const row of data ?? []) {
        const id = row.key.slice(String(type).length + 1);
        try {
          out[id] = deserialize<SignalDataTypeMap[T]>(
            decrypt(row.data_encrypted)
          );
        } catch {
          // One undecryptable key (rotated key on legacy rows) must not
          // poison the whole get — Baileys re-creates missing keys.
          log('warn', 'auth:key_decrypt_failed', { type: String(type), id });
        }
      }
    }
    return out;
  }

  async set(data: SignalDataSet): Promise<void> {
    const upserts: {
      account_id: string;
      key: string;
      data_encrypted: string;
    }[] = [];
    const deletes: string[] = [];
    for (const [type, byId] of Object.entries(data)) {
      if (!byId) continue;
      for (const [id, value] of Object.entries(byId)) {
        const key = rowKey(type, id);
        if (value === null || value === undefined) {
          deletes.push(key);
        } else {
          upserts.push({
            account_id: this.accountId,
            key,
            data_encrypted: encrypt(serialize(value)),
          });
        }
      }
    }

    if (deletes.length > 0) {
      const { error } = await this.db
        .from('whatsapp_session_keys')
        .delete()
        .eq('account_id', this.accountId)
        .in('key', deletes);
      if (error) {
        log('error', 'auth:key_delete_failed', { error: error.message });
      }
    }
    if (upserts.length > 0) {
      const { error } = await this.db
        .from('whatsapp_session_keys')
        .upsert(upserts, { onConflict: 'account_id,key' });
      if (error) {
        log('error', 'auth:key_write_failed', {
          count: upserts.length,
          error: error.message,
        });
      }
    }
  }

  async clearAll(): Promise<void> {
    await this.clear();
  }

  /**
   * Build the AuthenticationState makeWASocket wants. The key store is
   * wrapped with makeCacheableSignalKeyStore by the socket factory —
   * this returns the raw DB store.
   */
  state(creds: AuthenticationCreds): AuthenticationState {
    return { creds, keys: this };
  }
}
