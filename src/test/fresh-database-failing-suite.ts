// The last two tests must fail, so the file name does not end in `.node.test.ts`. That keeps this
// suite out of `pnpm test:node`. `fresh-database.node.test.ts` runs it in a process of its own.
import assert from 'node:assert/strict';
import { beforeEach, test } from 'node:test';
import { setImmediate } from 'node:timers/promises';
import { registerSqliteStandIn } from './node-sqlite-stand-in.ts';

registerSqliteStandIn();
const { failQueries, holdQueries, sqlite } = await import('./expo-sqlite-stand-in.ts');
const { addExpense } = await import('./app-data.ts');
const { freshDatabase, skipLedgerCheck } = await import('./fresh-database.ts');

beforeEach(freshDatabase);

function storeCardWithArchivedPayer() {
  sqlite.exec(`INSERT INTO accounts (id, name, currencyCode) VALUES (2, 'Visa', 'USD');
    INSERT INTO credit_cards (accountId, parentAccountId) VALUES (2, 1);
    UPDATE accounts SET archived = 1 WHERE id = 1;`);
}

test('valid data', () => {});
test('invalid data with skipLedgerCheck()', () => {
  skipLedgerCheck();
  storeCardWithArchivedPayer();
});
test('valid data with a read fault', () => {
  failQueries(new Error('The disk failed.'));
});
test('valid data with a write that stops before its Leg', async () => {
  holdQueries({ table: 'legs' });
  void addExpense(1, 500, new Date());
  await setImmediate();
  assert.equal(sqlite.isTransaction, true, 'the hold stops the write before its Leg');
});
test('valid data with a write that did not start', async () => {
  holdQueries();
  void addExpense(1, 700, new Date());
  await setImmediate();
});
test('no write from the test before', async () => {
  await setImmediate();
  assert.equal(sqlite.prepare('SELECT COUNT(*) AS count FROM transactions').get()?.count, 0);
});
test('invalid data', storeCardWithArchivedPayer);
test('valid data with skipLedgerCheck()', skipLedgerCheck);
