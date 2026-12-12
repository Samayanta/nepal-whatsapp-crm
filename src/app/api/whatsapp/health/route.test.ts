import { beforeEach, describe, expect, it, vi } from 'vitest';

// Provider-neutral health — reads whatsapp_connection_state (migration
// 070). The worker is the sole writer; an empty table answers
// 'disconnected' (Phase 2, DECISIONS D-021).

let storedState: Record<string, unknown> | null = null;
let stateReadError: { message: string } | null = null;

vi.mock('@/lib/auth/account', async () => {
  const actual =
    await vi.importActual<typeof import('@/lib/auth/account')>(
      '@/lib/auth/account'
    );
  return {
    ...actual,
    getCurrentAccount: vi.fn(async () => ({
      userId: 'user-1',
      accountId: 'acct-1',
      role: 'viewer',
      account: { id: 'acct-1', name: 'Acme' },
      supabase: {
        from: () => {
          const b: Record<string, unknown> = {};
          b.select = () => b;
          b.eq = () => b;
          b.maybeSingle = async () => ({
            data: storedState,
            error: stateReadError,
          });
          return b;
        },
      },
    })),
  };
});

import { GET } from './route';

beforeEach(() => {
  storedState = null;
  stateReadError = null;
});

describe('GET /api/whatsapp/health (connection state)', () => {
  it('reports disconnected when no worker has ever reported (empty table)', async () => {
    const res = await GET();

    expect(res.status).toBe(200);
    expect(res.headers.get('Cache-Control')).toBe('private, max-age=300');
    expect(await res.json()).toEqual({
      state: 'disconnected',
      me: null,
      displayName: null,
      reconnects: 0,
      lastError: null,
    });
  });

  it('maps a connected worker row', async () => {
    storedState = {
      state: 'connected',
      me: '9779812345678',
      display_name: 'Acme Treks',
      reconnects: 2,
      last_connected_at: '2026-12-12T10:00:00Z',
      last_error_code: null,
      last_error_message: null,
    };

    const res = await GET();

    expect(await res.json()).toEqual({
      state: 'connected',
      me: '9779812345678',
      displayName: 'Acme Treks',
      reconnects: 2,
      lastError: null,
    });
  });

  it('exposes the last error for an error state', async () => {
    storedState = {
      state: 'error',
      me: null,
      display_name: null,
      reconnects: 5,
      last_connected_at: null,
      last_error_code: 'connection_closed',
      last_error_message: 'stream terminated',
    };

    const res = await GET();

    expect(await res.json()).toMatchObject({
      state: 'error',
      reconnects: 5,
      lastError: { code: 'connection_closed', message: 'stream terminated' },
    });
  });

  it('falls back to disconnected when an unknown state value is stored', async () => {
    storedState = {
      state: 'warp_speed',
      me: null,
      display_name: null,
      reconnects: 0,
    };

    const res = await GET();

    expect(await res.json()).toMatchObject({ state: 'disconnected' });
  });

  it('degrades to disconnected when the state read fails', async () => {
    stateReadError = { message: 'relation does not exist' };
    vi.spyOn(console, 'error').mockImplementation(() => {});

    const res = await GET();

    expect(res.status).toBe(200);
    expect(await res.json()).toMatchObject({ state: 'disconnected' });
  });
});
