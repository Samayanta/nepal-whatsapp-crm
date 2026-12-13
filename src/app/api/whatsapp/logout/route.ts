import { NextResponse } from 'next/server';
import {
  getMessagingAdapter,
  engineErrorResponse,
  requireEngineAdmin,
} from '@/lib/whatsapp/engine-actions';
import { writeAudit } from '@/lib/audit/log';

/**
 * POST /api/whatsapp/logout
 *
 * Log the paired number out of WhatsApp (removes the linked-device
 * session on the phone side and clears the stored session). Admin-only.
 */
export async function POST() {
  const auth = await requireEngineAdmin();
  if (!auth.ok) return auth.response;
  const { accountId, userId } = auth;

  try {
    const adapter = getMessagingAdapter();
    await adapter.logout(accountId);
    void writeAudit({
      accountId,
      actorUserId: userId,
      action: 'whatsapp.logged_out',
    });
    return NextResponse.json({ success: true });
  } catch (error) {
    return engineErrorResponse(error);
  }
}
