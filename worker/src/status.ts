// whatsapp_connection_state writer — the worker is the sole writer
// (migration 070, DECISIONS D-021). The app only reads this table.

import type { SupabaseClient } from '@supabase/supabase-js';
import type { ConnectionState } from '@/lib/messaging/types';
import { log } from './logger';

export interface ConnectionStatePatch {
  state: ConnectionState;
  me?: string | null;
  displayName?: string | null;
  lastErrorCode?: string | null;
  lastErrorMessage?: string | null;
  reconnectsDelta?: number;
  qrIssuedAt?: string | null;
  lastConnectedAt?: string | null;
  lastDisconnectedAt?: string | null;
}

export class ConnectionStateWriter {
  private readonly db: SupabaseClient;
  private readonly accountId: string;

  constructor(db: SupabaseClient, accountId: string) {
    this.db = db;
    this.accountId = accountId;
  }

  private async apply(patch: Record<string, unknown>): Promise<void> {
    const { error } = await this.db
      .from('whatsapp_connection_state')
      .upsert(
        { account_id: this.accountId, ...patch },
        { onConflict: 'account_id' }
      );
    if (error) {
      log('error', 'status:write_failed', {
        error: error.message,
        patch: { ...patch, me: patch.me ? '[set]' : null },
      });
    }
  }

  /** Full state transition (upserts the row if absent). */
  async write(patch: ConnectionStatePatch): Promise<void> {
    const row: Record<string, unknown> = {
      provider: 'baileys',
      state: patch.state,
    };
    if (patch.me !== undefined) row.me = patch.me;
    if (patch.displayName !== undefined) row.display_name = patch.displayName;
    if (patch.lastErrorCode !== undefined)
      row.last_error_code = patch.lastErrorCode;
    if (patch.lastErrorMessage !== undefined)
      row.last_error_message = patch.lastErrorMessage;
    if (patch.reconnectsDelta) row.reconnects = patch.reconnectsDelta;
    if (patch.qrIssuedAt !== undefined) row.qr_issued_at = patch.qrIssuedAt;
    if (patch.lastConnectedAt !== undefined)
      row.last_connected_at = patch.lastConnectedAt;
    if (patch.lastDisconnectedAt !== undefined)
      row.last_disconnected_at = patch.lastDisconnectedAt;
    await this.apply(row);
    log('info', 'status:state', { state: patch.state });
  }

  /** Heartbeat touch (≤ 30s) while connected. */
  async heartbeat(
    me: string | null,
    displayName: string | null
  ): Promise<void> {
    await this.apply({ me, display_name: displayName });
  }

  /** Bump the reconnect counter (DB-side add to avoid lost updates). */
  async recordReconnect(): Promise<void> {
    // Read-modify-write is safe here: this worker is the only writer.
    const { data } = await this.db
      .from('whatsapp_connection_state')
      .select('reconnects')
      .eq('account_id', this.accountId)
      .maybeSingle();
    const next = (data?.reconnects ?? 0) + 1;
    await this.apply({ reconnects: next });
  }
}
