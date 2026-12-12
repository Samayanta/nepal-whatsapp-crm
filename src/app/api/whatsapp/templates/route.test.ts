import { beforeEach, describe, expect, it, vi } from 'vitest';

// Local template creation — Phase 2 (DECISIONS D-009): rows are local
// content with status 'APPROVED' (the status the inbox picker and the
// broadcast wizard filter on); no provider call exists to mock.

type Write = {
  kind: 'insert' | 'update';
  row: Record<string, unknown>;
  filters: [string, string, unknown][];
};

const writes: Write[] = [];
let existingTemplate: Record<string, unknown> | null = null;

/** Role `requireRole` reads off the caller's profile row. */
let callerRole = 'admin';

function makeSupabaseMock() {
  function builder(table: string) {
    let write: Write | null = null;
    const result = () => {
      switch (table) {
        case 'profiles':
          return {
            data: { account_id: 'acct-1', account_role: callerRole },
            error: null,
          };
        case 'accounts':
          return { data: { id: 'acct-1', name: 'Acme' }, error: null };
        case 'message_templates':
          return write
            ? { data: { id: 'tpl-1', ...write.row }, error: null }
            : { data: existingTemplate, error: null };
        default:
          return { data: null, error: null };
      }
    };
    const b: Record<string, unknown> = {};
    b.select = vi.fn(() => b);
    for (const op of ['eq', 'is']) {
      b[op] = vi.fn((column: string, value: unknown) => {
        write?.filters.push([op, column, value]);
        return b;
      });
    }
    for (const kind of ['insert', 'update'] as const) {
      b[kind] = vi.fn((row: Record<string, unknown>) => {
        write = { kind, row, filters: [] };
        writes.push(write);
        return b;
      });
    }
    b.single = vi.fn(async () => result());
    b.maybeSingle = vi.fn(async () => result());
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

import { POST } from './route';
import { __resetRateLimitForTests } from '@/lib/rate-limit';

function createTemplate(overrides: Record<string, unknown> = {}) {
  return POST(
    new Request('http://localhost/api/whatsapp/templates', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        name: 'order_update',
        category: 'Utility',
        language: 'en_US',
        body_text: 'Your order shipped.',
        ...overrides,
      }),
    })
  );
}

beforeEach(() => {
  __resetRateLimitForTests();
  writes.length = 0;
  existingTemplate = null;
  callerRole = 'admin';
  supabaseMock = makeSupabaseMock();
});

describe('POST /api/whatsapp/templates (local create)', () => {
  it('inserts an APPROVED local row with the caller as author', async () => {
    const res = await createTemplate();

    expect(res.status).toBe(200);
    expect(writes).toHaveLength(1);
    expect(writes[0].kind).toBe('insert');
    expect(writes[0].row).toMatchObject({
      account_id: 'acct-1',
      user_id: 'user-1',
      name: 'order_update',
      language: 'en_US',
      status: 'APPROVED',
      rejection_reason: null,
      submission_error: null,
    });
    const body = await res.json();
    expect(body.success).toBe(true);
    expect(body.template).toMatchObject({ name: 'order_update' });
    // No dry-run flag anymore — there is no provider round-trip.
    expect(body).not.toHaveProperty('dry_run');
  });

  it('refuses a duplicate name and language combination', async () => {
    existingTemplate = { id: 'tpl-existing' };

    const res = await createTemplate();

    expect(res.status).toBe(409);
    const body = await res.json();
    expect(body.error).toContain('order_update');
    expect(writes).toHaveLength(0);
  });

  it('refuses Authentication templates', async () => {
    const res = await createTemplate({ category: 'Authentication' });

    expect(res.status).toBe(400);
    expect(writes).toHaveLength(0);
  });

  for (const role of ['viewer', 'agent']) {
    it(`refuses creation by a ${role} without writing`, async () => {
      callerRole = role;

      const res = await createTemplate();

      expect(res.status).toBe(403);
      expect(writes).toHaveLength(0);
    });
  }

  it('answers 429 once the per-user whatsapp-admin budget is spent', async () => {
    for (let i = 0; i < 30; i++) {
      const res = await createTemplate();
      expect(res.status).toBe(200);
    }

    const limited = await createTemplate();
    expect(limited.status).toBe(429);
    expect(limited.headers.get('Retry-After')).toMatch(/^\d+$/);
  });
});
