// ============================================================
// NoopAdapter — the engine-less default.
//
// Represents "no WhatsApp engine wired". Every action fails with
// a typed, human-actionable MessagingError so the CRM above the
// seam degrades visibly and safely (a clear "pair your WhatsApp"
// message) instead of throwing provider stack traces. It is also
// the deterministic stand-in for unit-testing the send core and
// engines before the worker exists (D-017 sequencing).
// ============================================================

import { MessagingError, type MessagingAdapter } from './adapter';
import type {
  ConnectionInfo,
  ReactionRequest,
  SendRequest,
  SendResult,
} from './types';

const NOT_PAIRED_MESSAGE =
  'WhatsApp is not connected yet. Open Settings → WhatsApp and scan the QR code to pair this workspace.';

export class NoopAdapter implements MessagingAdapter {
  readonly provider = 'none';

  async getConnectionInfo(_accountId: string): Promise<ConnectionInfo> {
    return {
      state: 'disconnected',
      provider: this.provider,
      me: null,
      displayName: null,
      reconnects: 0,
      lastError: null,
    };
  }

  async startPairing(_accountId: string): Promise<{ qr: string }> {
    throw new MessagingError('unsupported', NOT_PAIRED_MESSAGE);
  }

  async logout(_accountId: string): Promise<void> {
    throw new MessagingError('not_paired', NOT_PAIRED_MESSAGE);
  }

  async resetSession(_accountId: string): Promise<void> {
    // Resetting a non-existent session is idempotent success —
    // the desired end state (nothing paired) already holds.
  }

  async send(_req: SendRequest): Promise<SendResult> {
    throw new MessagingError('not_paired', NOT_PAIRED_MESSAGE, 503);
  }

  async sendReaction(_req: ReactionRequest): Promise<SendResult> {
    throw new MessagingError('not_paired', NOT_PAIRED_MESSAGE, 503);
  }
}
