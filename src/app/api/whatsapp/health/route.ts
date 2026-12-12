import { NextResponse } from 'next/server';
import { getCurrentAccount, toErrorResponse } from '@/lib/auth/account';
import {
  checkRateLimit,
  rateLimitResponse,
  RATE_LIMITS,
} from '@/lib/rate-limit';

const CACHE_HEADERS = { 'Cache-Control': 'private, max-age=300' };

// Mirror of the TS ConnectionState union
// (src/lib/messaging/types.ts, migration 070).
const CONNECTION_STATES = [
  'disconnected',
  'connecting',
  'qr_pending',
  'connected',
  'logged_out',
  'error',
] as const;

type ConnectionState = (typeof CONNECTION_STATES)[number];

interface ConnectionHealth {
  state: ConnectionState;
  /** Connected number digits, e.g. '9779812345678'. */
  me: string | null;
  displayName: string | null;
  reconnects: number;
  lastError: { code: string | null; message: string | null } | null;
}

const DISCONNECTED: ConnectionHealth = {
  state: 'disconnected',
  me: null,
  displayName: null,
  reconnects: 0,
  lastError: null,
};

/**
 * GET /api/whatsapp/health
 *
 * Provider-neutral connection health, read from
 * whatsapp_connection_state (migration 070, DECISIONS D-021). The
 * WhatsApp worker is the sole writer of that table; until the worker
 * exists (Phase 3) the table is empty and this answers 'disconnected'.
 */
export async function GET() {
  try {
    const { supabase, accountId, userId } = await getCurrentAccount();

    const limit = checkRateLimit(
      `whatsapp-health:${userId}`,
      RATE_LIMITS.whatsappHealth
    );
    if (!limit.success) return rateLimitResponse(limit);

    const { data: state, error } = await supabase
      .from('whatsapp_connection_state')
      .select(
        'state, me, display_name, reconnects, last_error_code, last_error_message'
      )
      .eq('account_id', accountId)
      .maybeSingle();

    if (error || !state) {
      // Empty table = no worker has ever reported for this account.
      if (error) {
        console.error('[whatsapp/health] state read failed:', error.message);
      }
      return NextResponse.json(DISCONNECTED, { headers: CACHE_HEADERS });
    }

    const safeState: ConnectionState = (
      CONNECTION_STATES as readonly string[]
    ).includes(state.state)
      ? (state.state as ConnectionState)
      : 'disconnected';

    const body: ConnectionHealth = {
      state: safeState,
      me: state.me ?? null,
      displayName: state.display_name ?? null,
      reconnects: state.reconnects ?? 0,
      lastError:
        state.last_error_code || state.last_error_message
          ? {
              code: state.last_error_code ?? null,
              message: state.last_error_message ?? null,
            }
          : null,
    };
    return NextResponse.json(body, { headers: CACHE_HEADERS });
  } catch (err) {
    return toErrorResponse(err);
  }
}
