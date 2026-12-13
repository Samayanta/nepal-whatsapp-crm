// Baileys events → the CRM's inbound pipeline.
//
// The pipeline (src/lib/messaging/inbound/**) is provider-neutral; this
// module is the ONLY WhatsApp-Web-specific translation in the worker:
// WAMessage → the WhatsAppMessage envelope the pipeline already
// accepts, receipts → applyStatusUpdate, reactions → processMessage.
// The mapping functions are pure and unit-tested with recorded
// fixtures; the binding wires them to a live socket.

import {
  getContentType,
  isJidGroup,
  jidNormalizedUser,
  normalizeMessageContent,
  type Contact,
  type GroupMetadata,
  type MessageUserReceipt,
  type WASocket,
  type WAMessage,
  type WAMessageKey,
} from '@whiskeysockets/baileys';
import type { SupabaseClient } from '@supabase/supabase-js';
import { processMessage } from '@/lib/messaging/inbound/message';
import { applyStatusUpdate } from '@/lib/messaging/inbound/status';
import type { WhatsAppMessage } from '@/lib/messaging/inbound/types';
import type { WaContactPayload } from '@/lib/whatsapp/wa-identity';
import { rememberMessageForQuote } from './send';
import { log } from './logger';

export interface PipelineDeps {
  db: SupabaseClient;
  accountId: string;
  /** Sender-of-record for NOT NULL user_id FKs (the account owner). */
  ownerUserId: string;
  /** False → inbound media is not stored (renders captions only). */
  mirrorInboundMedia: boolean;
  /** Inbound media downloader + bucket writer. */
  storeMedia: (msg: WAMessage) => Promise<string | null>;
}

// ---------------------------------------------------------------------------
// Pure mapping (unit-tested with fixtures)
// ---------------------------------------------------------------------------

/** Local part of a user jid as digits ('15551234567'). */
export function jidDigits(jid: string): string {
  return jid.split('@')[0].split(':')[0].replace(/\D/g, '');
}

export interface MappedInbound {
  message: WhatsAppMessage;
  contact: WaContactPayload;
}

/**
 * WAMessage → (envelope, contact payload). Null when the message is
 * not pipeline material (own sends, protocol traffic, receipts the
 * send path already persists).
 */
export function mapInboundMessage(msg: WAMessage): MappedInbound | null {
  if (msg.key.fromMe) return null;
  if (!msg.key.remoteJid) return null;

  const remoteJid = jidNormalizedUser(msg.key.remoteJid);
  const group = isJidGroup(remoteJid);

  const identityBase = {
    id: msg.key.id ?? '',
    timestamp: String(msg.messageTimestamp ?? Math.floor(Date.now() / 1000)),
  };

  const content = normalizeMessageContent(msg.message);
  const contentType = content ? getContentType(content) : undefined;

  if (!contentType || !content) {
    return null;
  }

  const ctx = contextInfoOf(content as unknown as Record<string, unknown>);

  const envelope: WhatsAppMessage = { ...identityBase, type: 'text' };
  const contact: WaContactPayload = group
    ? { user_id: remoteJid, profile: {} }
    : { wa_id: jidDigits(remoteJid), profile: {} };

// eslint-disable-next-line @typescript-eslint/no-explicit-any
  const m = content as unknown as Record<string, any>;

  switch (contentType) {
    case 'conversation': {
      envelope.type = 'text';
      envelope.text = { body: String(m.conversation ?? '') };
      break;
    }
    case 'extendedTextMessage': {
// eslint-disable-next-line @typescript-eslint/no-explicit-any
      const e = (m.extendedTextMessage ?? {}) as Record<string, any>;
      envelope.type = 'text';
      envelope.text = { body: String(e.text ?? '') };
      break;
    }
    case 'imageMessage': {
      envelope.type = 'image';
// eslint-disable-next-line @typescript-eslint/no-explicit-any
      const img = (m.imageMessage ?? {}) as Record<string, any>;
      envelope.image = {
        id: msg.key.id ?? '',
        mime_type: String(img.mimetype ?? 'image/jpeg'),
        caption: img.caption || undefined,
      };
      break;
    }
    case 'videoMessage': {
      envelope.type = 'video';
// eslint-disable-next-line @typescript-eslint/no-explicit-any
      const vid = (m.videoMessage ?? {}) as Record<string, any>;
      envelope.video = {
        id: msg.key.id ?? '',
        mime_type: String(vid.mimetype ?? 'video/mp4'),
        caption: vid.caption || undefined,
      };
      break;
    }
    case 'documentMessage': {
      envelope.type = 'document';
// eslint-disable-next-line @typescript-eslint/no-explicit-any
      const doc = (m.documentMessage ?? {}) as Record<string, any>;
      envelope.document = {
        id: msg.key.id ?? '',
        mime_type: String(doc.mimetype ?? 'application/octet-stream'),
        filename: doc.title || doc.filename || undefined,
        caption: doc.caption || undefined,
      };
      break;
    }
    case 'audioMessage': {
      envelope.type = 'audio';
// eslint-disable-next-line @typescript-eslint/no-explicit-any
      const aud = (m.audioMessage ?? {}) as Record<string, any>;
      envelope.audio = {
        id: msg.key.id ?? '',
        mime_type: String(aud.mimetype ?? 'audio/ogg'),
      };
      break;
    }
    case 'stickerMessage': {
      envelope.type = 'sticker';
// eslint-disable-next-line @typescript-eslint/no-explicit-any
      const st = (m.stickerMessage ?? {}) as Record<string, any>;
      envelope.sticker = {
        id: msg.key.id ?? '',
        mime_type: String(st.mimetype ?? 'image/webp'),
      };
      break;
    }
    case 'locationMessage': {
      envelope.type = 'location';
// eslint-disable-next-line @typescript-eslint/no-explicit-any
      const loc = (m.locationMessage ?? {}) as Record<string, any>;
      envelope.location = {
        latitude: Number(loc.degreesLatitude ?? 0),
        longitude: Number(loc.degreesLongitude ?? 0),
        name: loc.name || undefined,
        address: loc.address || undefined,
      };
      break;
    }
    case 'reactionMessage': {
      const reaction = (m.reactionMessage ?? {}) as {
        key?: { id?: string };
        text?: string;
      };
      if (!reaction.key?.id) return null;
      envelope.type = 'reaction';
      envelope.reaction = {
        message_id: reaction.key.id,
        emoji: reaction.text ?? '',
      };
      break;
    }
    case 'buttonsResponseMessage': {
      const b = (m.buttonsResponseMessage ?? {}) as {
        selectedButtonId?: string;
        selectedDisplayText?: string;
      };
      envelope.type = 'interactive';
      envelope.interactive = {
        type: 'button_reply',
        button_reply: {
          id: b.selectedButtonId || b.selectedDisplayText || '',
          title: b.selectedDisplayText || b.selectedButtonId || '',
        },
      };
      break;
    }
    case 'listResponseMessage': {
      const l = (m.listResponseMessage ?? {}) as {
        title?: string;
        singleSelectReply?: { selectedRowId?: string };
      };
      envelope.type = 'interactive';
      envelope.interactive = {
        type: 'list_reply',
        list_reply: {
          id: l.singleSelectReply?.selectedRowId || '',
          title: l.title || '',
          description: undefined,
        },
      };
      break;
    }
    case 'templateButtonReplyMessage': {
      const t = (m.templateButtonReplyMessage ?? {}) as {
        selectedId?: string;
        selectedDisplayText?: string;
      };
      envelope.type = 'button';
      envelope.button = {
        text: t.selectedDisplayText || undefined,
        payload: t.selectedId || undefined,
      };
      break;
    }
    default: {
      // Polls, contacts, view-once wrappers beyond the normalize step,
      // newsletters … — keep the reason, exactly like Meta's
      // `type: 'unsupported'` deliveries (the pipeline persists the
      // title and moves on).
      envelope.type = 'unsupported';
      envelope.errors = [{ code: 0, title: String(contentType) }];
      break;
    }
  }

  if (ctx?.stanzaId) {
    envelope.context = { id: ctx.stanzaId };
  }

  return { message: envelope, contact };
}

function contextInfoOf(
  content: Record<string, unknown>
): { stanzaId?: string } | undefined {
  for (const value of Object.values(content)) {
    if (
      value &&
      typeof value === 'object' &&
      'contextInfo' in (value as object)
    ) {
      const ctx = (value as { contextInfo?: { stanzaId?: string } })
        .contextInfo;
      return ctx ?? undefined;
    }
  }
  return undefined;
}

/**
 * A receipt → the pipeline's status vocabulary. WhatsApp sends
 * read/played for the LAST message and delivered for each — one
 * receipt may carry multiple timestamps; read wins (it subsumes
 * delivered).
 */
export function mapReceipt(
  key: WAMessageKey,
  receipt: MessageUserReceipt
): {
  id: string;
  status: string;
  timestamp: string;
  recipient_id: string;
} | null {
  if (!key.id || !key.remoteJid) return null;
  const recipient = jidDigits(receipt.userJid ?? key.remoteJid);
  if (receipt.readTimestamp) {
    return {
      id: key.id,
      status: 'read',
      timestamp: secondsOf(receipt.readTimestamp),
      recipient_id: recipient,
    };
  }
  if (receipt.playedTimestamp) {
    return {
      id: key.id,
      status: 'read',
      timestamp: secondsOf(receipt.playedTimestamp),
      recipient_id: recipient,
    };
  }
  if (receipt.receiptTimestamp) {
    return {
      id: key.id,
      status: 'delivered',
      timestamp: secondsOf(receipt.receiptTimestamp),
      recipient_id: recipient,
    };
  }
  return null;
}

function secondsOf(
  value: number | { toNumber(): number } | null | undefined
): string {
  const n = typeof value === 'number' ? value : (value?.toNumber?.() ?? 0);
  return String(Math.floor(n > 1e12 ? n / 1000 : n));
}

// ---------------------------------------------------------------------------
// Socket binding
// ---------------------------------------------------------------------------

export interface InboundPipeline {
  /** Bind a fresh socket (called by the engine for every socket). */
  bind(sock: WASocket): void;
}

export function createInboundPipeline(deps: PipelineDeps): InboundPipeline {
  const names = new Map<string, string>();
  const groupSubjects = new Map<string, string>();

  async function persistInbound(msg: WAMessage): Promise<void> {
    const mapped = mapInboundMessage(msg);
    if (!mapped) return;

    // Keep the raw protocol message for reply quoting (send.ts).
    rememberMessageForQuote(msg);

    const remoteJid = jidNormalizedUser(msg.key.remoteJid ?? '');
    const isGroup = isJidGroup(remoteJid);

    // Fill display name from the caches (1:1 profile name, group
    // subject). Best-effort — the pipeline tolerates blank names.
    if (isGroup) {
      const subject = groupSubjects.get(remoteJid);
      if (subject) mapped.contact.profile = { name: subject };
    } else {
      const name = names.get(remoteJid);
      if (name) mapped.contact.profile = { name };
    }

    // Inbound media: download + decrypt + store, then hand the
    // pipeline a durable URL on the envelope.
    const shape = mediaShape(mapped.message);
    if (shape && deps.mirrorInboundMedia) {
      const url = await deps.storeMedia(msg);
      if (url) {
        shape.url = url;
      }
    }

    try {
      await processMessage(
        deps.db,
        mapped.message,
        mapped.contact,
        deps.accountId,
        deps.ownerUserId
      );
      log('info', 'inbound:message_persisted', {
        messageId: mapped.message.id,
        type: mapped.message.type,
        group: isGroup,
      });
    } catch (err) {
      log('error', 'inbound:pipeline_failed', {
        messageId: mapped.message.id,
        error: err instanceof Error ? err.message : String(err),
      });
    }
  }

  return {
    bind(sock) {
      // Name/subject caches from Baileys' own contact + group events.
      sock.ev.on('contacts.upsert', (contacts: Contact[]) => {
        for (const c of contacts) {
          if (c.id && c.name) {
            names.set(jidNormalizedUser(c.id), c.name);
          }
        }
      });
      sock.ev.on('chats.upsert', (chats) => {
        for (const chat of chats) {
          if (chat.id && isJidGroup(chat.id) && chat.name) {
            groupSubjects.set(jidNormalizedUser(chat.id), chat.name);
          }
        }
      });
      sock.ev.on('groups.upsert', (groups: GroupMetadata[]) => {
        for (const g of groups) {
          if (g.id && g.subject) {
            groupSubjects.set(jidNormalizedUser(g.id), g.subject);
          }
        }
      });
      sock.ev.on('groups.update', (groups: Partial<GroupMetadata>[]) => {
        for (const g of groups) {
          if (g.id && g.subject) {
            groupSubjects.set(jidNormalizedUser(g.id), g.subject);
          }
        }
      });

      sock.ev.on('messages.upsert', ({ messages }) => {
        for (const msg of messages) {
          void persistInbound(msg);
        }
      });

      // Receipts for OUR outbound messages → status pipeline.
      sock.ev.on('message-receipt.update', (updates) => {
        for (const { key, receipt } of updates) {
          const status = mapReceipt(key, receipt);
          if (!status) continue;
          void applyStatusUpdate(deps.db, status, deps.accountId).catch((err) =>
            log('error', 'inbound:status_failed', {
              messageId: status.id,
              error: err instanceof Error ? err.message : String(err),
            })
          );
        }
      });

      // Reactions to OUR outbound messages.
      sock.ev.on('messages.reaction', (reactions) => {
        for (const { key, reaction } of reactions) {
          if (!reaction || !key.remoteJid) continue;
          const remoteJid = jidNormalizedUser(key.remoteJid);
          const envelope: WhatsAppMessage = {
            id: key.id ?? '',
            timestamp: String(Math.floor(Date.now() / 1000)),
            type: 'reaction',
            reaction: {
              message_id: reaction.key?.id ?? '',
              emoji: reaction.text ?? '',
            },
          };
          void envelope;
          const contact: WaContactPayload = isJidGroup(remoteJid)
            ? { user_id: remoteJid, profile: {} }
            : { wa_id: jidDigits(remoteJid), profile: {} };
          void processMessage(
            deps.db,
            envelope,
            contact,
            deps.accountId,
            deps.ownerUserId
          ).catch((err) =>
            log('error', 'inbound:reaction_failed', {
              messageId: envelope.id,
              error: err instanceof Error ? err.message : String(err),
            })
          );
        }
      });
    },
  };
}

type MediaEnvelopeShape = { url?: string } | undefined;

function mediaShape(message: WhatsAppMessage): MediaEnvelopeShape {
  return (
    message.image ??
    message.video ??
    message.document ??
    message.audio ??
    message.sticker
  );
}
