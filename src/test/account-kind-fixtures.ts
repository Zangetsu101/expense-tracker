// Node test support for the Account rules. Each module that owns a rule writes the rule twice:
// a guard for Account objects and a SQL fragment for queries. assertGuardMatchesSql() checks
// that the two copies pick the same Accounts.
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import type { ArchivableAccount } from '../lib/account-archive.ts';
import { queryAccounts } from '../lib/account-kind.ts';
import { legsSchema } from '../lib/legs-schema.ts';

export type FixtureAccount = { id: number; name: string } & ArchivableAccount;

/**
 * Makes a database with one Account for each kind and archive state, and a Credit Card that
 * the active Liquid Account pays.
 */
export function accountFixtureDb(): DatabaseSync {
  const db = new DatabaseSync(':memory:');
  db.exec(legsSchema);
  db.exec(`INSERT INTO accounts (id, name, currencyCode, archived) VALUES
    (1, 'Cash', 'USD', 0), (2, 'Old cash', 'USD', 1),
    (3, 'Card', 'USD', 0), (4, 'Old card', 'USD', 1),
    (5, 'Stocks', 'USD', 0), (6, 'Old stocks', 'USD', 1),
    (7, 'Paid card', 'USD', 0);
    INSERT INTO credit_cards (accountId, parentAccountId) VALUES (3, NULL), (4, NULL), (7, 1);
    INSERT INTO investments (accountId) VALUES (5), (6);`);
  return db;
}

/**
 * Checks that `guard` and `fragment` pick the same fixture Accounts, and returns their ids.
 * `fragment` gets the alias of the Account table and gives a SQL condition.
 */
export async function assertGuardMatchesSql(
  guard: (account: FixtureAccount) => boolean,
  fragment: (account: string) => string,
): Promise<number[]> {
  const db = accountFixtureDb();
  const accounts = await queryAccounts<{ id: number; name: string; archived: number }>(
    { getAllAsync: async <Row>(sql: string) => db.prepare(sql).all() as Row[] },
    (kindColumns) => `SELECT a.id, a.name, a.archived, ${kindColumns('a')}
      FROM accounts a ORDER BY a.id`,
  );
  const fromGuard = accounts
    .map((account) => ({ ...account, archived: account.archived === 1 }))
    .filter(guard)
    .map(({ id }) => id);
  const fromSql = db
    .prepare(`SELECT a.id FROM accounts a WHERE ${fragment('a')} ORDER BY a.id`)
    .all()
    .map(({ id }) => Number(id));
  assert.deepEqual(fromGuard, fromSql);
  return fromSql;
}
