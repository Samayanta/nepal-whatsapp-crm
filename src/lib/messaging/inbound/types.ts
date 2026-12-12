// ============================================================
// Inbound pipeline types.
//
// Extracted verbatim from the former webhook route (Phase 2,
// MESSAGING_ARCHITECTURE.md §4/§6). The WhatsAppMessage envelope
// is the CRM's canonical inbound shape for this phase: the Meta
// webhook produces it today, and the Baileys worker's event mapper
// will produce it in Phase 3 — one shape, two providers.
// ============================================================

/**
 * One entry of an `errors` array, as Meta sends it. Appears on a
 * failed *status* (why our outbound message bounced) and on an
 * inbound *message* Meta could not hand over — a `type:
 * 'unsupported'` delivery carries the reason here and no content
 * at all.
 */
export interface MetaError {
  code: number;
  title: string;
  message?: string;
  error_data?: { details?: string };
  href?: string;
}

export interface WhatsAppMessage {
  id: string;
  /**
   * Sender's phone number. **Optional since Meta's username rollout** —
   * a sender who has adopted a WhatsApp username and has no recent
   * interaction history with this business arrives with no phone number
   * at all, identified only by `from_user_id` (issue #519). See
   * `@/lib/whatsapp/wa-identity`.
   */
  from?: string;
  /** Sender's business-scoped user ID (BSUID). */
  from_user_id?: string;
  /** Sender's portfolio-level BSUID. */
  from_parent_user_id?: string;
  timestamp: string;
  type: string;
  text?: { body: string };
  /**
   * `url` (all media shapes): an ALREADY-RESOLVED, durable media URL —
   * set by the Baileys worker, which downloads, decrypts and stores
   * inbound media itself before calling the pipeline. When present the
   * pipeline uses it verbatim and skips provider media verification
   * and the mirror step (the bytes are already in the bucket). The Meta
   * webhook never sets it.
   */
  image?: { id: string; mime_type: string; caption?: string; url?: string };
  video?: {
    id: string;
    mime_type: string;
    caption?: string;
    url?: string;
  };
  document?: {
    id: string;
    mime_type: string;
    filename?: string;
    caption?: string;
    url?: string;
  };
  audio?: { id: string; mime_type: string; url?: string };
  sticker?: { id: string; mime_type: string; url?: string };
  location?: {
    latitude: number;
    longitude: number;
    name?: string;
    address?: string;
  };
  reaction?: { message_id: string; emoji: string };
  /**
   * Set when the customer taps a button or list row on an interactive
   * message we sent. `button_reply.id` / `list_reply.id` is whatever id
   * we put on the button/row when sending — the Flows engine uses this
   * to advance the per-contact run.
   */
  interactive?: {
    type: 'button_reply' | 'list_reply';
    button_reply?: { id: string; title: string };
    list_reply?: { id: string; title: string; description?: string };
  };
  /**
   * Set when the customer taps a QUICK_REPLY button on a *template*
   * message — a broadcast, or any template send. Meta uses a different
   * envelope from `interactive` above: `type: 'button'`, the label in
   * `button.text`, and the payload configured on the template's button
   * in `button.payload` (Meta's own template editor doesn't ask for a
   * payload and mirrors the label into it).
   */
  button?: { text?: string; payload?: string };
  /** Present when the customer swipe-replies to one of our messages. */
  context?: { id: string };
  /**
   * Why Meta could not hand this message over. Set on a `type:
   * 'unsupported'` delivery — a view-once photo, a poll, a disappearing
   * message, or anything sent from an old or unofficial WhatsApp build.
   * The content is NOT included on such a delivery and cannot be fetched
   * afterwards, so this reason is the only thing there is to keep.
   */
  errors?: MetaError[];
  referral?: unknown;
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any
export type ContactRow = any;

export interface ContactOutcome {
  contact: ContactRow;
  /** True when this call created the row; drives new_contact_created
   *  automation dispatch in processMessage. */
  wasCreated: boolean;
}
