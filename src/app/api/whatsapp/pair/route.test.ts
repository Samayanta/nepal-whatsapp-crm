import { beforeEach, describe, expect, it, vi } from 'vitest';

// Engine routes (pair / logout / reset) — role gate, rate limit, and
// the adapter contract through a fake engine. The wire protocol to
// the real worker is covered by worker-client tests + the worker's
// own server contract tests.

let callerRole = 'admin';

function makeSupabaseMock() {
  function builder(table: string) {
    const result = () => {
      switch (table) {
        case 'profiles':
          return {
            data: { account_id: 'acct-1', account_role: callerRole },
            error: null,
          };
        case 'accounts':
          return { data: { id: 'acct-1', name: 'Acme' }, error: null };
        default:
          return { data: null, error: null };
      }
    };
    const b: Record<string, unknown> = {};
    const chain = () => b;
    for (const m of ['select', 'eq', 'neq']) b[m] = vi.fn(chain);
    b.single = vi.fn(async () => result());
    b.maybeSingle = vi.fn(async () => result());
    b.then = (resolve: (v: unknown) => unknown) =>
      resolve({ data: null, error: null });
    return b;
  }
  return {
    auth: {
      getUser: vi.fn(async () => ({
        data: { user: { id: 'user-1' } },
        error: null,
      })),
    },
    from: vi.fn((table: string) => builder(table)),
  };
}

let supabaseMock = makeSupabaseMock();

vi.mock('@/lib/supabase/server', () => ({
  createClient: vi.fn(async () => supabaseMock),
}));

const engine = vi.hoisted(() => ({
  startPairing: vi.fn(async () => ({ qr: '2@QR-CONTENT' })),
  logout: vi.fn(async () => undefined),
  resetSession: vi.fn(async () => undefined),
}));

vi.mock('@/lib/messaging', () => ({
  getMessagingAdapter: () => engine,
}));

import { POST as pair } from './route';
import { POST as logout } from '../logout/route';
import { POST as reset } from '../reset/route';
import { MessagingError } from '@/lib/messaging/adapter';
import { __resetRateLimitForTests } from '@/lib/rate-limit';

beforeEach(() => {
  __resetRateLimitForTests();
  callerRole = 'admin';
  supabaseMock = makeSupabaseMock();
  engine.startPairing.mockReset();
  engine.startPairing.mockResolvedValue({ qr: '2@QR-CONTENT' });
  engine.logout.mockReset();
  engine.logout.mockResolvedValue(undefined);
  engine.resetSession.mockReset();
  engine.resetSession.mockResolvedValue(undefined);
});

describe('POST /api/whatsapp/pair', () => {
  it('returns the QR content and a renderable PNG data URL', async () => {
    const res = await pair();

    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.qr).toBe('2@QR-CONTENT');
    expect(body.qrDataUrl).toMatch(/^data:image\/png;base64,[A-Za-z0-9+/=]+$/);
  });

  it('refuses a viewer before touching the engine', async () => {
    callerRole = 'viewer';

    const res = await pair();

    expect(res.status).toBe(403);
    expect(engine.startPairing).not.toHaveBeenCalled();
  });

  it('maps a worker_unavailable failure to 503 with the actionable text', async () => {
    engine.startPairing.mockRejectedValue(
      new MessagingError(
        'worker_unavailable',
        'WhatsApp engine unreachable (TimeoutError). Check the worker service and try again.',
        503
      )
    );

    const res = await pair();

    expect(res.status).toBe(503);
    const body = await res.json();
    expect(body.error).toContain('unreachable');
    expect(body.code).toBe('worker_unavailable');
  });

  it('answers 503 when the engine has no QR yet', async () => {
    engine.startPairing.mockResolvedValue({ qr: '' });

    const res = await pair();

    expect(res.status).toBe(503);
  });
});

describe('POST /api/whatsapp/logout', () => {
  it('logs out through the engine', async () => {
    const res = await logout();

    expect(res.status).toBe(200);
    expect(engine.logout).toHaveBeenCalledWith('acct-1');
    await expect(res.json()).resolves.toEqual({ success: true });
  });

  it('refuses a non-admin', async () => {
    callerRole = 'agent';

    const res = await logout();

    expect(res.status).toBe(403);
    expect(engine.logout).not.toHaveBeenCalled();
  });
});

describe('POST /api/whatsapp/reset', () => {
  it('resets the session through the engine', async () => {
    const res = await reset();

    expect(res.status).toBe(200);
    expect(engine.resetSession).toHaveBeenCalledWith('acct-1');
    await expect(res.json()).resolves.toEqual({ success: true });
  });

  it('refuses a non-admin', async () => {
    callerRole = 'viewer';

    const res = await reset();

    expect(res.status).toBe(403);
    expect(engine.resetSession).not.toHaveBeenCalled();
  });
});

describe('engine route rate limit', () => {
  it('answers 429 once the whatsapp-admin budget is spent', async () => {
    for (let i = 0; i < 30; i++) {
      const res = await pair();
      expect(res.status).toBe(200);
    }

    const limited = await pair();
    expect(limited.status).toBe(429);
    expect(limited.headers.get('Retry-After')).toMatch(/^\d+$/);
  });
});
