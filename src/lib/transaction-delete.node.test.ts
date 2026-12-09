import assert from 'node:assert/strict';
import { beforeEach, test } from 'node:test';
import { registerSqliteStandIn } from '../test/node-sqlite-stand-in.ts';

registerSqliteStandIn();
const { sqlite } = await import('../test/expo-sqlite-stand-in.ts');
const { freshDatabase } = await import('../test/fresh-database.ts');
const { addedId, addLending, liquid, replaceAccounts } = await import('../test/app-data.ts');
const { dateFromEpochDay } = await import('./database.ts');
const { createPerson, listLendingEntries } = await import('./lending.ts');
const { addQuickTransaction } = await import('./quick-add-tags.ts');
const { accountBalances } = await import('./reports.ts');
const { deleteTransaction } = await import('./transaction-delete.ts');
const { loadEditableTransaction, saveTransactionEdit } = await import('./transaction-edit.ts');
const { addTransfer, loadTransfer } = await import('./transfers.ts');

const day = 20000;
let cash;
let bank;

beforeEach(async () => {
  await freshDatabase();
  [cash, bank] = await replaceAccounts(liquid('Cash'), liquid('Bank'));
});

/** Adds a 10.00 Transaction to Cash, and returns its id. */
function addCashTransaction(input = {}, tagText = '') {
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

const balances = async () =>
  Object.fromEntries((await accountBalances()).map((a) => [a.name, a.balanceMinor]));
// No read returns rows of a deleted Transaction, so the store shows that none are left.
const rowsOf = (table, column, id) =>
  sqlite.prepare(`SELECT count(*) AS n FROM ${table} WHERE ${column} = ?`).get(id).n;
const tagNames = () =>
  sqlite
    .prepare('SELECT name FROM tags ORDER BY id')
    .all()
    .map((tag) => tag.name);

test('deleting an Expense removes its legs, tags and Line Items', async () => {
  const id = await addCashTransaction(
    { lineItems: [{ name: 'Coffee', amountMinor: 300, quantity: null }] },
    'Shared',
  );
  const income = await addCashTransaction({ type: 'INCOME' }, 'Shared');
  assert.deepEqual(await balances(), { Cash: 0, Bank: 0 });

  assert.deepEqual(await deleteTransaction(id), { status: 'deleted' });
  assert.equal(await loadEditableTransaction(id), null);
  assert.equal(rowsOf('legs', 'transactionId', id), 0);
  assert.equal(rowsOf('line_items', 'transactionId', id), 0);
  assert.equal(rowsOf('transaction_tags', 'transactionId', id), 0);
  assert.deepEqual(
    (await loadEditableTransaction(income)).tags.map((tag) => tag.name),
    ['Shared'],
  );
  assert.deepEqual(tagNames(), ['Shared']);
  assert.deepEqual(await balances(), { Cash: 1000, Bank: 0 });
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
  assert.deepEqual(await balances(), { Cash: -700, Bank: 700 });

  await deleteTransaction(id);
  assert.equal(await loadTransfer(id), null);
  assert.deepEqual(await balances(), { Cash: 0, Bank: 0 });
});

test('deleting a lending Transaction removes its entry and asks before creating overpaid credit', async () => {
  const person = await createPerson('Sam');
  const entry = (kind, amountMinor) => ({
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
  assert.equal((await loadEditableTransaction(lent)).amountMinor, 1000);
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

test('editing changes the amount of an Expense and rejects a stale edit', async () => {
  const id = await addCashTransaction({ note: 'typo' });
  const original = await loadEditableTransaction(id);
  const edit = { note: 'typo', excludeFromReport: false, tagText: '', lineItems: [] };
  await assert.rejects(
    saveTransactionEdit(original, { ...edit, amountMinor: 0 }),
    /positive amount/,
  );
  assert.deepEqual(await loadEditableTransaction(id), original);

  await saveTransactionEdit(original, { ...edit, note: 'fixed', amountMinor: 1250 });
  const edited = await loadEditableTransaction(id);
  assert.equal(edited.amountMinor, 1250);
  assert.equal(edited.note, 'fixed');
  assert.deepEqual(await balances(), { Cash: -1250, Bank: 0 });
  await assert.rejects(
    saveTransactionEdit(original, { ...edit, note: 'stale', amountMinor: 900 }),
    /changed or removed/,
  );
  assert.deepEqual(await loadEditableTransaction(id), edited);
});

test('editing changes the amount of a lending Transaction and rejects a changed lending link', async () => {
  const person = await createPerson('Kim');
  const id = await addLending({
    personId: person.id,
    kind: 'LEND',
    amountMinor: 500,
    date: day,
    accountId: cash,
  });
  const edit = { note: '', excludeFromReport: false, tagText: '', lineItems: [] };

  await saveTransactionEdit(await loadEditableTransaction(id), { ...edit, amountMinor: 600 });
  const updated = await loadEditableTransaction(id);
  assert.equal(updated.amountMinor, 600);
  assert.equal(updated.excludeFromReport, 1);
  assert.deepEqual(
    (await listLendingEntries(person.id)).map((e) => e.amountMinor),
    [600],
  );

  await assert.rejects(
    saveTransactionEdit(
      { ...updated, lendingKind: null, personId: null },
      { ...edit, excludeFromReport: true, amountMinor: 700 },
    ),
    /changed or removed/,
  );
  assert.deepEqual(await loadEditableTransaction(id), updated);
});
