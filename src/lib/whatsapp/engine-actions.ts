// Shared glue for the app-side engine routes (pair / logout / reset):
// admin gate + rate limit + adapter error mapping. Kept here so the
// three route files stay thin and the contract is spelled out once.

import { NextResponse } from 'next/server';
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
import { getMessagingAdapter } from '@/lib/messaging';
import { MessagingError } from '@/lib/messaging/adapter';
import { getT } from '@/lib/i18n/translate';

const t = getT('Api');

/**
 * Admin gate for engine (pair/logout/reset) routes. Returns the
 * account context, or a `response` the handler returns as-is.
 */
export async function requireEngineAdmin(): Promise<
  | { ok: true; accountId: string; userId: string }
  | { ok: false; response: NextResponse }
> {
  let accountId: string;
  let userId: string;
  try {
    const ctx = await requireRole('admin');
    accountId = ctx.accountId;
    userId = ctx.userId;
  } catch (error) {
    if (error instanceof UnauthorizedError || error instanceof ForbiddenError) {
      return { ok: false, response: toErrorResponse(error) };
    }
    throw error;
  }

  const limit = checkRateLimit(
    `whatsapp-admin:${userId}`,
    RATE_LIMITS.whatsappAdmin
  );
  if (!limit.success) return { ok: false, response: rateLimitResponse(limit) };

  return { ok: true, accountId, userId };
}

/**
 * Map an adapter failure to an API response. Typed MessagingErrors
 * keep their status hint; worker_unavailable always surfaces as 503
 * with the actionable "engine unreachable" text.
 */
export function engineErrorResponse(error: unknown): NextResponse {
  if (error instanceof MessagingError) {
    const status =
      error.code === 'worker_unavailable' ? 503 : (error.status ?? 502);
    return NextResponse.json(
      { error: error.message, code: error.code },
      { status }
    );
  }
  console.error('[engine-route] unexpected error:', error);
  return NextResponse.json(
    { error: t('common.internalServerError') },
    { status: 500 }
  );
}

export { getMessagingAdapter };
