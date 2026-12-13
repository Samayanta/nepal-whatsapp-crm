import { NextResponse } from 'next/server';
import QRCode from 'qrcode';
import {
  getMessagingAdapter,
  engineErrorResponse,
  requireEngineAdmin,
} from '@/lib/whatsapp/engine-actions';
import { writeAudit } from '@/lib/audit/log';

/**
 * POST /api/whatsapp/pair
 *
 * Begin (or restart) QR pairing through the messaging engine
 * (MESSAGING_PROVIDER selects it; Phase 3 = the Baileys worker).
 * Returns the raw QR content plus a ready-to-render PNG data URL —
 * the QR string itself never persists anywhere, it lives in the
 * worker's memory until scanned and is rendered in the browser only.
 *
 * Admin-only, rate-limited via the whatsapp-admin budget.
 */
export async function POST() {
  const auth = await requireEngineAdmin();
  if (!auth.ok) return auth.response;
  const { accountId, userId } = auth;

  try {
    const adapter = getMessagingAdapter();
    const { qr } = await adapter.startPairing(accountId);
    if (!qr) {
      return NextResponse.json(
        {
          error:
            'No pairing QR available yet — the engine is still connecting. Try again in a moment.',
        },
        { status: 503 }
      );
    }
    const qrDataUrl = await QRCode.toDataURL(qr, { margin: 1, width: 264 });
    void writeAudit({
      accountId,
      actorUserId: userId,
      action: 'whatsapp.pairing_started',
    });
    return NextResponse.json({ qr, qrDataUrl });
  } catch (error) {
    return engineErrorResponse(error);
  }
}
