import { NextResponse } from 'next/server';
import { createClient as createAdminClient } from '@supabase/supabase-js';
import {
  ForbiddenError,
  UnauthorizedError,
  requireRole,
  toErrorResponse,
} from '@/lib/auth/account';
import {
  checkRateLimit,
  rateLimitResponse,
  RATE_LIMITS,
} from '@/lib/rate-limit';
import { getT } from '@/lib/i18n/translate';
import {
  getSessionUser,
  resolveProfileAccountId,
} from '@/lib/auth/session-user';

const t = getT('Api');

// Service-role client: RLS hides other users' rows, so it's needed to
// read the account-scoped settings row on behalf of any member.
// eslint-disable-next-line @typescript-eslint/no-explicit-any
let _adminClient: any = null;
function supabaseAdmin() {
  if (!_adminClient) {
    _adminClient = createAdminClient(
      process.env.NEXT_PUBLIC_SUPABASE_URL!,
      process.env.SUPABASE_SERVICE_ROLE_KEY!
    );
  }
  return _adminClient;
}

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

/**
 * GET /api/whatsapp/config
 *
 * Provider-neutral connection state for the account, read from
 * whatsapp_connection_state (migration 070). The worker is the only
 * writer of that table; until the Phase 3 worker exists the table is
 * empty, so this answers 'disconnected'.
 *
 * Also returns the inbound-media mirror setting — the one whatsapp
 * setting that survives any transport.
 *
 * Response shape:
 *   { state: 'connected', me: '977…', displayName: 'Acme',
 *     reconnects: 2, lastConnectedAt: '…', lastError: null,
 *     mirrorInboundMedia: true }
 *   { state: 'disconnected', me: null, … mirrorInboundMedia: true }
 */
export async function GET() {
  try {
    const session = await getSessionUser();
    if (!session.ok) return session.response;
    const { supabase, user } = session;

    const accountId = await resolveProfileAccountId(supabase, user.id);
    if (!accountId) {
      return NextResponse.json(
        {
          state: 'disconnected',
          me: null,
          displayName: null,
          reconnects: 0,
          lastConnectedAt: null,
          lastError: null,
          mirrorInboundMedia: true,
        },
        { status: 200 }
      );
    }

    // whatsapp_config still carries the mirror setting until Phase 3
    // exit (migration 072) — read it with the member's own client so
    // RLS tenancy applies.
    const { data: config } = await supabase
      .from('whatsapp_config')
      .select('mirror_inbound_media')
      .eq('account_id', accountId)
      .maybeSingle();
    // Undefined on a row read before migration 039 — treat that as on,
    // matching the inbound pipeline's own default.
    const mirrorInboundMedia = config?.mirror_inbound_media !== false;

    const { data: state, error: stateError } = await supabase
      .from('whatsapp_connection_state')
      .select(
        'state, me, display_name, reconnects, last_connected_at, last_error_code, last_error_message'
      )
      .eq('account_id', accountId)
      .maybeSingle();

    if (stateError) {
      console.error('Error reading whatsapp_connection_state:', stateError);
      return NextResponse.json(
        {
          state: 'disconnected',
          me: null,
          displayName: null,
          reconnects: 0,
          lastConnectedAt: null,
          lastError: null,
          mirrorInboundMedia,
        },
        { status: 200 }
      );
    }

    const safeState =
      state && (CONNECTION_STATES as readonly string[]).includes(state.state)
        ? (state.state as (typeof CONNECTION_STATES)[number])
        : 'disconnected';

    return NextResponse.json({
      state: safeState,
      me: state?.me ?? null,
      displayName: state?.display_name ?? null,
      reconnects: state?.reconnects ?? 0,
      lastConnectedAt: state?.last_connected_at ?? null,
      lastError:
        state?.last_error_code || state?.last_error_message
          ? {
              code: state.last_error_code,
              message: state.last_error_message,
            }
          : null,
      mirrorInboundMedia,
    });
  } catch (error) {
    console.error('Error in WhatsApp config GET:', error);
    return NextResponse.json(
      {
        state: 'disconnected',
        me: null,
        displayName: null,
        reconnects: 0,
        lastConnectedAt: null,
        lastError: null,
        mirrorInboundMedia: true,
      },
      { status: 200 }
    );
  }
}

/**
 * POST /api/whatsapp/config
 *
 * Saves the transport-neutral WhatsApp settings. After Phase 2
 * (DECISIONS D-009) that is exactly one field: mirror_inbound_media,
 * the toggle that governs whether inbound media is copied into the
 * account's chat-media bucket.
 *
 * Body: { mirror_inbound_media: boolean }
 */
export async function POST(request: Request) {
  try {
    const { accountId, userId } = await requireRole('admin');

    const limit = checkRateLimit(
      `whatsapp-admin:${userId}`,
      RATE_LIMITS.whatsappAdmin
    );
    if (!limit.success) return rateLimitResponse(limit);

    let body: { mirror_inbound_media?: unknown };
    try {
      body = await request.json();
    } catch {
      return NextResponse.json(
        { error: t('whatsappConfig.invalidBody') },
        { status: 400 }
      );
    }

    if (typeof body.mirror_inbound_media !== 'boolean') {
      return NextResponse.json(
        { error: t('whatsappConfig.mirrorInboundRequired') },
        { status: 400 }
      );
    }

    // Upsert: keep the existing row (it may still hold the interim
    // Meta transport's credentials until Phase 3 exit) and only flip
    // the setting; create a bare row when none exists yet.
    const { data: existing } = await supabaseAdmin()
      .from('whatsapp_config')
      .select('id')
      .eq('account_id', accountId)
      .maybeSingle();

    if (existing) {
      const { error } = await supabaseAdmin()
        .from('whatsapp_config')
        .update({ mirror_inbound_media: body.mirror_inbound_media })
        .eq('account_id', accountId);
      if (error) {
        console.error('Error updating whatsapp_config:', error);
        return NextResponse.json(
          { error: t('whatsappConfig.updateFailed') },
          { status: 500 }
        );
      }
    } else {
      const { error } = await supabaseAdmin().from('whatsapp_config').insert({
        account_id: accountId,
        user_id: userId,
        mirror_inbound_media: body.mirror_inbound_media,
      });
      if (error) {
        console.error('Error inserting whatsapp_config:', error);
        return NextResponse.json(
          { error: t('whatsappConfig.saveFailed') },
          { status: 500 }
        );
      }
    }

    return NextResponse.json({
      success: true,
      mirror_inbound_media: body.mirror_inbound_media,
    });
  } catch (error) {
    if (error instanceof UnauthorizedError || error instanceof ForbiddenError) {
      return toErrorResponse(error);
    }
    console.error('Error in WhatsApp config POST:', error);
    return NextResponse.json(
      { error: t('common.internalServerError') },
      { status: 500 }
    );
  }
}

/**
 * DELETE /api/whatsapp/config
 *
 * Removes the account's whatsapp_config row. During Phase 2/3 that
 * also drops the interim Meta transport's stored credentials; once
 * migration 072 drops the table this route is removed with it.
 */
export async function DELETE() {
  try {
    const { supabase, accountId } = await requireRole('admin');

    const { error: deleteError } = await supabase
      .from('whatsapp_config')
      .delete()
      .eq('account_id', accountId);

    if (deleteError) {
      console.error('Error deleting whatsapp_config:', deleteError);
      return NextResponse.json(
        { error: t('whatsappConfig.deleteFailed') },
        { status: 500 }
      );
    }

    return NextResponse.json({ success: true });
  } catch (error) {
    if (error instanceof UnauthorizedError || error instanceof ForbiddenError) {
      return toErrorResponse(error);
    }
    console.error('Error in WhatsApp config DELETE:', error);
    return NextResponse.json(
      { error: t('common.internalServerError') },
      { status: 500 }
    );
  }
}
