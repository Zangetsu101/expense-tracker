import assert from 'node:assert/strict';
import { test } from 'node:test';
import { accountFixtureDb } from '../test/account-kind-fixtures.ts';
import { expoQueries } from '../test/expo-queries.ts';
import { required } from '../test/required.ts';
import type { Expense, NewTransaction } from './ledger.ts';
import { insertTransaction, loadTransaction, updateTransaction } from './ledger-store.ts';

// Fixture Accounts: 1 Cash, 2 Old cash (archived), 3 Card, 4 Old card (archived), 5 Stocks,
// 6 Old stocks (archived), 7 Paid card.
/** A fresh database for each test, with an Expo-style adapter. */
function ledger() {
  const db = accountFixtureDb();
  db.exec("INSERT INTO people (id, name) VALUES (1, 'Sam')");
  const tx = expoQueries(db);
  /** Saves a Transaction while its Account is active, and then archives the Account. */
  const saveThenArchive = async (transaction: NewTransaction, accountId: number) => {
    db.prepare('UPDATE accounts SET archived = 0 WHERE id = ?').run(accountId);
    const id = await insertTransaction(tx, transaction);
    db.prepare('UPDATE accounts SET archived = 1 WHERE id = ?').run(accountId);
    return id;
  };
  const count = () => db.prepare('SELECT count(*) AS n FROM transactions').get()?.n;
  const loadExpense = async (id: number) => {
    const transaction = required(await loadTransaction(tx, id));
    assert.equal(transaction.kind, 'EXPENSE');
    return transaction;
  };
  const loadTransfer = async (id: number) => {
    const transaction = required(await loadTransaction(tx, id));
    assert.equal(transaction.kind, 'TRANSFER');
    return transaction;
  };
  return { tx, saveThenArchive, count, loadExpense, loadTransfer };
}
const common = { date: 20000, note: null };
const expense = (accountId: number): Omit<Expense, 'id'> => ({
  ...common,
  kind: 'EXPENSE',
  accountId,
  amountMinor: 500,
  categoryId: null,
  excludeFromReport: false,
});
const transfer = (from: number, to: number): NewTransaction => ({
  ...common,
  kind: 'TRANSFER',
  from: { accountId: from, amountMinor: 500 },
  to: { accountId: to, amountMinor: 500 },
});
const archived = (name: string) => ({
  message: `${name} is archived. Restore it or choose another Account.`,
});

test('a new Leg cannot go on an archived Account, for each kind of Transaction', async () => {
  const { tx, count } = ledger();
  const lend = {
    ...common,
    kind: 'LENDING',
    action: 'LEND',
    personId: 1,
    amountMinor: 500,
  } as const;
  const valuation = { ...common, kind: 'VALUATION', amountMinor: 100 } as const;
  await assert.rejects(insertTransaction(tx, expense(2)), archived('Old cash'));
  await assert.rejects(
    insertTransaction(tx, { ...expense(4), kind: 'INCOME' }),
    archived('Old card'),
  );
  await assert.rejects(insertTransaction(tx, transfer(1, 2)), archived('Old cash'));
  await assert.rejects(insertTransaction(tx, transfer(2, 1)), archived('Old cash'));
  await assert.rejects(insertTransaction(tx, transfer(1, 6)), archived('Old stocks'));
  await assert.rejects(
    insertTransaction(tx, { ...valuation, accountId: 6 }),
    archived('Old stocks'),
  );
  await assert.rejects(insertTransaction(tx, { ...lend, accountId: 2 }), archived('Old cash'));
  assert.equal(count(), 0);
});

test('a new Leg can go on an active Account', async () => {
  const { tx, loadTransfer } = ledger();
  const { from, to } = await loadTransfer(await insertTransaction(tx, transfer(1, 3)));
  assert.deepEqual([from.accountId, to.accountId], [1, 3]);
});

test('a Leg on an archived Account stays there through an edit of its amount, date and note', async () => {
  const { tx, saveThenArchive, loadExpense } = ledger();
  const id = await saveThenArchive(expense(2), 2);
  const saved = await loadExpense(id);
  await updateTransaction(tx, { ...saved, amountMinor: 900, date: 20001, note: 'kept' });
  const { accountId, amountMinor, date, note } = await loadExpense(id);
  assert.deepEqual(
    { accountId, amountMinor, date, note },
    { accountId: 2, amountMinor: 900, date: 20001, note: 'kept' },
  );
});

test('a Leg can leave an archived Account', async () => {
  const { tx, saveThenArchive, loadExpense } = ledger();
  const id = await saveThenArchive(expense(2), 2);
  await updateTransaction(tx, { ...(await loadExpense(id)), accountId: 1 });
  assert.equal((await loadExpense(id)).accountId, 1);
});

test('an edit cannot move a Leg to an archived Account', async () => {
  const { tx, loadExpense } = ledger();
  const id = await insertTransaction(tx, expense(1));
  const saved = await loadExpense(id);
  await assert.rejects(updateTransaction(tx, { ...saved, accountId: 2 }), archived('Old cash'));
  assert.equal((await loadExpense(id)).accountId, 1);
});

test('a Transfer on an archived Account can move its other Leg only to an active Account', async () => {
  const { tx, saveThenArchive, loadTransfer } = ledger();
  const moved = await saveThenArchive(transfer(2, 1), 2);
  const savedTransfer = await loadTransfer(moved);
  const accounts = async () => {
    const { from, to } = await loadTransfer(moved);
    return [from.accountId, to.accountId];
  };
  await updateTransaction(tx, { ...savedTransfer, to: { accountId: 3, amountMinor: 500 } });
  assert.deepEqual(await accounts(), [2, 3]);
  await assert.rejects(
    updateTransaction(tx, { ...savedTransfer, to: { accountId: 4, amountMinor: 500 } }),
    archived('Old card'),
  );
  assert.deepEqual(await accounts(), [2, 3]);
});
