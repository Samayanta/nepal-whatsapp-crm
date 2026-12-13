import { NextResponse } from 'next/server';
import { requireRole, toErrorResponse } from '@/lib/auth/account';
import { getMessagingAdapter } from '@/lib/messaging';
import { MessagingError } from '@/lib/messaging/adapter';
import { resolveContactSendTarget } from '@/lib/whatsapp/wa-identity';
import {
  checkRateLimit,
  rateLimitResponse,
  RATE_LIMITS,
} from '@/lib/rate-limit';
import { getT } from '@/lib/i18n/translate';
import {
  removeBusinessReaction,
  setBusinessReaction,
} from '@/lib/inbox/business-reaction';

const t = getT('Api');

/**
 * POST /api/whatsapp/react
 *
 * Body: { message_id: <internal UUID>, emoji: <single emoji or "" to remove> }
 *
 * Sends the reaction through the messaging engine and mirrors it into
 * `message_reactions` (delete on empty emoji). Customer-side reactions
 * arrive via the worker — this route only writes `actor_type = 'agent'`
 * rows.
 */
export async function POST(request: Request) {
  try {
    // Reacting is a write operation (`canSendMessages`), and it pushes the
    // reaction through the engine before mirroring it locally — so, as on
    // /send, a missing role check let a read-only viewer put a visible
    // reaction on the customer's message even though RLS blocked the local
    // mirror.
    const { supabase, accountId, userId } = await requireRole('agent');

    const limit = checkRateLimit(`react:${userId}`, RATE_LIMITS.react);
    if (!limit.success) {
      return rateLimitResponse(limit);
    }

    const body = await request.json();
    const { message_id, emoji } = body as {
      message_id?: string;
      emoji?: string;
    };

    if (!message_id || typeof emoji !== 'string') {
      return NextResponse.json(
        { error: t('react.idEmojiRequired') },
        { status: 400 }
      );
    }

    // Resolve target message + its conversation; verify ownership.
    const { data: targetMessage, error: msgError } = await supabase
      .from('messages')
      .select('id, message_id, conversation_id')
      .eq('id', message_id)
      .maybeSingle();

    if (msgError || !targetMessage) {
      return NextResponse.json(
        { error: t('react.messageNotFound') },
        { status: 404 }
      );
    }

    if (!targetMessage.message_id) {
      // No engine message id yet — usually a sending/failed agent
      // message. We can't react to a message the engine never sent.
      return NextResponse.json({ error: t('react.notSent') }, { status: 400 });
    }

    const { data: conversation, error: convError } = await supabase
      .from('conversations')
      .select('id, account_id, contact:contacts(phone, wa_user_id)')
      .eq('id', targetMessage.conversation_id)
      .eq('account_id', accountId)
      .maybeSingle();

    if (convError || !conversation) {
      return NextResponse.json(
        { error: t('common.conversationNotFound') },
        { status: 404 }
      );
    }

    const contact = Array.isArray(conversation.contact)
      ? conversation.contact[0]
      : conversation.contact;
    // Phone number, or the business-scoped user ID / group jid for a
    // contact with no number (issues #519, §11).
    const sendTarget = resolveContactSendTarget(contact);
    if (!sendTarget) {
      return NextResponse.json(
        { error: t('react.contactNoPhone') },
        { status: 400 }
      );
    }

    try {
      await getMessagingAdapter().sendReaction({
        accountId,
        to: sendTarget.target,
        targetMessageId: targetMessage.message_id,
        emoji: emoji === '' ? null : emoji,
      });
    } catch (err) {
      const message =
        err instanceof Error ? err.message : t('react.unknownMetaError');
      console.error('[whatsapp/react] engine send failed:', message);
      const status =
        err instanceof MessagingError && err.code === 'worker_unavailable'
          ? 503
          : 502;
      return NextResponse.json(
        { error: t('react.metaError', { message }) },
        { status }
      );
    }

    // Mirror into DB. Empty emoji = removal.
    if (emoji === '') {
      const delError = await removeBusinessReaction(supabase, targetMessage.id);

      if (delError) {
        console.error('[whatsapp/react] DB delete failed:', delError.message);
        return NextResponse.json(
          { error: t('react.dbDeleteFailed') },
          { status: 500 }
        );
      }
    } else {
      const upsertError = await setBusinessReaction(
        supabase,
        {
          messageId: targetMessage.id,
          conversationId: targetMessage.conversation_id,
        },
        userId,
        emoji
      );

      if (upsertError) {
        console.error(
          '[whatsapp/react] DB upsert failed:',
          upsertError.message
        );
        return NextResponse.json(
          { error: t('react.dbUpsertFailed') },
          { status: 500 }
        );
      }
    }

    return NextResponse.json({ success: true });
  } catch (error) {
    // requireRole throws Unauthorized/Forbidden; toErrorResponse maps
    // those to 401/403 and collapses anything else to a generic 500.
    console.error('Error in WhatsApp react POST:', error);
    return toErrorResponse(error);
  }
}
