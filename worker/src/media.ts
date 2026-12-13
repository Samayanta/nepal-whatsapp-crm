// Media, both directions (D-020: storage refs, never public URLs).
//
// Inbound: downloadMediaMessage decrypts with the message's media key
//           → the bytes are written into chat-media/account-<id>/inbound/
//           via the SAME mirror helper the Meta path uses (same path
//           conventions, same MIME allow-list, same size cap), with the
//           Baileys message id as the deterministic media id.
// Outbound: the app hands us an internal /api/media/<bucket>/<path> URL;
//           parseMediaUrl → {bucket, path} → storage download → bytes
//           for the send. A legacy public https URL is fetched through
//           pinnedFetch (DNS-rebinding-safe), the one exception to the
//           no-public-URLs rule, kept for old rows only.

import { downloadMediaMessage, type WAMessage } from '@whiskeysockets/baileys';
import type { SupabaseClient } from '@supabase/supabase-js';
import {
  mirrorInboundMedia,
  MIRROR_BUCKET,
} from '@/lib/whatsapp/mirror-inbound-media';
import { MEDIA_MAX_BYTES as BUCKET_MAX_BYTES } from '@/lib/storage/upload-media';
import { parseMediaUrl } from '@/lib/storage/media-ref';
import { pinnedFetch } from '@/lib/webhooks/pinned-fetch';
import { baileysLogger, log } from './logger';

/**
 * Download one inbound media message and store it durably.
 *
 * @returns the app-internal media URL (`/api/media/chat-media/…`), or
 *          null when skipped (oversized, undecryptable, bucket-refused)
 *          — the pipeline then renders the caption only.
 */
export async function storeInboundMedia(args: {
  db: SupabaseClient;
  accountId: string;
  msg: WAMessage;
}): Promise<string | null> {
  const { db, accountId, msg } = args;
  const media = mediaOf(msg);
  if (!media) return null;

  const mediaId = msg.key.id ?? `${accountId}-${Date.now()}`;

  return mirrorInboundMedia({
    storage: db.storage,
    accountId,
    mediaId,
    // Unused by the injected downloader; the signature keeps the
    // helper shared with the Meta path.
    downloadUrl: '',
    accessToken: '',
    mimeType: media.mimetype ?? null,
    // fileLength is advisory like Meta's; the mirror re-checks the
    // real byte count after download.
    fileSize: typeof media.fileLength === 'number' ? media.fileLength : null,
    fileName: media.fileName ?? null,
    messageTimestamp: String(msg.messageTimestamp ?? ''),
    download: async () => {
      const buffer = await downloadMediaMessage(
        msg,
        'buffer',
        {},
        {
          logger: baileysLogger(false),
          reuploadRequest: async (m) => m,
        }
      );
      if (buffer && buffer.byteLength > BUCKET_MAX_BYTES) {
        log('warn', 'media:inbound_oversized', {
          messageId: mediaId,
          bytes: buffer.byteLength,
        });
        throw new Error(
          `inbound media exceeds the ${BUCKET_MAX_BYTES}-byte bucket limit`
        );
      }
      return {
        buffer: buffer as Buffer,
        contentType: media.mimetype ?? 'application/octet-stream',
      };
    },
  });
}

interface MediaInfo {
  mimetype?: string;
  fileLength?: number | string;
  fileName?: string | null;
}

/** Extract the (normalized) media descriptor of a message, if any. */
export function mediaOf(msg: WAMessage): MediaInfo | null {
// eslint-disable-next-line @typescript-eslint/no-explicit-any
  const m = (msg.message ?? {}) as Record<string, any>;
  for (const key of [
    'imageMessage',
    'videoMessage',
    'audioMessage',
    'documentMessage',
    'stickerMessage',
  ]) {
    const content = m[key];
    if (content) {
      return {
        mimetype:
          typeof content.mimetype === 'string' ? content.mimetype : undefined,
        fileLength:
          typeof content.fileLength === 'number'
            ? content.fileLength
            : typeof content.fileLength === 'string'
              ? Number(content.fileLength)
              : undefined,
        fileName:
          key === 'documentMessage'
            ? content.title || content.filename || null
            : null,
      };
    }
  }
  return null;
}

/**
 * Resolve an outbound media URL to bytes.
 *
 * Internal proxy URLs are read from Storage with the service client
 * (RLS-bypassed but tenant-scoped by the URL's own account folder —
 * parseMediaUrl rejects anything malformed). A public https URL is
 * fetched via pinnedFetch for legacy rows.
 */
export async function mediaBytesForSend(
  db: SupabaseClient,
  accountId: string,
  mediaUrl: string
): Promise<{ buffer: Buffer; contentType: string | null }> {
  const ref = parseMediaUrl(mediaUrl);
  if (ref) {
    // Tenancy: the ref's path must live under THIS account's folder.
    if (ref.owner.kind === 'account' && ref.owner.id !== accountId) {
      throw new Error('Media object does not belong to this account');
    }
    const { data, error } = await db.storage
      .from(ref.bucket)
      .download(ref.path);
    if (error || !data) {
      throw new Error(
        `Failed to read media object: ${error?.message ?? 'empty body'}`
      );
    }
    const buffer = Buffer.from(await data.arrayBuffer());
    if (buffer.byteLength > BUCKET_MAX_BYTES) {
      throw new Error(
        `Media object exceeds the ${BUCKET_MAX_BYTES}-byte limit`
      );
    }
    return { buffer, contentType: data.type || null };
  }

  // Legacy public URL (rows saved before the bucket-only rule).
  const parsed = new URL(mediaUrl);
  if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') {
    throw new Error('Unsupported media URL');
  }
  const res = await pinnedFetch(mediaUrl, {
    method: 'GET',
    redirect: 'manual',
  });
  if (!res.ok) {
    throw new Error(`Failed to fetch media URL (HTTP ${res.status})`);
  }
  const buffer = Buffer.from(await res.arrayBuffer());
  if (buffer.byteLength > BUCKET_MAX_BYTES) {
    throw new Error(`Media exceeds the ${BUCKET_MAX_BYTES}-byte limit`);
  }
  return { buffer, contentType: res.headers.get('content-type') };
}

export { MIRROR_BUCKET };
