import type { InteractiveMessagePayload } from '@/lib/whatsapp/interactive';
import { getMessagingAdapter } from '@/lib/messaging';
import type { SendKind } from '@/lib/messaging/types';
import {
  engineSendInteractiveButtons,
  engineSendInteractiveList,
} from '@/lib/flows/meta-send';
import {
  persistBotMessage,
  resolveEngineRecipient,
  sendWithPhoneVariants,
} from '@/lib/whatsapp/engine-send';
import {
  resolveTemplateRow,
  templateContentText,
  templateHeaderMediaUrl,
} from '@/lib/whatsapp/template-body';
import { supabaseAdmin } from './admin-client';

// ------------------------------------------------------------
// Automation-side messaging sender.
//
// Mirrors the logic in src/app/api/whatsapp/send/route.ts but uses
// the service-role client (engine has no cookies) and accepts the
// user / conversation / contact identifiers the engine already has
// on hand. Kept here (rather than refactoring the user-facing send
// route) to avoid risk to the working manual-send path — they can
// converge in a later refactor.
//
// Phase 2 (P2-08): the send itself goes through the messaging
// adapter seam (getMessagingAdapter) — the transport is chosen by
// MESSAGING_PROVIDER, not by this file.
// ------------------------------------------------------------

interface SendTextArgs {
  /** Account-level tenancy key. Drives contact + whatsapp_config
   *  lookups so an automation authored by user A still sends through
   *  the WhatsApp number user B saved on the same account. */
  accountId: string;
  /** Original author of the automation/flow — used for INSERT audit
   *  columns (messages.sender_id-ish) and for resolving the agent's
   *  identity in logs. Not consulted for tenancy. */
  userId: string;
  conversationId: string;
  contactId: string;
  text: string;
}

interface SendTemplateArgs {
  accountId: string;
  userId: string;
  conversationId: string;
  contactId: string;
  templateName: string;
  language?: string;
  params?: string[];
}

export async function engineSendText(
  args: SendTextArgs
): Promise<{ whatsapp_message_id: string }> {
  return sendViaMeta({ ...args, kind: 'text' });
}

export async function engineSendTemplate(
  args: SendTemplateArgs
): Promise<{ whatsapp_message_id: string }> {
  return sendViaMeta({ ...args, kind: 'template' });
}

interface SendInteractiveArgs {
  accountId: string;
  userId: string;
  conversationId: string;
  contactId: string;
  payload: InteractiveMessagePayload;
}

/**
 * Send an interactive (reply-buttons or list) message from the
 * automation engine.
 *
 * Delegates to the Flows interactive senders
 * (`engineSendInteractiveButtons` / `engineSendInteractiveList`), which
 * already own the account-scoped lookup, phone-variant retry, and the
 * `messages` insert with `interactive_payload` + `sender_type='bot'`.
 * Both engines want identical behaviour here, so there's one
 * implementation rather than a second hand-rolled copy that could drift.
 */
export async function engineSendInteractive(
  args: SendInteractiveArgs
): Promise<{ whatsapp_message_id: string }> {
  const { payload, accountId, userId, conversationId, contactId } = args;
  const common = { accountId, userId, conversationId, contactId };
  if (payload.kind === 'buttons') {
    return engineSendInteractiveButtons({
      ...common,
      bodyText: payload.body,
      headerText: payload.header,
      footerText: payload.footer,
      buttons: payload.buttons,
    });
  }
  return engineSendInteractiveList({
    ...common,
    bodyText: payload.body,
    buttonLabel: payload.button_label,
    headerText: payload.header,
    footerText: payload.footer,
    sections: payload.sections,
  });
}

type SendInput =
  (SendTextArgs & { kind: 'text' }) | (SendTemplateArgs & { kind: 'template' });

async function sendViaMeta(
  input: SendInput
): Promise<{ whatsapp_message_id: string }> {
  const db = supabaseAdmin();

  const recipient = await resolveEngineRecipient(db, input);

  // Local template row. A missing row is fine: the send still goes
  // out, we just can't reconstruct the text the customer saw.
  const resolvedTemplate =
    input.kind === 'template'
      ? await resolveTemplateRow(
          db,
          input.accountId,
          input.templateName,
          input.language
        )
      : null;
  const templateRow = resolvedTemplate?.row ?? null;

  // Resolve a template to the concrete content every provider can
  // send (substituted body + header media). Providers with an
  // approval-bound template concept (Meta) additionally receive the
  // passthrough below and send the registered template; providers
  // without one (the Phase 3 Baileys engine) send this resolved form.
  const resolvedTemplateBody =
    input.kind === 'template'
      ? templateContentText(templateRow, input.params ?? [])
      : null;
  const resolvedTemplateMedia =
    input.kind === 'template' ? templateHeaderMediaUrl(templateRow) : null;
  const adapterKind: SendKind =
    input.kind === 'template' &&
    resolvedTemplateMedia &&
    (templateRow?.header_type === 'image' ||
      templateRow?.header_type === 'video' ||
      templateRow?.header_type === 'document')
      ? (templateRow!.header_type as SendKind)
      : 'text';

  const adapter = getMessagingAdapter(db);

  const attempt = async (phone: string): Promise<string> => {
    const result = await adapter.send({
      accountId: input.accountId,
      to: phone,
      kind: input.kind === 'template' ? adapterKind : 'text',
      text: input.kind === 'text' ? input.text : resolvedTemplateBody,
      mediaUrl: input.kind === 'template' ? resolvedTemplateMedia : null,
      template:
        input.kind === 'template'
          ? {
              name: input.templateName,
              language: resolvedTemplate!.language,
              params: input.params ?? [],
              row: templateRow,
            }
          : null,
    });
    return result.providerMessageId;
  };

  const waMessageId = await sendWithPhoneVariants(db, recipient, attempt);

  const content_type = input.kind === 'template' ? 'template' : 'text';
  // Templates persist the substituted body, same as the manual and
  // public-API send paths. This was unconditionally null, so every
  // automation template send rendered as an empty bubble (issue #483).
  const content_text =
    input.kind === 'text'
      ? input.text
      : templateContentText(templateRow, input.params ?? []);
  const template_name = input.kind === 'template' ? input.templateName : null;

  await persistBotMessage(db, {
    accountId: input.accountId,
    conversationId: input.conversationId,
    row: {
      content_type,
      content_text,
      media_url: templateHeaderMediaUrl(templateRow),
      template_name,
      message_id: waMessageId,
      status: 'sent',
    },
    lastMessageText:
      input.kind === 'template'
        ? (content_text ?? `[template:${input.templateName}]`)
        : input.text,
  });

  return { whatsapp_message_id: waMessageId };
}
