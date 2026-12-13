// ============================================================
// Messaging engine selection.
//
// MESSAGING_PROVIDER picks the adapter wired behind the send core:
//   'worker' — the Baileys worker via its internal HTTP API (default
//              since the Phase 3 transport swap, DECISIONS D-017)
//   'none'   — NoopAdapter: typed not-paired errors everywhere
//   'meta'   — REMOVED at Phase 3 exit; the value now fails safe.
//
// The db client parameter is kept for call-site stability; the worker
// adapter ignores it (the worker owns its own DB access).
// ============================================================

import type { SupabaseClient } from '@supabase/supabase-js';

import type { MessagingAdapter } from './adapter';
import { NoopAdapter } from './noop-adapter';
import { getWorkerMessagingClient } from './worker-client';

export type MessagingProvider = 'worker' | 'none';

export function getMessagingAdapter(_db?: SupabaseClient): MessagingAdapter {
  const provider = (process.env.MESSAGING_PROVIDER ?? 'worker') as
    MessagingProvider | 'meta' | (string & {});

  switch (provider) {
    case 'none':
      return new NoopAdapter();
    case 'worker':
      return getWorkerMessagingClient();
    default:
      // Unknown or removed value ('meta' was deleted with the Cloud
      // API transport): fail safe rather than silently sending.
      console.warn(
        `[messaging] unknown MESSAGING_PROVIDER "${String(provider)}"; defaulting to NoopAdapter`
      );
      return new NoopAdapter();
  }
}
