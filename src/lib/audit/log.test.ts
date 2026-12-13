import { describe, it, expect, vi } from 'vitest';
import { writeAudit, type AuditEntry } from './log';

/** Minimal fake of the Supabase client surface writeAudit uses. */
function fakeDb(behavior: 'ok' | 'dbError' | 'throw') {
  const insert = vi.fn(() => {
    if (behavior === 'throw') throw new Error('network down');
    return {
      then: (resolve: (v: { error: unknown }) => void) => {
        if (behavior === 'ok') resolve({ error: null });
        else resolve({ error: { message: 'rls blocked' } });
      },
    };
  });
  const from = vi.fn(() => ({ insert }));
  return { from, insert };
}

const entry: AuditEntry = {
  accountId: 'acc-1',
  action: 'whatsapp.logged_out',
  actorUserId: 'user-1',
  targetType: 'account',
  targetId: 'acc-1',
  metadata: { reason: 'test' },
};

describe('writeAudit', () => {
  it('inserts a snake_cased row into audit_logs', async () => {
    const db = fakeDb('ok');
    await writeAudit(entry, db as never);

    expect(db.from).toHaveBeenCalledWith('audit_logs');
    expect(db.insert).toHaveBeenCalledWith({
      account_id: 'acc-1',
      actor_user_id: 'user-1',
      action: 'whatsapp.logged_out',
      target_type: 'account',
      target_id: 'acc-1',
      metadata: { reason: 'test' },
    });
  });

  it('nulls the system actor and optional fields by default', async () => {
    const db = fakeDb('ok');
    await writeAudit(
      { accountId: 'acc-1', action: 'whatsapp.connected' },
      db as never
    );

    expect(db.insert).toHaveBeenCalledWith({
      account_id: 'acc-1',
      actor_user_id: null,
      action: 'whatsapp.connected',
      target_type: null,
      target_id: null,
      metadata: {},
    });
  });

  it('never throws — a DB error is logged, not propagated', async () => {
    const errSpy = vi.spyOn(console, 'error').mockImplementation(() => {});
    const db = fakeDb('dbError');
    await expect(writeAudit(entry, db as never)).resolves.toBeUndefined();
    expect(errSpy).toHaveBeenCalled();

    const db2 = fakeDb('throw');
    await expect(writeAudit(entry, db2 as never)).resolves.toBeUndefined();
    errSpy.mockRestore();
  });
});
