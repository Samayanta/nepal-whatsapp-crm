import { beforeEach, describe, expect, it, vi } from 'vitest';

// ---------------------------------------------------------------------------
// Local template CRUD — Phase 2 (DECISIONS D-009). Both handlers are
// local-only, but the admin role gate from GHSA-m4fx-g6pr-hrw8 stays:
// message templates are settings-class data, so `requireRole` is the
// real implementation here — only the profile row it reads is mocked —
// so these tests exercise the actual role comparison.
// ---------------------------------------------------------------------------

/** Role `requireRole` reads off the caller's profile row. */
let callerRole = 'admin';

const TEMPLATE = {
  id: '3f1c9d2e-4b5a-4c6d-8e7f-0a1b2c3d4e5f',
  name: 'order_update',
  status: 'APPROVED',
  category: 'Marketing',
  meta_template_id: null,
  language: 'en_US',
};

let templateRow: Record<string, unknown> | null = TEMPLATE;

/** Local writes the route managed to land. */
const templateUpdates: Record<string, unknown>[] = [];
let templateDeletes = 0;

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
        case 'message_templates':
          return { data: templateRow, error: null };
        default:
          return { data: null, error: null };
      }
    };

    const b: Record<string, unknown> = {};
    const chain = () => b;
    for (const m of ['select', 'eq', 'in', 'order', 'limit'])
      b[m] = vi.fn(chain);
    b.update = vi.fn((patch: Record<string, unknown>) => {
      if (table === 'message_templates') templateUpdates.push(patch);
      return b;
    });
    b.delete = vi.fn(() => {
      if (table === 'message_templates') templateDeletes += 1;
      return b;
    });
    b.single = vi.fn(async () => result());
    b.maybeSingle = vi.fn(async () => result());
    b.then = (resolve: (v: unknown) => unknown) => resolve(result());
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

import { PATCH, DELETE } from './route';
import { __resetRateLimitForTests } from '@/lib/rate-limit';

const params = Promise.resolve({ id: TEMPLATE.id });

function patchTemplate(overrides: Record<string, unknown> = {}) {
  return PATCH(
    new Request('http://localhost/api/whatsapp/templates/' + TEMPLATE.id, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        name: 'order_update',
        category: 'Marketing',
        language: 'en_US',
        body_text: 'Rewritten by an unprivileged member',
        ...overrides,
      }),
    }),
    { params }
  );
}

beforeEach(() => {
  __resetRateLimitForTests();
  templateUpdates.length = 0;
  templateDeletes = 0;
  callerRole = 'admin';
  templateRow = TEMPLATE;
  supabaseMock = makeSupabaseMock();
});

describe('template CRUD role gate (GHSA-m4fx-g6pr-hrw8)', () => {
  for (const role of ['viewer', 'agent']) {
    it(`refuses PATCH for a ${role} before writing`, async () => {
      callerRole = role;
      const res = await patchTemplate();
      expect(res.status).toBe(403);
      expect(templateUpdates).toHaveLength(0);
    });

    it(`refuses DELETE for a ${role} before writing`, async () => {
      callerRole = role;
      const res = await DELETE(new Request('http://localhost/t'), { params });
      expect(res.status).toBe(403);
      expect(templateDeletes).toBe(0);
    });
  }

  it('still lets an admin edit and delete', async () => {
    const patched = await patchTemplate();
    expect(patched.status).toBe(200);

    const deleted = await DELETE(new Request('http://localhost/t'), { params });
    expect(deleted.status).toBe(200);
  });
});

describe('template CRUD rate limit', () => {
  it('answers 429 once the per-user budget is spent', async () => {
    for (let i = 0; i < 30; i++) {
      const res = await DELETE(new Request('http://localhost/t'), { params });
      expect(res.status).toBe(200);
    }

    const limited = await DELETE(new Request('http://localhost/t'), { params });
    expect(limited.status).toBe(429);
    expect(limited.headers.get('Retry-After')).toMatch(/^\d+$/);
  });
});

describe('PATCH local edit', () => {
  it('updates the local row and keeps its status', async () => {
    const res = await patchTemplate();

    expect(res.status).toBe(200);
    expect(templateUpdates).toHaveLength(1);
    expect(templateUpdates[0]).toMatchObject({
      category: 'Marketing',
      body_text: 'Rewritten by an unprivileged member',
      rejection_reason: null,
      submission_error: null,
    });
    // Local content: an edit must not flip the row back into a
    // provider-approval status.
    expect(templateUpdates[0]).not.toHaveProperty('status');
  });

  it('allows changing the category freely (no provider-side lock)', async () => {
    const res = await patchTemplate({ category: 'Utility' });

    expect(res.status).toBe(200);
    expect(templateUpdates[0]).toMatchObject({ category: 'Utility' });
  });

  it('answers 404 when no row matched', async () => {
    templateRow = null;

    const res = await patchTemplate();

    expect(res.status).toBe(404);
  });

  it('rejects a malformed template id before touching the database', async () => {
    const res = await PATCH(
      new Request('http://localhost/api/whatsapp/templates/not-a-uuid', {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          name: 'order_update',
          category: 'Marketing',
          language: 'en_US',
          body_text: 'x',
        }),
      }),
      { params: Promise.resolve({ id: '../etc/passwd' }) }
    );

    expect(res.status).toBe(400);
    expect(templateUpdates).toHaveLength(0);
  });
});

describe('DELETE local delete', () => {
  it('removes the local row only', async () => {
    const res = await DELETE(new Request('http://localhost/t'), { params });

    expect(res.status).toBe(200);
    expect(templateDeletes).toBe(1);
    const body = await res.json();
    expect(body.success).toBe(true);
  });
});
