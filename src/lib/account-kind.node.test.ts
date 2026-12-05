import assert from 'node:assert/strict';
import { test } from 'node:test';
import { DatabaseSync } from 'node:sqlite';
import { accountKindColumns, accountKindSql, readAccountKind } from './account-kind.ts';
import { legsSchema } from './legs-schema.ts';

const db = new DatabaseSync(':memory:');
db.exec(legsSchema);
db.exec(`INSERT INTO accounts (id, name, currencyCode) VALUES
  (1, 'Wallet', 'USD'), (2, 'Card', 'USD'), (3, 'Stocks', 'USD'), (4, 'Bare card', 'USD');
  INSERT INTO credit_cards (accountId, parentAccountId, statementDay, dueDay) VALUES (2, 1, 20, 5), (4, NULL, NULL, NULL);
  INSERT INTO investments (accountId) VALUES (3);`);

test('the kind columns read each kind from the marker tables', () => {
  const rows = db
    .prepare(`SELECT a.id, ${accountKindColumns('a')} FROM accounts a ORDER BY a.id`)
    .all()
    .map(readAccountKind);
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

test('a Credit Card row without settings is an error', () => {
  assert.throws(() => readAccountKind({ kind: 'CREDIT_CARD', card: null }), /Credit Card settings/);
});
