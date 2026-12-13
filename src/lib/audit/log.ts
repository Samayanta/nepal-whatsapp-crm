/**
 * Audit log (P5-03): a durable, append-only trail of
 * security-relevant actions — WhatsApp lifecycle, membership and
 * account changes. Rows land in `audit_logs` (migration 073) via the
 * service role; RLS lets owners/admins read their account's trail
 * and nobody write.
 */

import { createClient, type SupabaseClient } from '@supabase/supabase-js';

/** Every action the system records. Extend the union, never reuse a
 *  label for a different meaning — the string IS the contract. */
export type AuditAction =
  | 'whatsapp.pairing_started'
  | 'whatsapp.logged_out'
  | 'whatsapp.session_reset'
  | 'whatsapp.connected'
  | 'account.renamed'
  | 'invitation.created'
  | 'invitation.revoked'
  | 'invitation.redeemed'
  | 'member.role_changed'
  | 'member.removed'
  | 'ownership.transferred'
  | 'api_key.created'
  | 'api_key.revoked';

export interface AuditEntry {
  accountId: string;
  action: AuditAction;
  /** NULL = system actor (the WhatsApp worker, cron, …). */
  actorUserId?: string | null;
  targetType?: string | null;
  targetId?: string | null;
  metadata?: Record<string, unknown>;
}

// Lazy module-level service client (the same pattern the whatsapp
// config route uses). Callers that already hold an admin client pass
// it in; everyone else gets the shared one.
let _adminClient: SupabaseClient | null = null;

function adminClient(): SupabaseClient {
  if (!_adminClient) {
    _adminClient = createClient(
      process.env.NEXT_PUBLIC_SUPABASE_URL!,
      process.env.SUPABASE_SERVICE_ROLE_KEY!
    );
  }
  return _adminClient;
}

/**
 * Append one audit row. Deliberately fire-and-forget: an audit
 * failure must never break the action being audited — errors are
 * logged, never thrown. Await it only in tests.
 */
export async function writeAudit(
  entry: AuditEntry,
  db: SupabaseClient = adminClient()
): Promise<void> {
  try {
    const { error } = await db.from('audit_logs').insert({
      account_id: entry.accountId,
      actor_user_id: entry.actorUserId ?? null,
      action: entry.action,
      target_type: entry.targetType ?? null,
      target_id: entry.targetId ?? null,
      metadata: entry.metadata ?? {},
    });
    if (error) {
      console.error('[audit] insert failed:', error.message);
    }
  } catch (err) {
    console.error('[audit] insert threw:', err);
  }
}
