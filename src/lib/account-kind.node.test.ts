import assert from 'node:assert/strict';
import { test } from 'node:test';
import { DatabaseSync } from 'node:sqlite';
import {
  accountKindSql,
  isCreditCardAccount,
  isInvestmentAccount,
  isLiquidAccount,
  queryAccounts,
  withKind,
} from './account-kind.ts';
import { legsSchema } from './legs-schema.ts';
import { expoQueries } from '../test/expo-queries.ts';

const db = new DatabaseSync(':memory:');
db.exec(legsSchema);
db.exec(`INSERT INTO accounts (id, name, currencyCode) VALUES
  (1, 'Wallet', 'USD'), (2, 'Card', 'USD'), (3, 'Stocks', 'USD'), (4, 'Bare card', 'USD');
  INSERT INTO credit_cards (accountId, parentAccountId, statementDay, dueDay) VALUES (2, 1, 20, 5), (4, NULL, NULL, NULL);
  INSERT INTO investments (accountId) VALUES (3);`);
const adapter = expoQueries(db);

test('queryAccounts reads each kind from the marker tables', async () => {
  const rows = await queryAccounts(
    adapter,
    (kindColumns) =>
      `SELECT a.id, ${kindColumns('a')} FROM accounts a WHERE a.id > ? ORDER BY a.id`,
    [0],
  );
  assert.deepEqual(rows, [
    { id: 1, kind: 'LIQUID' },
    { id: 2, kind: 'CREDIT_CARD', card: { parentAccountId: 1, statementDay: 20, dueDay: 5 } },
    { id: 3, kind: 'INVESTMENT' },
    {
      id: 4,
      kind: 'CREDIT_CARD',
      card: { parentAccountId: null, statementDay: null, dueDay: null },
    },
  ]);
});

test('the kind expression gives only the kind name', () => {
  const rows = db
    .prepare(`SELECT ${accountKindSql('a')} AS kind FROM accounts a ORDER BY a.id`)
    .all();
  assert.deepEqual(
    rows.map((row) => row.kind),
    ['LIQUID', 'CREDIT_CARD', 'INVESTMENT', 'CREDIT_CARD'],
  );
});

test('withKind keeps card settings only for a Credit Card', () => {
  const card = { parentAccountId: 1, statementDay: 20, dueDay: 5 };
  assert.deepEqual(withKind({ id: 1 }, 'CREDIT_CARD', card), { id: 1, kind: 'CREDIT_CARD', card });
  assert.deepEqual(withKind({ id: 1 }, 'INVESTMENT', card), { id: 1, kind: 'INVESTMENT' });
  const empty = withKind({ id: 1 }, 'CREDIT_CARD');
  assert.equal(empty.kind, 'CREDIT_CARD');
  assert.deepEqual(empty.card, {
    parentAccountId: null,
    statementDay: null,
    dueDay: null,
  });
});

test('each kind guard accepts only its own kind', async () => {
  const accounts = await queryAccounts<{ id: number }>(
    adapter,
    (kindColumns) => `SELECT a.id, ${kindColumns('a')} FROM accounts a ORDER BY a.id`,
  );
  const ids = (guard: (account: (typeof accounts)[number]) => boolean) =>
    accounts.filter(guard).map(({ id }) => id);
  assert.deepEqual(ids(isLiquidAccount), [1]);
  assert.deepEqual(ids(isCreditCardAccount), [2, 4]);
  assert.deepEqual(ids(isInvestmentAccount), [3]);
});
