// Worker-side DB access: the service-role client plus the
// single-account resolution (D-001: one business, one WhatsApp number
// per installation).

import { createClient, type SupabaseClient } from '@supabase/supabase-js'
import { log } from './logger'

export interface AccountContext {
  accountId: string
  /**
   * The account's owner — sender-of-record for rows that need a NOT
   * NULL user_id FK (same role the Meta config's user_id played).
   */
  ownerUserId: string
  /** The inbound-media mirror setting (default on). */
  mirrorInboundMedia: boolean
}

export function createServiceClient(
  supabaseUrl: string,
  serviceRoleKey: string,
): SupabaseClient {
  return createClient(supabaseUrl, serviceRoleKey, {
    auth: { persistSession: false, autoRefreshToken: false },
  })
}

/**
 * Resolve the installation's single account. WORKER_ACCOUNT_ID wins
 * when set; otherwise the first account row is the tenant (there is
 * exactly one in a commercial install; onboarding creates it).
 *
 * Also reads the account's owner (account_members role 'owner') as
 * the sender-of-record, and the mirror_inbound_media setting. The
 * whatsapp_config row that carried the setting is dropped at the
 * Phase 3 exit (migration 072); until then it is the setting's home.
 */
export async function resolveAccountContext(
  db: SupabaseClient,
  forcedAccountId: string | null,
): Promise<AccountContext | null> {
  let accountId = forcedAccountId ?? null

  if (!accountId) {
    const { data: accounts, error } = await db
      .from('accounts')
      .select('id')
      .order('created_at', { ascending: true })
      .limit(1)
    if (error) {
      log('error', 'account:lookup_failed', { error: error.message })
      return null
    }
    accountId = accounts?.[0]?.id ?? null
    if (!accountId) {
      return null
    }
  }

  // Owner = sender-of-record for pipeline inserts. Fall back to the
  // earliest member (should not happen — onboarding creates the
  // owner's membership in the same transaction).
  const { data: ownerRow, error: ownerError } = await db
    .from('account_members')
    .select('user_id')
    .eq('account_id', accountId)
    .eq('role', 'owner')
    .order('created_at', { ascending: true })
    .limit(1)
    .maybeSingle()
  if (ownerError || !ownerRow?.user_id) {
    log('warn', 'account:owner_missing', {
      accountId,
      error: ownerError?.message ?? 'no owner membership row',
    })
    const { data: anyMember } = await db
      .from('account_members')
      .select('user_id')
      .eq('account_id', accountId)
      .order('created_at', { ascending: true })
      .limit(1)
      .maybeSingle()
    if (!anyMember?.user_id) {
      log('error', 'account:no_members', { accountId })
      return null
    }
    return withSettings(db, accountId, anyMember.user_id)
  }

  return withSettings(db, accountId, ownerRow.user_id)
}

async function withSettings(
  db: SupabaseClient,
  accountId: string,
  ownerUserId: string,
): Promise<AccountContext> {
  const { data: config } = await db
    .from('whatsapp_config')
    .select('mirror_inbound_media')
    .eq('account_id', accountId)
    .maybeSingle()
  // Undefined on a pre-039 row or a missing row — default ON, the
  // same default the inbound pipeline applies.
  return {
    accountId,
    ownerUserId,
    mirrorInboundMedia: config?.mirror_inbound_media !== false,
  }
}
