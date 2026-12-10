import assert from 'node:assert/strict';
import { beforeEach, test } from 'node:test';
import { registerSqliteStandIn } from '../test/node-sqlite-stand-in.ts';
import { required } from '../test/required.ts';
import type { LendingInput, LendingKind } from './lending.ts';
import type { QuickAddInput } from './quick-add-tags.ts';

registerSqliteStandIn();
const { sqlite } = await import('../test/expo-sqlite-stand-in.ts');
const { freshDatabase } = await import('../test/fresh-database.ts');
const {
  addedId,
  addLending,
  balancesByName,
  editableTransaction,
  liquid,
  replaceAccounts,
  storedTagNames,
} = await import('../test/app-data.ts');
const { dateFromEpochDay } = await import('./database.ts');
const { createPerson, listLendingEntries } = await import('./lending.ts');
const { addQuickTransaction } = await import('./quick-add-tags.ts');
const { deleteTransaction } = await import('./transaction-delete.ts');
const { loadEditableTransaction } = await import('./transaction-edit.ts');
const { addTransfer, loadTransfer } = await import('./transfers.ts');

const day = 20000;
let cash: number;
let bank: number;

beforeEach(async () => {
  await freshDatabase();
  [cash, bank] = await replaceAccounts(liquid('Cash'), liquid('Bank'));
});

/** Adds a 10.00 Transaction to Cash, and returns its id. */
function addCashTransaction(input: Partial<QuickAddInput> = {}, tagText = '') {
  return addedId(() =>
    addQuickTransaction(
      {
        type: 'EXPENSE',
        amountMinor: 1000,
        accountId: cash,
        categoryId: null,
        date: dateFromEpochDay(day),
        note: null,
        ...input,
      },
      tagText,
    ),
  );
}

// No read returns rows of a deleted Transaction, so the store shows that none are left.
const rowsOf = (table: string, column: string, id: number) =>
  required(sqlite.prepare(`SELECT count(*) AS n FROM ${table} WHERE ${column} = ?`).get(id)).n;

test('deleting an Expense removes its legs, tags and Line Items', async () => {
  const id = await addCashTransaction(
    { lineItems: [{ name: 'Coffee', amountMinor: 300, quantity: null }] },
    'Shared',
  );
  const income = await addCashTransaction({ type: 'INCOME' }, 'Shared');
  assert.deepEqual(await balancesByName(), { Cash: 0, Bank: 0 });

  assert.deepEqual(await deleteTransaction(id), { status: 'deleted' });
  assert.equal(await loadEditableTransaction(id), null);
  assert.equal(rowsOf('legs', 'transactionId', id), 0);
  assert.equal(rowsOf('line_items', 'transactionId', id), 0);
  assert.equal(rowsOf('transaction_tags', 'transactionId', id), 0);
  assert.deepEqual(
    (await editableTransaction(income)).tags.map((tag) => tag.name),
    ['Shared'],
  );
  assert.deepEqual(storedTagNames(), ['Shared']);
  assert.deepEqual(await balancesByName(), { Cash: 1000, Bank: 0 });
  await assert.rejects(deleteTransaction(id), /already removed/);
  await assert.rejects(deleteTransaction(0), /Invalid transaction ID/);
});

test('deleting a Transfer restores both Account balances', async () => {
  const id = await addedId(() =>
    addTransfer({
      amountMinor: 700,
      fromAccountId: cash,
      toAccountId: bank,
      note: null,
      date: dateFromEpochDay(day),
    }),
  );
  assert.deepEqual(await balancesByName(), { Cash: -700, Bank: 700 });

  await deleteTransaction(id);
  assert.equal(await loadTransfer(id), null);
  assert.deepEqual(await balancesByName(), { Cash: 0, Bank: 0 });
});

test('deleting a lending Transaction removes its entry and asks before creating overpaid credit', async () => {
  const person = await createPerson('Sam');
  const entry = (kind: LendingKind, amountMinor: number): LendingInput => ({
    personId: person.id,
    kind,
    amountMinor,
    date: day,
    accountId: cash,
  });
  const lent = await addLending(entry('LEND', 1000));
  const repaid = await addLending(entry('RECEIVE_REPAYMENT', 400));

  const warning = await deleteTransaction(lent);
  assert.equal(warning.status, 'confirmation_required');
  assert.deepEqual(
    warning.warnings.map(({ personId, overpaidMinor }) => [personId, overpaidMinor]),
    [[person.id, 400]],
  );
  assert.equal((await editableTransaction(lent)).amountMinor, 1000);
  assert.deepEqual(await deleteTransaction(lent, { confirmOverpayment: true }), {
    status: 'deleted',
  });
  assert.equal(await loadEditableTransaction(lent), null);
  assert.equal(rowsOf('legs', 'transactionId', lent), 0);
  assert.deepEqual(
    (await listLendingEntries(person.id)).map((e) => e.id),
    [repaid],
  );
});
