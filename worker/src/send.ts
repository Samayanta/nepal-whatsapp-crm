// Outbound sends: SendRequest → Baileys sendMessage.
//
// The adapter contract (src/lib/messaging/types.ts) is transport-
// neutral: text / media / interactive kinds, `to` a digits phone OR a
// JID local part (Baileys maps digits → …@s.whatsapp.net), a quote
// target, and a template passthrough that Baileys IGNORES — the send
// core already resolved templates to concrete text/media.
//
// Typed failures (MessagingError codes) + a 10s in-flight dedup keyed
// (to, kind, text|media, context) — a double click or a retried HTTP
// call must not send twice.

import { MessagingError, type MessagingAdapter } from '@/lib/messaging/adapter';
import type {
  ConnectionInfo,
  ReactionRequest,
  SendRequest,
  SendResult,
} from '@/lib/messaging/types';
import type { WAMessage, WASocket } from '@whiskeysockets/baileys';
import { mediaBytesForSend } from './media';
import { log } from './logger';

const DEDUP_WINDOW_MS = 10_000;

function jidOf(to: string): string {
  if (to.includes('@')) return to;
  return `${to}@s.whatsapp.net`;
}

// ---------------------------------------------------------------------------
// Quote cache. Baileys' `quoted` option wants the full WAMessage; our
// own sends hand it back from sendMessage, and the inbound mapper sees
// every received one. A small LRU covers the common "reply within
// minutes" case; an older target degrades to a key-only stub, which
// still renders the reply pointer (no content preview).
// ---------------------------------------------------------------------------

const QUOTE_CACHE_LIMIT = 500;
const quoteCache = new Map<string, WAMessage>();

export function rememberMessageForQuote(msg: WAMessage): void {
  const id = msg.key?.id;
  if (!id) return;
  quoteCache.delete(id);
  quoteCache.set(id, msg);
  if (quoteCache.size > QUOTE_CACHE_LIMIT) {
    const oldest = quoteCache.keys().next().value;
    if (oldest !== undefined) quoteCache.delete(oldest);
  }
}

function quotedOption(
  jid: string,
  contextMessageId: string
): { key: { remoteJid: string; fromMe: boolean; id: string } } | WAMessage {
  const cached = quoteCache.get(contextMessageId);
  if (cached) return cached;
  return { key: { remoteJid: jid, fromMe: false, id: contextMessageId } };
}

export class BaileysSendAdapter implements MessagingAdapter {
  readonly provider = 'baileys';
  private readonly inFlight = new Map<string, number>();

  private readonly sock: () => WASocket | null;
  private readonly db: import('@supabase/supabase-js').SupabaseClient;
  private readonly accountId: string;
  private readonly isConnected: () => boolean;

  constructor(
    sock: () => WASocket | null,
    db: import('@supabase/supabase-js').SupabaseClient,
    accountId: string,
    isConnected: () => boolean
  ) {
    this.sock = sock;
    this.db = db;
    this.accountId = accountId;
    this.isConnected = isConnected;
  }

  private requireConnected(): WASocket {
    if (!this.isConnected()) {
      throw new MessagingError(
        'not_connected',
        'WhatsApp is not connected. Pair or reconnect the number first.'
      );
    }
    const sock = this.sock();
    if (!sock) {
      throw new MessagingError(
        'not_connected',
        'The WhatsApp engine has no socket.'
      );
    }
    return sock;
  }

  async getConnectionInfo(_accountId: string): Promise<ConnectionInfo> {
    throw new MessagingError('unsupported', 'Use /status for connection info.');
  }
  async startPairing(_accountId: string): Promise<{ qr: string }> {
    throw new MessagingError('unsupported', 'Use /pair for QR pairing.');
  }
  async logout(_accountId: string): Promise<void> {
    throw new MessagingError('unsupported', 'Use /logout.');
  }
  async resetSession(_accountId: string): Promise<void> {
    throw new MessagingError('unsupported', 'Use /reset.');
  }

  async send(req: SendRequest): Promise<SendResult> {
    const dedupKey = [
      req.to,
      req.kind,
      req.text ?? '',
      req.mediaUrl ?? '',
      req.contextMessageId ?? '',
    ].join('|');
    const now = Date.now();
    const last = this.inFlight.get(dedupKey);
    if (last && now - last < DEDUP_WINDOW_MS) {
      throw new MessagingError(
        'bad_request',
        'An identical send is already in flight — not sending twice.'
      );
    }
    this.inFlight.set(dedupKey, now);
    // Prune occasionally so the map never grows unbounded.
    if (this.inFlight.size > 500) {
      for (const [key, ts] of this.inFlight) {
        if (now - ts > DEDUP_WINDOW_MS) this.inFlight.delete(key);
      }
    }

    try {
      const sock = this.requireConnected();
      const jid = jidOf(req.to);

      let content: Record<string, unknown>;
      switch (req.kind) {
        case 'text':
          content = { text: req.text ?? '' };
          break;
        case 'image':
        case 'video':
        case 'audio':
        case 'document': {
          if (!req.mediaUrl) {
            throw new MessagingError(
              'bad_request',
              `A media URL is required for ${req.kind}.`
            );
          }
          let buffer: Buffer;
          let contentType: string | null;
          try {
            ({ buffer, contentType } = await mediaBytesForSend(
              this.db,
              this.accountId,
              req.mediaUrl
            ));
          } catch (err) {
            throw new MessagingError(
              'send_failed',
              err instanceof Error ? err.message : 'Failed to load media bytes.'
            );
          }
          content =
            req.kind === 'document'
              ? {
                  document: buffer,
                  mimetype: contentType ?? 'application/octet-stream',
                  fileName: req.filename ?? 'document',
                  caption: req.text ?? undefined,
                }
              : req.kind === 'image'
                ? { image: buffer, caption: req.text ?? undefined }
                : req.kind === 'video'
                  ? { video: buffer, caption: req.text ?? undefined }
                  : { audio: buffer, ptt: true };
          break;
        }
        case 'interactive_buttons':
        case 'interactive_list': {
          const payload = req.interactive;
          if (!payload) {
            throw new MessagingError(
              'bad_request',
              'An interactive payload is required.'
            );
          }
          if (payload.kind === 'buttons') {
            content = {
              replyButtons: {
                body: payload.body,
                header: payload.header,
                footer: payload.footer,
                buttons: payload.buttons.map((b) => ({
                  id: b.id,
                  text: b.title,
                })),
              },
            };
          } else {
            content = {
              list: {
                body: payload.body,
                title: payload.header,
                footer: payload.footer,
                buttonText: payload.button_label,
                sections: payload.sections.map((s) => ({
                  title: s.title,
                  rows: s.rows.map((r) => ({
                    title: r.title,
                    description: r.description,
                  })),
                })),
              },
            };
          }
          break;
        }
        default:
          throw new MessagingError(
            'bad_request',
            `Unsupported send kind: ${req.kind}`
          );
      }

      const sendOptions = req.contextMessageId
        ? { quoted: quotedOption(jid, req.contextMessageId) }
        : undefined;

      const sent = await sock.sendMessage(
        jid,
        content as never,
        sendOptions as never
      );
      const id = sent?.key?.id;
      if (!id) {
        throw new MessagingError(
          'send_failed',
          'The engine returned no message id.'
        );
      }
      if (sent) rememberMessageForQuote(sent);
      log('info', 'send:ok', { to: req.to, kind: req.kind, messageId: id });
      return { providerMessageId: id };
    } catch (err) {
      if (err instanceof MessagingError) throw err;
      const message = err instanceof Error ? err.message : String(err);
      // Baileys surfaces "not on WhatsApp" as a conflict/NoMatch error.
      if (/not.?on.?whatsapp|NoMatch|conflict/i.test(message)) {
        throw new MessagingError('recipient_not_found', message);
      }
      log('error', 'send:failed', { to: req.to, error: message });
      throw new MessagingError('send_failed', message);
    }
  }

  async sendReaction(req: ReactionRequest): Promise<SendResult> {
    const sock = this.requireConnected();
    try {
      const sent = await sock.sendMessage(jidOf(req.to), {
        react: {
          key: {
            remoteJid: jidOf(req.to),
            fromMe: true,
            id: req.targetMessageId,
          },
          text: req.emoji ?? '',
        },
      } as never);
      const id = sent?.key?.id ?? 'reaction';
      return { providerMessageId: id };
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      throw new MessagingError('send_failed', message);
    }
  }
}
