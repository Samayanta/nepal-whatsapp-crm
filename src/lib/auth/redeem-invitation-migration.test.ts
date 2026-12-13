import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

const migrationsDir = join(process.cwd(), 'supabase', 'migrations');

const migrations = readdirSync(migrationsDir)
  .filter((name) => name.endsWith('.sql'))
  .sort()
  .map((name) => ({
    name,
    sql: readFileSync(join(migrationsDir, name), 'utf8'),
  }));

const tablesWithoutDomainData = new Set([
  'profiles',
  'account_invitations',
  'member_presence',
  'pending_message_statuses',
  // Append-only service-role trail; ON DELETE CASCADE removes rows
  // with the account, and it holds no user-facing domain data whose
  // silent loss should block an account deletion.
  'audit_logs',
]);

function accountScopedTables(): Set<string> {
  const tables = new Set<string>();
  const accountForeignKey =
    /\baccount_id\s+uuid\b[^,;]*references\s+(?:public\.)?accounts\s*\(\s*id\s*\)/i;
  const tableName =
    /(?:create\s+table(?:\s+if\s+not\s+exists)?|alter\s+table)\s+(?:public\.)?(\w+)/i;
  // A table dropped by a later migration (e.g. whatsapp_config in
  // 072) stops being account-scoped — its guard line goes with it.
  const dropTable = /drop\s+table\s+(?:if\s+exists\s+)?(?:public\.)?(\w+)/i;
  for (const { sql } of migrations) {
    for (const statement of sql.split(';')) {
      const dropped = statement.match(dropTable);
      if (dropped) {
        tables.delete(dropped[1].toLowerCase());
        continue;
      }
      if (!accountForeignKey.test(statement)) continue;
      const match = statement.match(tableName);
      if (match) tables.add(match[1].toLowerCase());
    }
  }
  return tables;
}

function latestFunctionBody(functionName: string): string {
  const header = new RegExp(
    `create\\s+or\\s+replace\\s+function\\s+public\\.${functionName}\\s*\\(`,
    'i'
  );
  const latest = migrations.filter(({ sql }) => header.test(sql)).at(-1);
  if (!latest)
    throw new Error(`${functionName} is not defined in any migration`);
  const start = latest.sql.search(header);
  const bodyStart = latest.sql.indexOf('$$', start);
  const bodyEnd = latest.sql.indexOf('$$', bodyStart + 2);
  return latest.sql.slice(bodyStart + 2, bodyEnd);
}

describe('redeem_invitation migration', () => {
  const body = latestFunctionBody('redeem_invitation');

  it('finds the account-scoped tables it is meant to guard', () => {
    const tables = accountScopedTables();
    expect(tables).toContain('contacts');
    expect(tables).toContain('api_keys');
    expect(tables).toContain('quick_replies');
  });

  it('checks every account-scoped table for data before deleting the old account', () => {
    const missing = [...accountScopedTables()]
      .filter((table) => !tablesWithoutDomainData.has(table))
      .filter(
        (table) =>
          !new RegExp(
            `from\\s+${table}\\s+where\\s+account_id\\s*=\\s*v_old_account_id`,
            'i'
          ).test(body)
      );
    expect(missing).toEqual([]);
  });

  it('refuses when the old account has other members', () => {
    expect(body).toMatch(
      /from\s+profiles\s+where\s+account_id\s*=\s*v_old_account_id\s+and\s+user_id\s*<>\s*v_caller_id/i
    );
  });
});

describe('member RPC migrations', () => {
  it.each([
    'set_member_role',
    'remove_account_member',
    'transfer_account_ownership',
  ])(
    '%s locks the caller and target profiles in user_id order',
    (functionName) => {
      expect(latestFunctionBody(functionName)).toMatch(
        /from\s+profiles\s+where\s+user_id\s+in\s*\(\s*auth\.uid\(\),\s*p_\w+\s*\)\s+order\s+by\s+user_id\s+for\s+update/i
      );
    }
  );
});
