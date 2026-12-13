import { NextResponse } from 'next/server';
import {
  getMessagingAdapter,
  engineErrorResponse,
  requireEngineAdmin,
} from '@/lib/whatsapp/engine-actions';

/**
 * POST /api/whatsapp/reset
 *
 * Wipe the local WhatsApp session (stored credentials + keys) and
 * return to a clean disconnected state, WITHOUT touching the phone's
 * linked-device entry — pair again afterwards. Admin-only.
 */
export async function POST() {
  const auth = await requireEngineAdmin();
  if (!auth.ok) return auth.response;
  const { accountId } = auth;

  try {
    const adapter = getMessagingAdapter();
    await adapter.resetSession(accountId);
    return NextResponse.json({ success: true });
  } catch (error) {
    return engineErrorResponse(error);
  }
}
