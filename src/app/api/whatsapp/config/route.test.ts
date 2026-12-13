import { beforeEach, describe, expect, it, vi } from 'vitest';

// Phase 2 (DECISIONS D-021): the config route is provider-neutral.
// GET reads whatsapp_connection_state (worker-owned, migration 070)
// plus the mirror_inbound_media setting; POST saves ONLY that setting.

let callerRole = 'admin';
let signedIn = true;

/** Row the session client resolves for whatsapp_connection_state (GET). */
let storedConfig: Record<string, unknown> | null = null;
/** Row the session client resolves for whatsapp_connection_state. */
let storedState: Record<string, unknown> | null = null;
let stateReadError: { message: string } | null = null;
/** Row the service-role client resolves for whatsapp_config (POST). */
let serviceConfigRow: Record<string, unknown> | null = null;

const configInserts: Record<string, unknown>[] = [];
const configUpdates: {
  patch: Record<string, unknown>;
  filters: [string, unknown][];
}[] = [];
let configDeletes = 0;

function makeSessionClient() {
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
        case 'whatsapp_connection_state': {
          // One row carries the connection fields AND the mirror flag;
          // tests set either or both via storedState / storedConfig.
          const row =
            storedState || storedConfig
              ? { ...(storedConfig ?? {}), ...(storedState ?? {}) }
              : null;
          return { data: row, error: stateReadError };
        }
        default:
          return { data: null, error: null };
      }
    };

    const b: Record<string, unknown> = {};
    const chain = () => b;
    for (const m of ['select', 'eq', 'neq']) b[m] = vi.fn(chain);
    b.insert = vi.fn(chain);
    b.update = vi.fn(chain);
    b.delete = vi.fn(() => {
      if (table === 'whatsapp_config') configDeletes += 1;
      return b;
    });
    b.single = vi.fn(async () => result());
    b.maybeSingle = vi.fn(async () => result());
    b.then = (resolve: (v: unknown) => unknown) =>
      resolve({ data: null, error: null });
    return b;
  }

  return {
    auth: {
      getUser: vi.fn(async () =>
        signedIn
          ? { data: { user: { id: 'user-1' } }, error: null }
          : { data: { user: null }, error: { message: 'no session' } }
      ),
    },
    from: vi.fn((table: string) => builder(table)),
  };
}

let supabaseMock = makeSessionClient();

vi.mock('@/lib/supabase/server', () => ({
  createClient: vi.fn(async () => supabaseMock),
}));

vi.mock('@supabase/supabase-js', () => ({
  createClient: vi.fn(() => ({
    from: vi.fn((table: string) => {
      const b: Record<string, unknown> = {};
      const filters: [string, unknown][] = [];
      for (const m of ['select', 'neq']) b[m] = vi.fn(() => b);
      b.eq = vi.fn((column: string, value: unknown) => {
        filters.push([column, value]);
        return b;
      });
      b.insert = vi.fn((row: Record<string, unknown>) => {
        if (table === 'whatsapp_connection_state') configInserts.push(row);
        return b;
      });
      b.update = vi.fn((patch: Record<string, unknown>) => {
        if (table === 'whatsapp_connection_state')
          configUpdates.push({ patch, filters });
        return b;
      });
      b.upsert = vi.fn((row: Record<string, unknown>) => {
        if (table === 'whatsapp_connection_state') configInserts.push(row);
        return b;
      });
      b.maybeSingle = vi.fn(async () => ({
        data: serviceConfigRow,
        error: null,
      }));
      b.then = (resolve: (v: unknown) => unknown) =>
        resolve({ data: null, error: null });
      return b;
    }),
  })),
}));

import { GET, POST, DELETE } from './route';
import { __resetRateLimitForTests } from '@/lib/rate-limit';

beforeEach(() => {
  __resetRateLimitForTests();
  callerRole = 'admin';
  signedIn = true;
  storedConfig = null;
  storedState = null;
  stateReadError = null;
  serviceConfigRow = null;
  configInserts.length = 0;
  configUpdates.length = 0;
  configDeletes = 0;
  supabaseMock = makeSessionClient();
});

describe('GET /api/whatsapp/config (connection state)', () => {
  it('reports disconnected with the mirror default when no rows exist', async () => {
    const res = await GET();

    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({
      state: 'disconnected',
      me: null,
      displayName: null,
      reconnects: 0,
      lastConnectedAt: null,
      lastError: null,
      mirrorInboundMedia: true,
    });
  });

  it('maps a connected worker row and the stored mirror setting', async () => {
    storedState = {
      state: 'connected',
      me: '9779812345678',
      display_name: 'Acme Treks',
      reconnects: 3,
      last_connected_at: '2026-12-12T10:00:00Z',
      last_error_code: null,
      last_error_message: null,
    };
    storedConfig = { mirror_inbound_media: false };

    const res = await GET();

    expect(await res.json()).toEqual({
      state: 'connected',
      me: '9779812345678',
      displayName: 'Acme Treks',
      reconnects: 3,
      lastConnectedAt: '2026-12-12T10:00:00Z',
      lastError: null,
      mirrorInboundMedia: false,
    });
  });

  it('carries the last worker error through', async () => {
    storedState = {
      state: 'error',
      me: null,
      display_name: null,
      reconnects: 7,
      last_connected_at: null,
      last_error_code: 'restart_loop',
      last_error_message: 'worker exited 3 times',
    };

    const res = await GET();

    expect(await res.json()).toMatchObject({
      state: 'error',
      lastError: { code: 'restart_loop', message: 'worker exited 3 times' },
    });
  });

  it('degrades to disconnected when the state read fails', async () => {
    stateReadError = { message: 'relation does not exist' };
    vi.spyOn(console, 'error').mockImplementation(() => {});

    const res = await GET();

    expect(res.status).toBe(200);
    expect(await res.json()).toMatchObject({ state: 'disconnected' });
  });
});

describe('POST /api/whatsapp/config (mirror setting)', () => {
  function postSetting(body: unknown) {
    return POST(
      new Request('http://localhost/api/whatsapp/config', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
      })
    );
  }

  it('upserts mirror_inbound_media on the connection-state row', async () => {
    const res = await postSetting({ mirror_inbound_media: false });

    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({
      success: true,
      mirror_inbound_media: false,
    });
    // A single upsert keyed by account — no separate existence check.
    expect(configInserts).toHaveLength(1);
    expect(configInserts[0]).toEqual({
      account_id: 'acct-1',
      mirror_inbound_media: false,
    });
    expect(configUpdates).toHaveLength(0);
  });

  it('rejects a non-boolean body', async () => {
    const res = await postSetting({ mirror_inbound_media: 'yes' });

    expect(res.status).toBe(400);
  });

  for (const role of ['viewer', 'agent']) {
    it(`refuses a save by a ${role}`, async () => {
      callerRole = role;

      const res = await postSetting({ mirror_inbound_media: true });

      expect(res.status).toBe(403);
    });
  }
});

describe('DELETE /api/whatsapp/config', () => {
  it('removes the settings row as an admin', async () => {
    const res = await DELETE();

    expect(res.status).toBe(200);
    expect(configDeletes).toBe(1);
  });

  it('refuses a delete by a viewer', async () => {
    callerRole = 'viewer';

    const res = await DELETE();

    expect(res.status).toBe(403);
  });
});
