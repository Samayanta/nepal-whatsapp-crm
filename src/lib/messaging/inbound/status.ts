// ============================================================
// Inbound status updates (receipts for OUR outbound messages).
//
// Extracted verbatim from the former webhook route (Phase 2),
// renamed handleStatusUpdate → applyStatusUpdate with the db
// client injected. Provider-neutral in effect: it keys off the
// provider message id and a normalized status vocabulary
// (sent / delivered / read / failed); the Meta webhook feeds it
// today and the Baileys worker's receipt mapper feeds it in
// Phase 3.
// ============================================================

import type { SupabaseClient } from '@supabase/supabase-js';

import { applyMessageStatus } from '@/lib/whatsapp/message-status-sync';
import { applyBroadcastRecipientStatus } from '@/lib/whatsapp/broadcast-recipient-webhook';
import { dispatchWebhookEvent } from '@/lib/webhooks/deliver';
import type { MetaError } from './types';

/** Meta epoch-seconds string → ISO, or null when unparseable. */
export function metaTimestampToIso(timestamp: string): string | null {
  const seconds = Number.parseInt(timestamp, 10);
  return Number.isFinite(seconds)
    ? new Date(seconds * 1000).toISOString()
    : null;
}

export interface InboundStatusUpdate {
  id: string;
  status: string;
  timestamp: string;
  recipient_id: string;
  errors?: MetaError[];
}

export async function applyStatusUpdate(
  db: SupabaseClient,
  status: InboundStatusUpdate,
  accountId: string | null
) {
  // Meta's reason for a failed send (#535). Only read on `failed`; a
  // later non-failed status for the same wamid leaves the error
  // columns alone rather than clearing them, so the reason survives.
  const failure =
    status.status === 'failed' && status.errors?.[0]
      ? {
          code: status.errors[0].code,
          title: status.errors[0].title,
          details: status.errors[0].error_data?.details ?? null,
        }
      : null;

  if (failure) {
    console.warn(
      `WhatsApp message ${status.id} failed: [${failure.code}] ${failure.title}` +
        (failure.details ? ` — ${failure.details}` : '')
    );
  }

  const advancedMessages = accountId
    ? await applyMessageStatus(db, accountId, {
        wamid: status.id,
        status: status.status,
        failure,
        statusAt: metaTimestampToIso(status.timestamp),
      })
    : [];

  // Webhook fan-out for this status change happens at the END of this
  // handler (after the broadcast mirror below), so a slow subscriber
  // endpoint can't delay the broadcast_recipients update.

  // 2) Mirror onto broadcast_recipients via whatsapp_message_id
  //    (added in migration 003). The aggregate trigger on
  //    broadcast_recipients re-derives the parent broadcast's
  //    sent/delivered/read/failed counts automatically.
  await applyBroadcastRecipientStatus(db, {
    whatsappMessageId: status.id,
    status: status.status,
    occurredAt: new Date(parseInt(status.timestamp) * 1000).toISOString(),
    failure,
  });

  // 3) Webhook fan-out for messages we store (inbox / API sends).
  //    Runs last so a slow subscriber can't delay the mirrors above.
  if (!accountId) return;
  for (const advanced of advancedMessages) {
    await dispatchWebhookEvent(db, accountId, 'message.status_updated', {
      whatsapp_message_id: status.id,
      conversation_id: advanced.conversation_id,
      status: status.status,
    });
  }
}
