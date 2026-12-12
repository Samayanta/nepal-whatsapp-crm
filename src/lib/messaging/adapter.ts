// ============================================================
// The messaging seam.
//
// Every outbound WhatsApp send, every connection probe, every
// pairing action goes through this interface. The CRM above the
// seam (send core, engines, public API, UI) never learns which
// engine is plugged in below it.
//
// Phase 2 (decoupling) wires an interim Meta adapter + this
// NoopAdapter; Phase 3 swaps in the Baileys worker client and
// deletes the Meta adapter (DECISIONS D-017).
// ============================================================

import type {
  ConnectionInfo,
  ReactionRequest,
  SendRequest,
  SendResult,
} from './types';

/**
 * Typed messaging failure. `code` is the stable machine contract:
 *
 *  - not_paired        — no session; pair via QR first
 *  - not_connected     — session exists, socket down (retry later)
 *  - worker_unavailable — engine unreachable (app↔worker transport)
 *  - recipient_not_found — address is not on WhatsApp / not routable
 *  - send_failed       — provider rejected after retries
 *  - bad_request       — malformed request (caller bug)
 *  - unsupported       — valid for the CRM, impossible on this engine
 *  - provider_error    — engine reported an unclassified failure
 */
export type MessagingErrorCode =
  | 'not_paired'
  | 'not_connected'
  | 'worker_unavailable'
  | 'recipient_not_found'
  | 'send_failed'
  | 'bad_request'
  | 'unsupported'
  | 'provider_error';

export class MessagingError extends Error {
  readonly code: MessagingErrorCode;
  /** Optional HTTP hint for API routes that surface this error. */
  readonly status?: number;

  constructor(code: MessagingErrorCode, message: string, status?: number) {
    super(message);
    this.name = 'MessagingError';
    this.code = code;
    this.status = status;
  }
}

/**
 * The provider-independent messaging engine contract.
 * Implementations must be safe to hold as singletons; all
 * per-account state travels in the request (accountId).
 */
export interface MessagingAdapter {
  /** Adapter id, mirrored into ConnectionInfo.provider. */
  readonly provider: string;

  /** Current connection snapshot for the account. */
  getConnectionInfo(accountId: string): Promise<ConnectionInfo>;

  /**
   * Begin (or restart) QR pairing. Resolves with the QR content
   * (a string the caller renders — e.g. as a data-URL image).
   */
  startPairing(accountId: string): Promise<{ qr: string }>;

  /** Log the phone out of the session (session survives logout). */
  logout(accountId: string): Promise<void>;

  /** Wipe the session entirely; back to the not-paired state. */
  resetSession(accountId: string): Promise<void>;

  /** Send one message. Throws MessagingError on failure. */
  send(req: SendRequest): Promise<SendResult>;

  /** React to (or un-react, emoji null) a previously sent message. */
  sendReaction(req: ReactionRequest): Promise<SendResult>;
}
