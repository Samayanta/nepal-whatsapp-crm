// ============================================================
// Messaging engine selection.
//
// MESSAGING_PROVIDER picks the adapter wired behind the send core:
//   'meta'   — interim Cloud API transport (Phase 2 default; deleted
//              at Phase 3 exit, DECISIONS D-017)
//   'worker' — the Baileys worker via its internal HTTP API (Phase 3)
//   'none'   — NoopAdapter: typed not-paired errors everywhere
//
// The default is 'meta' until Phase 3 flips it to 'worker'. Passing
// the caller's db client binds the Meta adapter to the same
// RLS/tenancy path the caller already uses (service contexts pass
// their own admin client); the worker adapter ignores it.
// ============================================================

import type { SupabaseClient } from '@supabase/supabase-js';

import type { MessagingAdapter } from './adapter';
import { NoopAdapter } from './noop-adapter';
import { MetaAdapter } from './meta-adapter';
import { getWorkerMessagingClient } from './worker-client';

export type MessagingProvider = 'meta' | 'worker' | 'none';

export function getMessagingAdapter(db?: SupabaseClient): MessagingAdapter {
  const provider = (process.env.MESSAGING_PROVIDER ??
    'meta') as MessagingProvider;

  switch (provider) {
    case 'none':
      return new NoopAdapter();
    case 'worker':
      return getWorkerMessagingClient();
    case 'meta':
      return new MetaAdapter(db);
    default:
      // Unknown value: fail safe rather than silently sending.
      console.warn(
        `[messaging] unknown MESSAGING_PROVIDER "${String(provider)}"; defaulting to NoopAdapter`
      );
      return new NoopAdapter();
  }
}
