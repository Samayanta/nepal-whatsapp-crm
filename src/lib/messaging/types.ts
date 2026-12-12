// ============================================================
// Provider-agnostic messaging types.
//
// The single vocabulary every WhatsApp transport speaks once
// Phase 2 lands: the send core, the automation/flow engines, the
// public API and (from Phase 3) the Baileys worker all exchange
// these types. Nothing in here imports a provider SDK — the
// Baileys protocol and the Meta Cloud API shapes stay behind
// their adapter implementations.
//
// Design contract: docs/MESSAGING_ARCHITECTURE.md §5–§6.
// ============================================================

import type { InteractiveMessagePayload } from '@/lib/whatsapp/interactive';

/**
 * Lifecycle of the provider connection, surfaced to admins
 * (settings status card, dashboard health chip, health route).
 *
 * `logged_out` is terminal: the phone side ended the session and
 * only a fresh QR pairing recovers — no auto-reconnect loop.
 */
export type ConnectionState =
  | 'disconnected'
  | 'connecting'
  | 'qr_pending'
  | 'connected'
  | 'logged_out'
  | 'error';

/**
 * Snapshot of the messaging engine for one account. Worker-owned
 * once the Baileys engine is live; read by the app only.
 */
export interface ConnectionInfo {
  state: ConnectionState;
  /** Adapter id, e.g. 'baileys' | 'meta' | 'none'. */
  provider: string;
  /** Connected number, digits only, when paired. */
  me?: string | null;
  /** Profile display name of the connected number. */
  displayName?: string | null;
  lastConnectedAt?: string | null;
  /** Last failure the engine considered worth surfacing. */
  lastError?: { code: string; message: string } | null;
  /** Total reconnects since worker start. */
  reconnects: number;
  /** When the current QR was issued (state === 'qr_pending'). */
  qrIssuedAt?: string | null;
}

/**
 * What can be sent. Deliberately concrete — no template entry:
 * templates are resolved to text/media by the send core BEFORE the
 * adapter (there is no template concept on a WhatsApp Web
 * transport). `interactive_*` maps onto the existing
 * InteractiveMessagePayload the builders already produce.
 */
export type SendKind =
  | 'text'
  | 'image'
  | 'video'
  | 'document'
  | 'audio'
  | 'interactive_buttons'
  | 'interactive_list';

/**
 * An outbound send request.
 *
 * `to` is a digits-only phone number OR an opaque id the provider
 * understands (a Baileys JID local part, a group id, …) — the send
 * core resolves the contact first and only hands the provider the
 * final address (see wa-identity.ts).
 *
 * `mediaUrl` is the app-internal media-proxy URL
 * (`/api/media/<bucket>/<path…>`, RLS-gated). It is NEVER a public
 * URL. Each adapter resolves it for its transport: the worker
 * parses it with parseMediaObject and streams bytes from Storage;
 * the interim Meta adapter resolves it to a short-lived signed URL
 * Meta can fetch. Callers keep passing exactly what the composer,
 * flows builder and public API pass today — zero caller churn.
 */
export interface SendRequest {
  accountId: string;
  to: string;
  kind: SendKind;
  /** Body text, caption, or the interactive body. */
  text?: string | null;
  /** Internal media-proxy URL for the media kinds. */
  mediaUrl?: string | null;
  /** Document display name (documents only). */
  filename?: string | null;
  /** Structured payload for the interactive kinds. */
  interactive?: InteractiveMessagePayload | null;
  /** Provider message id of the message being quoted/replied to. */
  contextMessageId?: string | null;
}

export interface SendResult {
  /** Provider-native id; persisted as `messages.message_id`. */
  providerMessageId: string;
}

export interface ReactionRequest {
  accountId: string;
  to: string;
  /** Provider message id of the reacted-to message. */
  targetMessageId: string;
  /** Emoji, or null to remove the reaction. */
  emoji: string | null;
}
