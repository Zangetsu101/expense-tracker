import assert from 'node:assert/strict';
import { beforeEach, test } from 'node:test';
import { registerSqliteStandIn } from '../test/node-sqlite-stand-in.ts';
import type { QuickAddInput } from './quick-add-tags.ts';
import type { EditableTransaction, TransactionEditInput } from './transaction-edit.ts';

registerSqliteStandIn();
const { failCommits, failQueries } = await import('../test/expo-sqlite-stand-in.ts');
const { freshDatabase } = await import('../test/fresh-database.ts');
const {
  addAccounts,
  addCategory,
  addedId,
  addLending,
  balancesByName,
  creditCard,
  editableTransaction,
  investment,
  liquid,
  replaceAccounts,
  storedTagNames,
  storedTransfer,
} = await import('../test/app-data.ts');
const { dateFromEpochDay } = await import('./database.ts');
const { createPerson, listLendingEntries } = await import('./lending.ts');
const { addQuickTransaction } = await import('./quick-add-tags.ts');
const { addTransfer } = await import('./transfers.ts');
const { loadEditableTransaction, saveTransactionEdit } = await import('./transaction-edit.ts');
const { transactionTitle } = await import('./transaction-format.ts');

const day = 20000;
let cash: number;
let bank: number;
let food: number;

beforeEach(async () => {
  await freshDatabase();
  [cash, bank] = await replaceAccounts(liquid('Cash'), liquid('Bank'));
  food = await addCategory('Food', 'EXPENSE');
});

/** Adds a 12.34 Food Expense from Cash, and returns its id. */
function addExpense(input: Partial<QuickAddInput> = {}, tagText = '') {
  return addedId(() =>
    addQuickTransaction(
      {
        type: 'EXPENSE',
        amountMinor: 1234,
        accountId: cash,
        categoryId: food,
        date: dateFromEpochDay(day),
        note: null,
        ...input,
      },
      tagText,
    ),
  );
}

/** Lends 3.00 from Cash to the person, and returns the id of the lending Transaction. */
const lend = (personId: number, amountMinor = 300) =>
  addLending({ personId, kind: 'LEND', amountMinor, accountId: cash, date: day });

const plainEdit = { note: '', excludeFromReport: false, tagText: '' };

test('receipt data includes the lending kind and person', async () => {
  const sam = await createPerson('Sam');
  const id = await lend(sam.id);
  const transfer = await addedId(() =>
    addTransfer({ amountMinor: 500, fromAccountId: cash, toAccountId: bank, note: null }),
  );

  const receipt = await editableTransaction(id);
  assert.equal(transactionTitle(receipt), 'Lent to Sam');
  assert.equal(receipt.personId, sam.id);
  assert.equal(receipt.lendingKind, 'LEND');
  assert.equal(receipt.type, 'EXPENSE');
  assert.equal(await loadEditableTransaction(transfer), null);
});

test('edits tags, note and exclusion without changing financial fields or shared tags', async () => {
  const id = await addExpense({ note: 'old' }, 'Food');
  const transfer = await addedId(() =>
    addTransfer({
      amountMinor: 500,
      fromAccountId: cash,
      toAccountId: bank,
      note: null,
      tagText: 'Shared',
    }),
  );
  const original = await editableTransaction(id);
  assert.equal(original.reportExclusionLocked, 0);
  assert.deepEqual(
    original.tags.map((tag) => tag.name),
    ['Food'],
  );

  await saveTransactionEdit(original, {
    note: '  lunch  ',
    excludeFromReport: true,
    tagText: ' food, Shared, shared, New ',
  });
  const edited = await editableTransaction(id);
  assert.deepEqual(
    {
      amountMinor: edited.amountMinor,
      date: edited.date,
      accountId: edited.accountId,
      categoryId: edited.categoryId,
      note: edited.note,
      excludeFromReport: edited.excludeFromReport,
    },
    {
      amountMinor: 1234,
      date: day,
      accountId: cash,
      categoryId: food,
      note: 'lunch',
      excludeFromReport: 1,
    },
  );
  assert.deepEqual(
    edited.tags.map((tag) => tag.name),
    ['Food', 'Shared', 'New'],
  );
  assert.deepEqual(storedTagNames(), ['Food', 'Shared', 'New']);

  await saveTransactionEdit(edited, plainEdit);
  const cleared = await editableTransaction(id);
  assert.equal(cleared.note, null);
  assert.equal(cleared.excludeFromReport, 0);
  assert.deepEqual(cleared.tags, []);
  assert.deepEqual(
    (await storedTransfer(transfer)).tags.map((tag) => tag.name),
    ['Shared'],
  );
});

test('editing a linked principal cannot include it in reports', async () => {
  const id = await lend((await createPerson('Sam')).id);
  assert.equal((await editableTransaction(id)).reportExclusionLocked, 1);

  await saveTransactionEdit(await editableTransaction(id), {
    note: 'principal note',
    excludeFromReport: false,
    tagText: '',
  });
  assert.equal((await editableTransaction(id)).excludeFromReport, 1);
  assert.equal((await editableTransaction(id)).note, 'principal note');
});

test('rejects invalid input, missing and transfer transactions', async () => {
  const id = await addExpense();
  const transfer = await addedId(() =>
    addTransfer({ amountMinor: 500, fromAccountId: cash, toAccountId: bank, note: null }),
  );
  assert.equal(await loadEditableTransaction(transfer), null);
  assert.equal(await loadEditableTransaction(999), null);
  await assert.rejects(() => loadEditableTransaction(-1), /Invalid transaction ID/);
  const original = await editableTransaction(id);
  await assert.rejects(
    () => saveTransactionEdit(original, { note: 'x', excludeFromReport: true, tagText: 'a,' }),
    /empty tags/,
  );
  await assert.rejects(
    () =>
      saveTransactionEdit(
        // The type does not allow a Transfer, but the guard must reject one at run time.
        { ...original, id: transfer, type: 'TRANSFER' as EditableTransaction['type'] },
        { note: 'x', excludeFromReport: true, tagText: '' },
      ),
    /Transfers/,
  );
  assert.deepEqual(await editableTransaction(id), original);
});

for (const [field, change] of [
  ['note', async () => ({ note: 'another edit' })],
  ['amount', async () => ({ amountMinor: 999 })],
  ['category', async () => ({ categoryId: await addCategory('Travel', 'EXPENSE') })],
  ['tags', async () => ({ tagText: 'Shared' })],
] as const) {
  test(`rejects a stale edit after another edit of the ${field}`, async () => {
    const id = await addExpense();
    const stale = await editableTransaction(id);
    await saveTransactionEdit(stale, { ...plainEdit, ...(await change()) });
    const current = await editableTransaction(id);

    await assert.rejects(
      () =>
        saveTransactionEdit(stale, {
          note: 'overwrite',
          excludeFromReport: true,
          tagText: 'Unwanted',
        }),
      /changed or removed/,
    );
    assert.deepEqual(await editableTransaction(id), current);
    assert.equal(storedTagNames().includes('Unwanted'), false);
  });
}

test('line items are optional, editable, and independent of transaction amount', async () => {
  const id = await addExpense({ lineItems: [{ name: 'Coffee', amountMinor: 100, quantity: 2 }] });
  const original = await editableTransaction(id);
  assert.deepEqual(
    original.lineItems.map(({ name, amountMinor, quantity }) => ({ name, amountMinor, quantity })),
    [{ name: 'Coffee', amountMinor: 100, quantity: 2 }],
  );

  await saveTransactionEdit(original, {
    ...plainEdit,
    lineItems: [
      { name: 'Snack', amountMinor: 9000, quantity: 1.5 },
      { id: original.lineItems[0].id, name: 'Tea', amountMinor: 75, quantity: null },
    ],
  });
  const edited = await editableTransaction(id);
  assert.equal(edited.amountMinor, 1234);
  assert.deepEqual(
    edited.lineItems.map(({ name, amountMinor, quantity }) => [name, amountMinor, quantity]),
    [
      ['Tea', 75, null],
      ['Snack', 9000, 1.5],
    ],
  );

  for (const item of [
    { name: '', amountMinor: 1, quantity: null },
    { name: 'x', amountMinor: NaN, quantity: null },
    { name: 'x', amountMinor: Number.MAX_SAFE_INTEGER + 1, quantity: null },
    { name: 'x', amountMinor: 1, quantity: Infinity },
  ])
    await assert.rejects(
      () => saveTransactionEdit(edited, { ...plainEdit, note: 'bad', lineItems: [item] }),
      /Line item/,
    );
  assert.deepEqual(await editableTransaction(id), edited);

  await saveTransactionEdit(edited, { ...plainEdit, lineItems: [] });
  assert.deepEqual((await editableTransaction(id)).lineItems, []);
});

test('a stale Line Item list is rejected', async () => {
  const id = await addExpense({ lineItems: [{ name: 'Coffee', amountMinor: 100, quantity: 2 }] });
  const stale = await editableTransaction(id);
  await saveTransactionEdit(stale, {
    ...plainEdit,
    lineItems: [{ ...stale.lineItems[0], name: 'External' }],
  });

  await assert.rejects(
    () => saveTransactionEdit(stale, { ...plainEdit, note: 'stale', lineItems: [] }),
    /changed or removed/,
  );
  const current = await editableTransaction(id);
  assert.equal(current.note, null);
  assert.deepEqual(
    current.lineItems.map((item) => item.name),
    ['External'],
  );
});

test('a failed Line Item write rolls back the note, tags and Line Items', async () => {
  const id = await addExpense(
    { lineItems: [{ name: 'Coffee', amountMinor: 100, quantity: 2 }] },
    'Food',
  );
  const original = await editableTransaction(id);
  const tags = storedTagNames();
  failQueries(new Error('item failed'), { table: 'line_items', writes: true });

  await assert.rejects(
    () =>
      saveTransactionEdit(original, {
        note: 'rollback item',
        excludeFromReport: true,
        tagText: 'NewTag',
        lineItems: [{ name: 'Failure', amountMinor: 1, quantity: null }],
      }),
    /item failed/,
  );
  assert.deepEqual(await editableTransaction(id), original);
  assert.deepEqual(storedTagNames(), tags);
});

test('note-only edits preserve zero and negative Line Item amounts', async () => {
  const id = await addExpense({
    lineItems: [
      { name: 'Credit', amountMinor: -125, quantity: null },
      { name: 'Free', amountMinor: 0, quantity: null },
    ],
  });
  const original = await editableTransaction(id);
  await saveTransactionEdit(original, {
    ...plainEdit,
    note: 'updated',
    lineItems: original.lineItems,
  });
  assert.deepEqual(
    (await editableTransaction(id)).lineItems.map((item) => item.amountMinor),
    [-125, 0],
  );
});

test('a failed commit rolls back the note, links and new tags', async () => {
  const id = await addExpense({}, 'Food');
  const original = await editableTransaction(id);
  const tags = storedTagNames();
  failCommits(new Error('commit failed'));

  await assert.rejects(
    () =>
      saveTransactionEdit(original, {
        note: 'rollback',
        excludeFromReport: true,
        tagText: 'Brand New',
      }),
    /commit failed/,
  );
  assert.deepEqual(await editableTransaction(id), original);
  assert.deepEqual(storedTagNames(), tags);
});

test('Receipt amount edits require confirmation only when they increase overpaid credit', async () => {
  const person = await createPerson('Edit test');
  const id = await lend(person.id, 1000);
  await addLending({
    personId: person.id,
    kind: 'RECEIVE_REPAYMENT',
    amountMinor: 800,
    accountId: cash,
    date: day,
  });
  const edit = { ...plainEdit, lineItems: [] };

  assert.equal(
    await saveTransactionEdit(await editableTransaction(id), { ...edit, amountMinor: 900 }),
    undefined,
  );
  const receipt = await editableTransaction(id);
  assert.equal(receipt.amountMinor, 900);
  const changed = { ...edit, note: 'Changed', tagText: 'Trip', amountMinor: 700 };
  const warning = await saveTransactionEdit(receipt, changed);
  assert.ok(warning);
  assert.equal(warning.status, 'confirmation_required');
  assert.deepEqual(
    warning.warnings.map(({ personId, overpaidMinor }) => [personId, overpaidMinor]),
    [[person.id, 100]],
  );
  assert.deepEqual(await editableTransaction(id), receipt);

  await saveTransactionEdit(receipt, { ...changed, confirmOverpayment: true });
  const edited = await editableTransaction(id);
  assert.equal(edited.amountMinor, 700);
  assert.equal(edited.excludeFromReport, 1);
  assert.deepEqual(
    edited.tags.map((tag) => tag.name),
    ['Trip'],
  );
  assert.equal(edited.note, 'Changed');
});

test('an amount edit of a split expense keeps its shares and moves the balance', async () => {
  const person = await createPerson('Split test');
  const id = await addExpense({
    amountMinor: 1000,
    shares: [{ personId: person.id, amountMinor: 400 }],
  });
  await saveTransactionEdit(await editableTransaction(id), {
    ...plainEdit,
    lineItems: [],
    amountMinor: 1200,
  });
  const edited = await editableTransaction(id);
  assert.equal(edited.amountMinor, 1200);
  assert.deepEqual(
    edited.shares.map(({ personId, amountMinor }) => [personId, amountMinor]),
    [[person.id, 400]],
  );
  assert.deepEqual(await balancesByName(), { Cash: -1200, Bank: 0 });
});

test('links Income to an Expense and requires a Category when removing the link', async () => {
  const salary = await addCategory('Salary', 'INCOME');
  const expense = await addExpense({ amountMinor: 500 });
  const id = await addExpense({
    type: 'INCOME',
    amountMinor: 100,
    accountId: bank,
    categoryId: salary,
    date: dateFromEpochDay(day + 1),
  });
  const edit = { ...plainEdit, lineItems: [], amountMinor: 100 };

  await saveTransactionEdit(await editableTransaction(id), {
    ...edit,
    reimbursement: { expenseId: expense, personId: null },
  });
  const reimbursement = await editableTransaction(id);
  assert.equal(reimbursement.kind, 'REIMBURSEMENT');
  assert.equal(reimbursement.categoryId, null);
  assert.deepEqual(reimbursement.reimbursement, { expenseId: expense, personId: null });
  await assert.rejects(
    saveTransactionEdit(reimbursement, { ...edit, reimbursement: null }),
    /income category/i,
  );
  assert.deepEqual(await editableTransaction(id), reimbursement);

  await saveTransactionEdit(reimbursement, { ...edit, reimbursement: null, categoryId: salary });
  const unlinked = await editableTransaction(id);
  assert.equal(unlinked.kind, 'INCOME');
  assert.equal(unlinked.categoryId, salary);
  assert.equal(unlinked.reimbursement, null);
});

test('keeps reimbursed people in a split, allows a smaller share and rejects a stale split', async () => {
  const sam = await createPerson('Sam');
  const id = await addExpense({
    amountMinor: 1000,
    shares: [{ personId: sam.id, amountMinor: 400 }],
  });
  const payment = await addExpense({
    type: 'INCOME',
    amountMinor: 300,
    accountId: bank,
    categoryId: null,
    date: dateFromEpochDay(day + 1),
    reimbursement: { expenseId: id, personId: sam.id },
  });
  const expense = await editableTransaction(id);
  const edit = { ...plainEdit, lineItems: [], amountMinor: 1000 };

  await assert.rejects(
    saveTransactionEdit(expense, { ...edit, shares: [] }),
    /linked reimbursements/,
  );
  await saveTransactionEdit(expense, { ...edit, shares: [{ personId: sam.id, amountMinor: 200 }] });
  const edited = await editableTransaction(id);
  assert.deepEqual(
    edited.shares.map(({ personId, amountMinor }) => [personId, amountMinor]),
    [[sam.id, 200]],
  );
  assert.deepEqual(
    edited.payments.map(({ transactionId, amountMinor }) => [transactionId, amountMinor]),
    [[payment, 300]],
  );
  await assert.rejects(
    saveTransactionEdit(expense, { note: 'Stale note', excludeFromReport: false, tagText: '' }),
    /changed/,
  );
  await assert.rejects(
    saveTransactionEdit(edited, { ...edit, date: day + 2 }),
    /earliest linked reimbursement/,
  );
  assert.deepEqual(await editableTransaction(id), edited);
});

test('changing a lending action warns about credit for both the old and new people', async () => {
  const sam = await createPerson('Sam');
  const sara = await createPerson('Sara');
  const id = await lend(sam.id);
  await addLending({
    personId: sam.id,
    kind: 'RECEIVE_REPAYMENT',
    amountMinor: 200,
    accountId: bank,
    date: day + 1,
  });
  const original = await editableTransaction(id);
  const edit: TransactionEditInput = {
    note: 'Moved',
    excludeFromReport: false,
    tagText: 'Loan',
    lineItems: [],
    amountMinor: 300,
    personId: sara.id,
    action: 'REPAY',
    accountId: bank,
    date: day + 1,
  };

  const result = await saveTransactionEdit(original, edit);
  assert.ok(result);
  assert.deepEqual(
    result.warnings
      .map(({ personId, direction, overpaidMinor }) => [personId, direction, overpaidMinor])
      .sort(),
    [
      [sam.id, 'LENT', 200],
      [sara.id, 'BORROWED', 300],
    ],
  );
  assert.deepEqual(await editableTransaction(id), original);

  await saveTransactionEdit(original, { ...edit, confirmOverpayment: true });
  const updated = await editableTransaction(id);
  assert.equal(updated.kind, 'LENDING');
  assert.equal(updated.lendingKind, 'REPAY');
  assert.equal(updated.personId, sara.id);
  assert.equal(updated.accountId, bank);
  assert.equal(updated.date, day + 1);
  assert.deepEqual(
    updated.tags.map((tag) => tag.name),
    ['Loan'],
  );
});

test('a Dividend can move only to a Dividend destination', async () => {
  const [fund, visa] = await addAccounts(investment('Fund'), creditCard('Visa', null));
  const id = await addExpense({
    type: 'INCOME',
    amountMinor: 700,
    categoryId: null,
    investmentAccountId: fund,
  });

  await assert.rejects(
    saveTransactionEdit(await editableTransaction(id), { ...plainEdit, accountId: visa }),
    /liquid destination/,
  );
  assert.equal((await editableTransaction(id)).accountId, cash);
  await saveTransactionEdit(await editableTransaction(id), { ...plainEdit, accountId: bank });
  const moved = await editableTransaction(id);
  assert.equal(moved.accountId, bank);
  assert.equal(moved.dividendInvestmentName, 'Fund');
});

test('editing changes the amount of an Expense and rejects a stale edit', async () => {
  const id = await addExpense({ amountMinor: 1000, note: 'typo' });
  const original = await editableTransaction(id);
  const edit = { note: 'typo', excludeFromReport: false, tagText: '', lineItems: [] };
  await assert.rejects(
    saveTransactionEdit(original, { ...edit, amountMinor: 0 }),
    /positive amount/,
  );
  assert.deepEqual(await editableTransaction(id), original);

  await saveTransactionEdit(original, { ...edit, note: 'fixed', amountMinor: 1250 });
  const edited = await editableTransaction(id);
  assert.equal(edited.amountMinor, 1250);
  assert.equal(edited.note, 'fixed');
  assert.deepEqual(await balancesByName(), { Cash: -1250, Bank: 0 });
  await assert.rejects(
    saveTransactionEdit(original, { ...edit, note: 'stale', amountMinor: 900 }),
    /changed or removed/,
  );
  assert.deepEqual(await editableTransaction(id), edited);
});

test('editing changes the amount of a lending Transaction and rejects a changed lending link', async () => {
  const person = await createPerson('Kim');
  const id = await lend(person.id, 500);
  const edit = { ...plainEdit, lineItems: [] };

  await saveTransactionEdit(await editableTransaction(id), { ...edit, amountMinor: 600 });
  const updated = await editableTransaction(id);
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
  assert.deepEqual(await editableTransaction(id), updated);
});
