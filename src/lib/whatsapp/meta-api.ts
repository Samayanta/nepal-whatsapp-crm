/**
 * Meta WhatsApp Cloud API helpers.
 *
 * Every function takes a single options object (named parameters) instead
 * of positional arguments. This was a deliberate choice after the same
 * swapped-args bug was found four times in a row with the positional form
 * (e.g. `(accessToken, phoneNumberId)` vs `(phoneNumberId, accessToken)`).
 * With named params, a typo surfaces immediately as a TypeScript error
 * instead of a runtime rejection from Meta.
 */

import { isBusinessScopedUserId } from './wa-identity';
import { metaApiBase } from './meta-version';
import { getT } from '@/lib/i18n/translate';
import { resolveMetaMediaLink } from '@/lib/storage/media-access';
import { isMediaHeaderKind } from './media-header-types';
import { isMetaMediaId, parseMetaMediaUrl } from './meta-media-url';

const ti = getT('Validation.interactive');

const META_API_BASE = metaApiBase();

export interface MetaSendResult {
  messageId: string;
}

interface MetaErrorResponse {
  error?: {
    message?: string;
    code?: number;
    error_subcode?: number;
    type?: string;
    fbtrace_id?: string;
    /** WhatsApp-specific envelope — `details` is the human-readable part. */
    error_data?: { messaging_product?: string; details?: string };
  };
}

/**
 * A Graph API failure with Meta's structured envelope preserved.
 *
 * `message` stays what it always was (Meta's `error.message`, or the
 * caller's fallback when the body wasn't JSON) so every existing
 * `err.message` consumer keeps working. The extra fields are what
 * `meta-error-explain.ts` needs to say *why* a call failed and which
 * setting to check — and what a user has to quote to Meta support
 * (`fbtrace_id`). Issue #505.
 */
export class MetaApiError extends Error {
  readonly code: number | null;
  readonly subcode: number | null;
  readonly type: string | null;
  readonly fbtraceId: string | null;
  readonly httpStatus: number;
  /** `error.error_data.details` — WhatsApp endpoints put the useful text here. */
  readonly details: string | null;

  constructor(
    message: string,
    fields: {
      code?: number | null;
      subcode?: number | null;
      type?: string | null;
      fbtraceId?: string | null;
      httpStatus: number;
      details?: string | null;
    }
  ) {
    super(message);
    this.name = 'MetaApiError';
    this.code = fields.code ?? null;
    this.subcode = fields.subcode ?? null;
    this.type = fields.type ?? null;
    this.fbtraceId = fields.fbtraceId ?? null;
    this.httpStatus = fields.httpStatus;
    this.details = fields.details ?? null;
  }
}

/**
 * Read a failed Graph response into a MetaApiError without throwing.
 * Consumes the body — call at most once per response.
 */
async function readMetaError(
  response: Response,
  fallback: string
): Promise<MetaApiError> {
  let message = fallback;
  let envelope: MetaErrorResponse['error'] | undefined;
  try {
    const data = (await response.json()) as MetaErrorResponse;
    envelope = data.error;
    if (envelope?.message) message = envelope.message;
  } catch {
    // response body wasn't JSON — keep the fallback
  }
  return new MetaApiError(message, {
    code: typeof envelope?.code === 'number' ? envelope.code : null,
    subcode:
      typeof envelope?.error_subcode === 'number'
        ? envelope.error_subcode
        : null,
    type: envelope?.type ?? null,
    fbtraceId: envelope?.fbtrace_id ?? null,
    httpStatus: response.status,
    details: envelope?.error_data?.details ?? null,
  });
}

async function throwMetaError(
  response: Response,
  fallback: string
): Promise<never> {
  throw await readMetaError(response, fallback);
}

// ============================================================
// Phone number / account — REMOVED in Phase 2 (DECISIONS D-009).
// verifyPhoneNumber / getPhoneNumberHealth / registerPhoneNumber /
// subscribeWabaToApp / listWabaPhoneNumbers / getSubscribedApps
// existed only for the Meta Cloud API onboarding flow (WABA pairing,
// number registration, webhook subscription, phone health). No
// transport we ship has these constructs; the connection state now
// lives in whatsapp_connection_state (migration 070).
// ============================================================

// ============================================================
// Sending
// ============================================================

/**
 * Address a send at either a phone number or a business-scoped user ID.
 *
 * Meta uses two mutually-exclusive fields: `to` (+ `recipient_type`)
 * for a phone number, and `recipient` for a BSUID or parent BSUID
 * (issue #519). Every send helper below routes its `to` argument
 * through this, so callers hand over whichever identifier they hold and
 * don't have to know which field Meta wants.
 *
 * The two are never ambiguous: a sanitized phone number is digits only,
 * and a BSUID always carries a two-letter prefix and a dot.
 */
function recipientFields(to: string): Record<string, unknown> {
  return isBusinessScopedUserId(to)
    ? { recipient: to.trim() }
    : { recipient_type: 'individual', to };
}

/** POST to `/messages`; throws `MetaApiError` on non-2xx. */
async function postToMessagesEndpoint(
  phoneNumberId: string,
  accessToken: string,
  body: Record<string, unknown>
): Promise<Response> {
  const url = `${META_API_BASE}/${phoneNumberId}/messages`;
  const response = await fetch(url, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${accessToken}`,
    },
    body: JSON.stringify(body),
  });
  if (!response.ok) {
    await throwMetaError(response, `Meta API error: ${response.status}`);
  }
  return response;
}

interface PostMessageArgs {
  phoneNumberId: string;
  accessToken: string;
  to: string;
  /** Meta message type; the payload is sent under the key of the same name. */
  type: string;
  payload: unknown;
  contextMessageId?: string;
}

/** Wrap `payload` in Meta's message envelope, send it, return the message id. */
async function postMessage(args: PostMessageArgs): Promise<MetaSendResult> {
  const { phoneNumberId, accessToken, to, type, payload, contextMessageId } =
    args;
  const body: Record<string, unknown> = {
    messaging_product: 'whatsapp',
    ...recipientFields(to),
    type,
    [type]: payload,
  };
  if (contextMessageId) body.context = { message_id: contextMessageId };
  const response = await postToMessagesEndpoint(
    phoneNumberId,
    accessToken,
    body
  );
  const data = await response.json();
  return { messageId: data.messages[0].id };
}

export interface SendTextMessageArgs {
  phoneNumberId: string;
  accessToken: string;
  to: string;
  text: string;
  /** Meta's message_id of the message being replied to. Adds a `context` field
   *  so WhatsApp renders the new message as a reply with a quote preview. */
  contextMessageId?: string;
}

/**
 * Send a free-form WhatsApp text message.
 * Only works inside the 24-hour customer service window.
 */
export async function sendTextMessage(
  args: SendTextMessageArgs
): Promise<MetaSendResult> {
  const { phoneNumberId, accessToken, to, text, contextMessageId } = args;
  return postMessage({
    phoneNumberId,
    accessToken,
    to,
    type: 'text',
    payload: { body: text },
    contextMessageId,
  });
}

export type MediaKind = 'image' | 'video' | 'document' | 'audio';

export interface SendMediaMessageArgs {
  phoneNumberId: string;
  accessToken: string;
  to: string;
  accountId: string;
  kind: MediaKind;
  link: string;
  /** Optional caption — Meta caps at 1024 chars. Documents + images + videos accept it; audio does NOT. */
  caption?: string;
  /** Document-only. Shown in the recipient's chat as the file name. Ignored for image/video/audio. */
  filename?: string;
  contextMessageId?: string;
}

/**
 * Send an image, video, document, or audio (voice note) via a URL.
 *
 * Used by the Flows engine's `send_media` node and the inbox composer's
 * agent-initiated media sends. Mirrors `sendTextMessage` — single fetch,
 * throws on non-2xx, returns Meta's message id.
 *
 * Audio is special-cased: Meta rejects `caption` and `filename` on audio
 * messages, so we send `{ link }` only. WhatsApp auto-renders an
 * OGG/Opus file as a playable voice note (waveform) rather than a file
 * attachment.
 */
export async function sendMediaMessage(
  args: SendMediaMessageArgs
): Promise<MetaSendResult> {
  const {
    phoneNumberId,
    accessToken,
    to,
    accountId,
    kind,
    link,
    caption,
    filename,
    contextMessageId,
  } = args;
  if (!link) throw new Error('sendMediaMessage requires a link.');

  // Meta 400s on audio captions/filenames; only documents take a filename.
  const media: Record<string, unknown> = {
    link: await resolveMetaMediaLink(link, accountId),
  };
  if (caption && kind !== 'audio') media.caption = caption;
  if (kind === 'document' && filename) media.filename = filename;

  return postMessage({
    phoneNumberId,
    accessToken,
    to,
    type: kind,
    payload: media,
    contextMessageId,
  });
}

import type { MessageTemplate } from '@/types';
import {
  buildSendComponents,
  type SendTimeParams,
} from './template-send-builder';

async function resolveTemplateHeaderLink(
  template: MessageTemplate,
  messageParams: SendTimeParams | undefined,
  accountId: string
): Promise<string | undefined> {
  const link =
    messageParams?.headerMediaUrl ?? template.header_media_url ?? undefined;
  if (
    !link ||
    messageParams?.headerMediaId ||
    !isMediaHeaderKind(template.header_type)
  ) {
    return messageParams?.headerMediaUrl;
  }
  return resolveMetaMediaLink(link, accountId);
}

export interface SendTemplateMessageArgs {
  phoneNumberId: string;
  accessToken: string;
  to: string;
  accountId: string;
  templateName: string;
  language?: string;
  /**
   * Legacy body-only params. Kept for backward compat with callers
   * that haven't migrated to the structured `template` + `messageParams`
   * pair below. New callers should pass `template` so media headers
   * and URL buttons land on the send.
   */
  params?: string[];
  /**
   * The template row from message_templates. When provided, the helper
   * builds the full components array (header + body + buttons) via
   * buildSendComponents — that's the only way image/video/document
   * headers and URL-with-variable buttons actually reach the recipient.
   */
  template?: MessageTemplate;
  /**
   * Structured per-send values. Body variables go in `body`; header
   * text variables in `headerText`; media overrides in
   * `headerMediaUrl` / `headerMediaId`; URL/COPY_CODE button values
   * in `buttonParams` keyed by index.
   */
  messageParams?: SendTimeParams;
  /** Meta's message_id of the message being replied to. */
  contextMessageId?: string;
}

/**
 * Send a pre-approved WhatsApp message template. Required outside
 * the 24-hour window and for any first-touch messaging.
 *
 * Caller paths:
 *   - Legacy: pass `params: string[]` (body only). Same behaviour as
 *     before this helper learned about media + buttons.
 *   - Structured: pass `template` (and optionally `messageParams`).
 *     The full components array is built from the row so media
 *     headers + URL buttons land correctly.
 */
export async function sendTemplateMessage(
  args: SendTemplateMessageArgs
): Promise<MetaSendResult> {
  const {
    phoneNumberId,
    accessToken,
    to,
    accountId,
    templateName,
    language = 'en_US',
    params,
    template,
    messageParams,
    contextMessageId,
  } = args;

  const templatePayload: Record<string, unknown> = {
    name: templateName,
    language: { code: language },
  };

  if (template) {
    const components = buildSendComponents(template, {
      // Legacy callers pass body values in `params`; fold them into
      // `messageParams.body` so the new path covers them too.
      body: messageParams?.body ?? params,
      headerText: messageParams?.headerText,
      headerMediaUrl: await resolveTemplateHeaderLink(
        template,
        messageParams,
        accountId
      ),
      headerMediaId: messageParams?.headerMediaId,
      buttonParams: messageParams?.buttonParams,
    });
    if (components.length > 0) {
      templatePayload.components = components;
    }
  } else if (params && params.length > 0) {
    // Legacy body-only path — no template row available.
    templatePayload.components = [
      {
        type: 'body',
        parameters: params.map((p) => ({ type: 'text', text: String(p) })),
      },
    ];
  }

  return postMessage({
    phoneNumberId,
    accessToken,
    to,
    type: 'template',
    payload: templatePayload,
    contextMessageId,
  });
}

// ============================================================
// Resumable Upload + template submission — REMOVED in Phase 2
// (DECISIONS D-009). uploadResumableMedia / submitMessageTemplate /
// editMessageTemplate / deleteMessageTemplate existed only for the
// Meta template approval lifecycle. Templates are local content now
// (message_templates rows, resolved to text/media pre-adapter); no
// provider round-trip exists.
// ============================================================

// ============================================================
// Reactions
// ============================================================

export interface SendReactionMessageArgs {
  phoneNumberId: string;
  accessToken: string;
  to: string;
  /** Meta's message_id of the message being reacted to. */
  targetMessageId: string;
  /** Single emoji, or empty string to remove an existing reaction. */
  emoji: string;
}

/**
 * Send a reaction (or removal) to a previously-exchanged message.
 * Empty `emoji` removes the reaction per Meta's spec.
 */
export async function sendReactionMessage(
  args: SendReactionMessageArgs
): Promise<MetaSendResult> {
  const { phoneNumberId, accessToken, to, targetMessageId, emoji } = args;
  return postMessage({
    phoneNumberId,
    accessToken,
    to,
    type: 'reaction',
    payload: { message_id: targetMessageId, emoji },
  });
}

// ============================================================
// Typing indicator (rides on the read receipt)
// ============================================================

export interface SendTypingIndicatorArgs {
  phoneNumberId: string;
  accessToken: string;
  /** Meta's wamid of the INBOUND message we're about to answer — must
   *  come from a received-message webhook, not one of our own sends. */
  messageId: string;
}

/**
 * Mark an inbound message as read AND show "typing…" to the customer.
 *
 * One request does both: Meta's typing indicator is a field on the
 * read-status update. The indicator clears after 25 seconds or as soon
 * as the business sends a message, whichever comes first, so there is
 * nothing to cancel. Meta asks that it only be shown when a reply is
 * actually coming.
 *   https://developers.facebook.com/docs/whatsapp/cloud-api/typing-indicators
 *
 * Returns nothing — the endpoint answers `{ success: true }` and mints
 * no message id. Callers should treat it as best-effort: a failure here
 * must never block the reply that follows.
 */
export async function sendTypingIndicator(
  args: SendTypingIndicatorArgs
): Promise<void> {
  const { phoneNumberId, accessToken, messageId } = args;
  await postToMessagesEndpoint(phoneNumberId, accessToken, {
    messaging_product: 'whatsapp',
    status: 'read',
    message_id: messageId,
    typing_indicator: { type: 'text' },
  });
}

// ============================================================
// Interactive (button replies + list messages)
// ============================================================
//
// Meta's two flavours of interactive message — used by the Flows
// engine to drive scripted chatbot menus. Caller passes plain
// JS values; helpers shape the Meta payload and enforce Meta's
// limits BEFORE the network call so the failure mode is a
// developer-facing error rather than a customer-facing one.

/**
 * Meta limits for interactive messages, hard-coded so violations
 * fail at build/save time rather than as a 400 from the Meta API
 * mid-conversation. See:
 *   https://developers.facebook.com/docs/whatsapp/cloud-api/messages/interactive-reply-buttons-messages
 *   https://developers.facebook.com/docs/whatsapp/cloud-api/messages/interactive-list-messages
 */
export const INTERACTIVE_LIMITS = {
  maxButtons: 3,
  buttonTitleMaxLength: 20,
  maxListSections: 10,
  maxListRowsTotal: 10,
  listRowTitleMaxLength: 24,
  listRowDescriptionMaxLength: 72,
  bodyMaxLength: 1024,
  footerMaxLength: 60,
  headerTextMaxLength: 60,
} as const;

export interface InteractiveButton {
  /** Stable id sent back in the webhook when tapped (≤ 256 chars). */
  id: string;
  /** Visible label (≤ 20 chars per Meta). */
  title: string;
}

export interface SendInteractiveButtonsArgs {
  phoneNumberId: string;
  accessToken: string;
  to: string;
  /** The body text — what the customer reads above the buttons. */
  bodyText: string;
  /** Optional plain-text header (≤ 60 chars). */
  headerText?: string;
  /** Optional grey footer line under the buttons (≤ 60 chars). */
  footerText?: string;
  /** 1–3 buttons. Validated against Meta's limits before sending. */
  buttons: InteractiveButton[];
  /** Meta's message_id of the message being replied to (quote preview). */
  contextMessageId?: string;
}

/**
 * Send an interactive message with up to 3 inline reply buttons. The
 * customer taps one and Meta delivers a webhook with
 * `messages[0].interactive.button_reply.id` set to the matching button.id.
 *
 * Validation throws BEFORE the network call so misconfigured flows
 * fail at save time, not during a live conversation.
 */
export async function sendInteractiveButtons(
  args: SendInteractiveButtonsArgs
): Promise<MetaSendResult> {
  const {
    phoneNumberId,
    accessToken,
    to,
    bodyText,
    headerText,
    footerText,
    buttons,
    contextMessageId,
  } = args;
  validateInteractiveBody(bodyText);
  validateInteractiveHeaderFooter(headerText, footerText);
  if (buttons.length < 1 || buttons.length > INTERACTIVE_LIMITS.maxButtons) {
    throw new Error(
      ti('buttonCount', {
        max: INTERACTIVE_LIMITS.maxButtons,
        got: buttons.length,
      })
    );
  }
  const seenButtonIds = new Set<string>();
  for (const btn of buttons) {
    if (!btn.id) throw new Error(ti('buttonMissingId'));
    // Duplicate button ids make the tapped-button webhook ambiguous —
    // Meta rejects them, and the pre-flight validator (interactive.ts)
    // rejects them too, so guard here to keep the two paths in step.
    if (seenButtonIds.has(btn.id)) {
      throw new Error(ti('duplicateButtonId', { id: btn.id }));
    }
    seenButtonIds.add(btn.id);
    if (!btn.title) throw new Error(ti('buttonMissingTitle', { id: btn.id }));
    if (btn.title.length > INTERACTIVE_LIMITS.buttonTitleMaxLength) {
      throw new Error(
        ti('buttonTitleTooLong', {
          title: btn.title,
          max: INTERACTIVE_LIMITS.buttonTitleMaxLength,
        })
      );
    }
  }

  const interactive: Record<string, unknown> = {
    type: 'button',
    body: { text: bodyText },
    action: {
      buttons: buttons.map((b) => ({
        type: 'reply',
        reply: { id: b.id, title: b.title },
      })),
    },
  };
  if (headerText) interactive.header = { type: 'text', text: headerText };
  if (footerText) interactive.footer = { text: footerText };

  return postMessage({
    phoneNumberId,
    accessToken,
    to,
    type: 'interactive',
    payload: interactive,
    contextMessageId,
  });
}

export interface InteractiveListRow {
  /** Stable id sent back in the webhook when tapped (≤ 200 chars). */
  id: string;
  /** Visible row title (≤ 24 chars per Meta). */
  title: string;
  /** Optional secondary line shown under the title (≤ 72 chars). */
  description?: string;
}

export interface InteractiveListSection {
  /** Optional section header shown above its rows. */
  title?: string;
  rows: InteractiveListRow[];
}

export interface SendInteractiveListArgs {
  phoneNumberId: string;
  accessToken: string;
  to: string;
  bodyText: string;
  /** Label of the tap-to-expand button on the message bubble. */
  buttonLabel: string;
  headerText?: string;
  footerText?: string;
  /**
   * 1–10 rows TOTAL across all sections. Meta caps the *total*, not
   * per-section. Validation enforces this before send.
   */
  sections: InteractiveListSection[];
  contextMessageId?: string;
}

/**
 * Send an interactive message with a tap-to-expand list of selectable
 * rows. Use when there are more options than the 3-button limit allows.
 * Webhook arrives with `messages[0].interactive.list_reply.id` set to
 * the matching row.id.
 */
export async function sendInteractiveList(
  args: SendInteractiveListArgs
): Promise<MetaSendResult> {
  const {
    phoneNumberId,
    accessToken,
    to,
    bodyText,
    buttonLabel,
    headerText,
    footerText,
    sections,
    contextMessageId,
  } = args;
  validateInteractiveBody(bodyText);
  validateInteractiveHeaderFooter(headerText, footerText);
  if (!buttonLabel) throw new Error(ti('listRequiresButtonLabel'));
  if (buttonLabel.length > INTERACTIVE_LIMITS.buttonTitleMaxLength) {
    throw new Error(
      ti('listButtonLabelTooLong', {
        label: buttonLabel,
        max: INTERACTIVE_LIMITS.buttonTitleMaxLength,
      })
    );
  }
  if (
    sections.length < 1 ||
    sections.length > INTERACTIVE_LIMITS.maxListSections
  ) {
    throw new Error(
      ti('listSectionCount', {
        max: INTERACTIVE_LIMITS.maxListSections,
        got: sections.length,
      })
    );
  }
  const totalRows = sections.reduce((sum, s) => sum + s.rows.length, 0);
  if (totalRows < 1 || totalRows > INTERACTIVE_LIMITS.maxListRowsTotal) {
    throw new Error(
      ti('listRowCount', {
        max: INTERACTIVE_LIMITS.maxListRowsTotal,
        got: totalRows,
      })
    );
  }
  const seenIds = new Set<string>();
  for (const section of sections) {
    for (const row of section.rows) {
      if (!row.id) throw new Error(ti('listRowMissingId'));
      if (seenIds.has(row.id)) {
        throw new Error(ti('duplicateRowId', { id: row.id }));
      }
      seenIds.add(row.id);
      if (!row.title)
        throw new Error(ti('listRowMissingTitle', { id: row.id }));
      if (row.title.length > INTERACTIVE_LIMITS.listRowTitleMaxLength) {
        throw new Error(
          ti('listRowTitleTooLong', {
            title: row.title,
            max: INTERACTIVE_LIMITS.listRowTitleMaxLength,
          })
        );
      }
      if (
        row.description &&
        row.description.length > INTERACTIVE_LIMITS.listRowDescriptionMaxLength
      ) {
        throw new Error(
          ti('listRowDescriptionTooLong', {
            id: row.id,
            max: INTERACTIVE_LIMITS.listRowDescriptionMaxLength,
          })
        );
      }
    }
  }

  const interactive: Record<string, unknown> = {
    type: 'list',
    body: { text: bodyText },
    action: {
      button: buttonLabel,
      sections: sections.map((s) => ({
        ...(s.title ? { title: s.title } : {}),
        rows: s.rows.map((r) => ({
          id: r.id,
          title: r.title,
          ...(r.description ? { description: r.description } : {}),
        })),
      })),
    },
  };
  if (headerText) interactive.header = { type: 'text', text: headerText };
  if (footerText) interactive.footer = { text: footerText };

  return postMessage({
    phoneNumberId,
    accessToken,
    to,
    type: 'interactive',
    payload: interactive,
    contextMessageId,
  });
}

function validateInteractiveBody(bodyText: string): void {
  if (!bodyText) throw new Error(ti('bodyRequired'));
  if (bodyText.length > INTERACTIVE_LIMITS.bodyMaxLength) {
    throw new Error(
      ti('bodyTooLong', { max: INTERACTIVE_LIMITS.bodyMaxLength })
    );
  }
}

function validateInteractiveHeaderFooter(
  headerText: string | undefined,
  footerText: string | undefined
): void {
  if (
    headerText &&
    headerText.length > INTERACTIVE_LIMITS.headerTextMaxLength
  ) {
    throw new Error(
      ti('headerTooLong', { max: INTERACTIVE_LIMITS.headerTextMaxLength })
    );
  }
  if (footerText && footerText.length > INTERACTIVE_LIMITS.footerMaxLength) {
    throw new Error(
      ti('footerTooLong', { max: INTERACTIVE_LIMITS.footerMaxLength })
    );
  }
}

// ============================================================
// Media
// ============================================================

export interface GetMediaUrlArgs {
  mediaId: string;
  accessToken: string;
}

/**
 * Resolve a media ID to Meta's (short-lived, authenticated) CDN URL
 * plus the MIME type. Step one of the media-proxy flow.
 *
 * `fileSize` is Meta's `file_size` (bytes) and is what lets the
 * inbound mirror (issue #466) reject a file the `chat-media` bucket
 * would refuse WITHOUT downloading it first — a 90 MB document costs
 * nothing to skip here and a full transfer to skip after the fact.
 * Null when Meta omits the field or sends something non-numeric.
 */
export async function getMediaUrl(
  args: GetMediaUrlArgs
): Promise<{ url: string; mimeType: string; fileSize: number | null }> {
  const { mediaId, accessToken } = args;
  if (!isMetaMediaId(mediaId)) throw new Error('Invalid Meta media id');
  const response = await fetch(`${META_API_BASE}/${mediaId}`, {
    headers: { Authorization: `Bearer ${accessToken}` },
  });
  if (!response.ok) {
    await throwMetaError(response, `Media fetch failed: ${response.status}`);
  }
  const data = await response.json();
  if (!data.url) throw new Error('Media URL not found in Meta response');
  // Meta documents file_size as a number but has been observed sending
  // it as a numeric string; Number() handles both and NaN-guards junk.
  const size = Number(data.file_size);
  return {
    url: data.url,
    mimeType: data.mime_type || 'application/octet-stream',
    fileSize: Number.isFinite(size) && size >= 0 ? size : null,
  };
}

export interface DownloadMediaArgs {
  downloadUrl: string;
  accessToken: string;
  maxBytes?: number;
}

export const META_MEDIA_MAX_BYTES = 100 * 1024 * 1024;
const META_MEDIA_TIMEOUT_MS = 60_000;
const META_MEDIA_STREAM_TIMEOUT_MS = 10 * 60_000;
const META_MEDIA_MAX_REDIRECTS = 3;
const REDIRECT_STATUSES = new Set([301, 302, 303, 307, 308]);

export class MediaTooLargeError extends Error {
  constructor(readonly maxBytes: number) {
    super(`Media exceeds ${maxBytes} bytes`);
    this.name = 'MediaTooLargeError';
  }
}

function declaredContentLength(response: Response): number | null {
  const header = response.headers.get('content-length');
  if (header === null || header.trim() === '') return null;
  const length = Number(header);
  return Number.isSafeInteger(length) && length >= 0 ? length : null;
}

async function readBodyCapped(
  response: Response,
  maxBytes: number
): Promise<Buffer> {
  const declared = declaredContentLength(response);
  if (declared !== null && declared > maxBytes) {
    await response.body?.cancel();
    throw new MediaTooLargeError(maxBytes);
  }
  if (!response.body) return Buffer.alloc(0);
  const reader = response.body.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    total += value.byteLength;
    if (total > maxBytes) {
      await reader.cancel();
      throw new MediaTooLargeError(maxBytes);
    }
    chunks.push(value);
  }
  return Buffer.concat(chunks, total);
}

async function fetchMetaMedia(
  downloadUrl: string,
  accessToken: string,
  signal: AbortSignal
): Promise<Response> {
  let url = parseMetaMediaUrl(downloadUrl);
  for (let redirects = 0; ; redirects++) {
    const response = await fetch(url, {
      headers: { Authorization: `Bearer ${accessToken}` },
      redirect: 'manual',
      signal,
    });
    if (REDIRECT_STATUSES.has(response.status)) {
      const location = response.headers.get('location');
      await response.body?.cancel();
      if (!location || redirects >= META_MEDIA_MAX_REDIRECTS) {
        throw new Error('Media download redirect could not be followed');
      }
      url = parseMetaMediaUrl(location, url.toString());
      continue;
    }
    if (!response.ok) {
      await response.body?.cancel();
      throw new Error(`Media download failed: ${response.status}`);
    }
    return response;
  }
}

function mediaContentType(response: Response): string {
  return response.headers.get('content-type') || 'application/octet-stream';
}

/**
 * Fetch the binary bytes for a media URL obtained from getMediaUrl.
 */
export async function downloadMedia(
  args: DownloadMediaArgs
): Promise<{ buffer: Buffer; contentType: string }> {
  const { accessToken, maxBytes = META_MEDIA_MAX_BYTES } = args;
  const signal = AbortSignal.timeout(META_MEDIA_TIMEOUT_MS);
  const response = await fetchMetaMedia(args.downloadUrl, accessToken, signal);
  const buffer = await readBodyCapped(response, maxBytes);
  return { buffer, contentType: mediaContentType(response) };
}

export interface MediaStream {
  stream: ReadableStream<Uint8Array>;
  contentType: string;
  contentLength: number | null;
}

function capStreamBytes(
  maxBytes: number
): TransformStream<Uint8Array, Uint8Array> {
  let total = 0;
  return new TransformStream({
    transform(chunk, controller) {
      total += chunk.byteLength;
      if (total > maxBytes) {
        controller.error(new MediaTooLargeError(maxBytes));
        return;
      }
      controller.enqueue(chunk);
    },
  });
}

export async function openMediaStream(
  args: DownloadMediaArgs
): Promise<MediaStream> {
  const { accessToken, maxBytes = META_MEDIA_MAX_BYTES } = args;
  const headersDeadline = new AbortController();
  const signal = AbortSignal.any([
    AbortSignal.timeout(META_MEDIA_STREAM_TIMEOUT_MS),
    headersDeadline.signal,
  ]);
  const headersTimer = setTimeout(
    () =>
      headersDeadline.abort(
        new DOMException('Media download timed out', 'TimeoutError')
      ),
    META_MEDIA_TIMEOUT_MS
  );

  let response: Response;
  try {
    response = await fetchMetaMedia(args.downloadUrl, accessToken, signal);
  } finally {
    clearTimeout(headersTimer);
  }

  const declared = declaredContentLength(response);
  if (declared !== null && declared > maxBytes) {
    await response.body?.cancel();
    throw new MediaTooLargeError(maxBytes);
  }

  const body =
    response.body ??
    new ReadableStream<Uint8Array>({
      start: (controller) => controller.close(),
    });

  return {
    stream: body.pipeThrough(capStreamBytes(maxBytes)),
    contentType: mediaContentType(response),
    contentLength: response.headers.has('content-encoding') ? null : declared,
  };
}
