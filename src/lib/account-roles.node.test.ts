import assert from 'node:assert/strict';
import { test } from 'node:test';
import { DatabaseSync } from 'node:sqlite';
import { accountRoleSql, canFillRole } from './account-roles.ts';
import { legsSchema } from './legs-schema.ts';

const db = new DatabaseSync(':memory:');
db.exec(legsSchema);
db.exec(`INSERT INTO accounts (id, name, currencyCode, archived) VALUES
  (1, 'Wallet', 'USD', 0), (2, 'Card', 'USD', 0), (3, 'Stocks', 'USD', 0),
  (4, 'Old wallet', 'USD', 1), (5, 'Old card', 'USD', 1), (6, 'Old stocks', 'USD', 1);
  INSERT INTO credit_cards (accountId) VALUES (2), (5);
  INSERT INTO investments (accountId) VALUES (3), (6);`);

const accounts = [
  { id: 1, kind: 'LIQUID', archived: 0 },
  { id: 2, kind: 'CREDIT_CARD', archived: 0 },
  { id: 3, kind: 'INVESTMENT', archived: 0 },
  { id: 4, kind: 'LIQUID', archived: 1 },
  { id: 5, kind: 'CREDIT_CARD', archived: 1 },
  { id: 6, kind: 'INVESTMENT', archived: 1 },
] as const;

const idsByRole = {
  favorite: [1, 2],
  homeDeck: [1, 2],
  cardPayer: [1],
  investmentCash: [1],
  entryAccount: [1, 2, 4, 5],
  dividendDestination: [1, 4],
  homeActivity: [1, 2, 4, 5],
  displayRate: [1, 2, 3],
  formChoice: [1, 2, 3],
  reportsAccount: [1, 2, 3],
} as const;

for (const [role, ids] of Object.entries(idsByRole) as [
  keyof typeof idsByRole,
  readonly number[],
][]) {
  test(`the ${role} role accepts Accounts ${ids.join(', ')} in code and in SQL`, () => {
    const inCode = accounts.filter((account) => canFillRole(role, account)).map(({ id }) => id);
    const inSql = db
      .prepare(`SELECT a.id FROM accounts a WHERE ${accountRoleSql(role, 'a.id')} ORDER BY a.id`)
      .all()
      .map((row) => row.id);
    assert.deepEqual(inCode, ids);
    assert.deepEqual(inSql, ids);
  });
}

test('an Account without an archive state is active', () => {
  assert.equal(canFillRole('cardPayer', { kind: 'LIQUID' }), true);
  assert.equal(canFillRole('cardPayer', { kind: 'LIQUID', archived: true }), false);
});
