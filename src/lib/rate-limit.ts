/**
 * In-memory per-key rate limiter — the Next.js glue half.
 *
 * The engine (buckets, budgets, client-IP parsing) lives in
 * `./rate-limit-core`, which is deliberately Next-free so the
 * WhatsApp worker's inbound pipeline can share it; this module adds
 * the standard 429 response builder and re-exports everything for app
 * callers. See rate-limit-core.ts for the scaling trade-offs.
 */

import { NextResponse } from 'next/server';
import { getT } from '@/lib/i18n/translate';

const t = getT('LibErrors');

export {
  checkRateLimit,
  getClientIp,
  RATE_LIMITS,
  __resetRateLimitForTests,
} from './rate-limit-core';
export type { RateLimitOptions, RateLimitResult } from './rate-limit-core';

import type { RateLimitResult } from './rate-limit-core';

/**
 * Standard 429 response with the headers clients expect (RFC 6585 +
 * draft-ietf-httpapi-ratelimit-headers). Callers just `return` this.
 */
export function rateLimitResponse(result: RateLimitResult): NextResponse {
  const retryAfterSec = Math.max(
    1,
    Math.ceil((result.reset - Date.now()) / 1000)
  );
  return NextResponse.json(
    {
      error: t('rateLimitExceeded'),
      retry_after_seconds: retryAfterSec,
    },
    {
      status: 429,
      headers: {
        'Retry-After': String(retryAfterSec),
        'X-RateLimit-Limit': String(result.limit),
        'X-RateLimit-Remaining': String(result.remaining),
        'X-RateLimit-Reset': String(Math.ceil(result.reset / 1000)),
      },
    }
  );
}
