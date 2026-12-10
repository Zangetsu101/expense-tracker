import assert from 'node:assert/strict';
import { beforeEach, test } from 'node:test';
import { registerSqliteStandIn } from '../test/node-sqlite-stand-in.ts';
import { required } from '../test/required.ts';
import type { SavedTransaction } from './data-changes.ts';
import type { TransferInput } from './transfers.ts';

registerSqliteStandIn();
const { failQueries, sqlite } = await import('../test/expo-sqlite-stand-in.ts');
const { freshDatabase } = await import('../test/fresh-database.ts');
const { addedId, balancesByName, liquid, replaceAccounts, storedTagNames } =
  await import('../test/app-data.ts');
const { subscribeDataChanges } = await import('./data-changes.ts');
const { dateFromEpochDay } = await import('./database.ts');
const { addQuickTransaction } = await import('./quick-add-tags.ts');
const { addTransfer, loadTransfer, saveTransferEdit } = await import('./transfers.ts');

const day = 20000;
let cash: number;
let bank: number;
let dollars: number;
let wallet: number;

beforeEach(async () => {
  await freshDatabase();
  [cash, bank, dollars, wallet] = await replaceAccounts(
    liquid('Cash', '0', 'BDT'),
    liquid('Bank', '0', 'BDT'),
    liquid('Dollars', '0', 'USD'),
    liquid('Wallet', '0', 'BDT'),
  );
});

/** Adds a 5.00 Transfer from Cash to Bank, and returns its id. */
const addCashToBank = (input: Partial<Parameters<typeof addTransfer>[0]> = {}) =>
  addedId(() =>
    addTransfer({
      amountMinor: 500,
      fromAccountId: cash,
      toAccountId: bank,
      date: dateFromEpochDay(day),
      note: 'move',
      ...input,
    }),
  );

/** Adds a 0.01 Expense from Cash, and returns its id. */
const addExpense = () =>
  addedId(() =>
    addQuickTransaction(
      {
        type: 'EXPENSE',
        amountMinor: 1,
        accountId: cash,
        categoryId: null,
        date: dateFromEpochDay(day),
        note: null,
      },
      '',
    ),
  );
const noBalances = { Cash: 0, Bank: 0, Dollars: 0, Wallet: 0 };

test('saves one same-currency transfer with a local date and no category', async (t) => {
  // A local time late on 2 January 2026, which is epoch day 20455.
  t.mock.timers.enable({ apis: ['Date'], now: new Date(2026, 0, 2, 23, 30) });
  const id = await addedId(() =>
    addTransfer({ amountMinor: 1234, fromAccountId: cash, toAccountId: bank, note: '  rent  ' }),
  );
  assert.deepEqual(
    { ...(await loadTransfer(id)) },
    {
      id,
      type: 'TRANSFER',
      amountMinor: 1234,
      receivedAmountMinor: null,
      date: 20455,
      fromAccountId: cash,
      fromAccountName: 'Cash',
      toAccountId: bank,
      toAccountName: 'Bank',
      currencyCode: 'BDT',
      destinationCurrencyCode: 'BDT',
      tags: [],
      note: 'rent',
    },
  );
  assert.deepEqual(await balancesByName(), { ...noBalances, Cash: -1234, Bank: 1234 });
  // No read returns the category of a Transfer.
  assert.equal(
    required(sqlite.prepare('SELECT categoryId FROM transactions WHERE id = ?').get(id)).categoryId,
    null,
  );
});

test('a new Transfer tells listeners its id, date and both Accounts', async (t) => {
  const saved: (SavedTransaction | undefined)[] = [];
  t.after(subscribeDataChanges((change) => saved.push(change)));
  await addTransfer({
    amountMinor: 100,
    fromAccountId: cash,
    toAccountId: bank,
    date: new Date(2026, 0, 2),
    note: null,
  });

  assert.deepEqual(saved, [
    // 2 January 2026 is epoch day 20455.
    { id: required(saved[0]).id, date: 20455, accountIds: [cash, bank] },
  ]);
  assert.equal(required(await loadTransfer(required(saved[0]).id)).amountMinor, 100);
});

test('invalid accounts, currency and amount leave the database unchanged', async () => {
  for (const [input, error] of [
    [{ amountMinor: 0, fromAccountId: cash, toAccountId: bank }, /positive amount/],
    [{ amountMinor: 1.5, fromAccountId: cash, toAccountId: bank }, /positive amount/],
    [
      { amountMinor: Number.MAX_SAFE_INTEGER + 1, fromAccountId: cash, toAccountId: bank },
      /positive amount/,
    ],
    [{ amountMinor: 1, fromAccountId: cash, toAccountId: cash }, /two different accounts/],
    [{ amountMinor: 1, fromAccountId: cash, toAccountId: dollars }, /positive amount received/],
    [{ amountMinor: 1, fromAccountId: cash, toAccountId: 999 }, /Account not found/],
  ] satisfies [Omit<TransferInput, 'note'>, RegExp][]) {
    await assert.rejects(() => addTransfer({ ...input, note: null }), error);
    assert.deepEqual(await balancesByName(), noBalances);
  }
});

test('loads a Transfer with both Account names and tags', async () => {
  const id = await addCashToBank({ tagText: 'Trip' });
  const expense = await addExpense();

  const transfer = required(await loadTransfer(id));
  assert.deepEqual(
    { ...transfer, tags: transfer.tags.map((tag) => tag.name) },
    {
      id,
      type: 'TRANSFER',
      amountMinor: 500,
      date: day,
      fromAccountId: cash,
      fromAccountName: 'Cash',
      toAccountId: bank,
      toAccountName: 'Bank',
      currencyCode: 'BDT',
      destinationCurrencyCode: 'BDT',
      receivedAmountMinor: null,
      tags: ['Trip'],
      note: 'move',
    },
  );
  assert.equal(await loadTransfer(expense), null);
  assert.equal(await loadTransfer(99999), null);
});

test('saves edited amount, accounts, date and note', async () => {
  const id = await addCashToBank();
  await saveTransferEdit(required(await loadTransfer(id)), {
    amountMinor: 750,
    fromAccountId: wallet,
    toAccountId: cash,
    date: 19990,
    note: '  rent  ',
  });
  assert.deepEqual(await loadTransfer(id), {
    id,
    type: 'TRANSFER',
    amountMinor: 750,
    receivedAmountMinor: null,
    date: 19990,
    fromAccountId: wallet,
    fromAccountName: 'Wallet',
    toAccountId: cash,
    toAccountName: 'Cash',
    currencyCode: 'BDT',
    destinationCurrencyCode: 'BDT',
    tags: [],
    note: 'rent',
  });
  assert.deepEqual(await balancesByName(), { ...noBalances, Cash: 750, Wallet: -750 });

  await saveTransferEdit(required(await loadTransfer(id)), {
    amountMinor: 750,
    fromAccountId: wallet,
    toAccountId: cash,
    date: 19990,
    note: '  ',
  });
  assert.equal(required(await loadTransfer(id)).note, null);
});

test('rejects invalid transfer edits and stale originals without changes', async () => {
  const id = await addCashToBank();
  const original = required(await loadTransfer(id));
  const valid = { amountMinor: 600, fromAccountId: cash, toAccountId: bank, date: day, note: null };
  for (const [input, error] of [
    [{ ...valid, amountMinor: 0 }, /positive amount/],
    [{ ...valid, amountMinor: 1.5 }, /positive amount/],
    [{ ...valid, toAccountId: cash }, /two different accounts/],
    [{ ...valid, toAccountId: dollars }, /positive amount received/],
    [{ ...valid, toAccountId: 999 }, /Account not found/],
    [{ ...valid, date: 1.5 }, /today or a past date/],
    [{ ...valid, date: -1 }, /today or a past date/],
  ] satisfies [TransferInput & { date: number }, RegExp][]) {
    await assert.rejects(() => saveTransferEdit(original, input), error);
    assert.deepEqual(await loadTransfer(id), original);
  }

  await saveTransferEdit(original, { ...valid, amountMinor: 501, note: 'move' });
  const current = required(await loadTransfer(id));
  await assert.rejects(() => saveTransferEdit(original, valid), /changed or removed/);
  assert.deepEqual(await loadTransfer(id), current);
});

test('quick transfer keeps the chosen day and tags, and rejects invalid drafts atomically', async () => {
  const id = await addCashToBank({
    amountMinor: 325,
    date: new Date(2020, 0, 1, 23, 30),
    note: null,
    tagText: ' Travel, travel ',
  });
  const saved = required(await loadTransfer(id));
  assert.equal(saved.date, 18262);
  assert.deepEqual(
    saved.tags.map((tag) => tag.name),
    ['Travel'],
  );
  const before = await balancesByName();
  const future = new Date();
  future.setDate(future.getDate() + 1);
  for (const [extra, error] of [
    [{ tagText: 'bad,' }, /empty tags/],
    [{ date: future }, /today or a past date/],
    [{ date: new Date('invalid') }, /today or a past date/],
  ]) {
    await assert.rejects(
      () =>
        addTransfer({
          amountMinor: 325,
          fromAccountId: cash,
          toAccountId: bank,
          note: null,
          ...extra,
        }),
      error,
    );
    assert.deepEqual(await balancesByName(), before);
  }

  failQueries(new Error('tag failure'), { table: 'transaction_tags', writes: true });
  await assert.rejects(
    () =>
      addTransfer({
        amountMinor: 325,
        fromAccountId: cash,
        toAccountId: bank,
        note: null,
        tagText: 'Rollback',
      }),
    /tag failure/,
  );
  assert.deepEqual(await balancesByName(), before);
  assert.equal(storedTagNames().includes('Rollback'), false);
});

test('a Transfer stores the paid and received amounts independently, and stale received amounts cannot overwrite edits', async () => {
  const id = await addCashToBank({
    amountMinor: 1220000,
    receivedAmountMinor: 10000,
    toAccountId: dollars,
    note: 'FX',
  });
  const original = required(await loadTransfer(id));
  assert.equal(original.receivedAmountMinor, 10000);
  assert.equal(original.destinationCurrencyCode, 'USD');
  assert.deepEqual(await balancesByName(), { ...noBalances, Cash: -1220000, Dollars: 10000 });
  const edit = {
    amountMinor: 1240000,
    fromAccountId: cash,
    toAccountId: dollars,
    date: original.date,
    note: 'FX',
  };

  await saveTransferEdit(original, { ...edit, receivedAmountMinor: 10500 });
  const edited = required(await loadTransfer(id));
  assert.equal(edited.amountMinor, 1240000);
  assert.equal(edited.receivedAmountMinor, 10500);
  await assert.rejects(
    () => saveTransferEdit(original, { ...edit, receivedAmountMinor: 10600 }),
    /changed or removed/,
  );
  assert.deepEqual(await loadTransfer(id), edited);

  await saveTransferEdit(edited, {
    amountMinor: 100,
    receivedAmountMinor: 200,
    fromAccountId: cash,
    toAccountId: bank,
    date: original.date,
    note: null,
  });
  assert.equal(required(await loadTransfer(id)).receivedAmountMinor, null);
  assert.deepEqual(await balancesByName(), { ...noBalances, Cash: -100, Bank: 100 });
  for (const receivedAmountMinor of [undefined, 0, -1, 1.5, Number.MAX_SAFE_INTEGER + 1])
    await assert.rejects(
      () =>
        addTransfer({
          amountMinor: 100,
          receivedAmountMinor,
          fromAccountId: cash,
          toAccountId: dollars,
          note: null,
        }),
      /positive amount received/,
    );
  assert.deepEqual(await balancesByName(), { ...noBalances, Cash: -100, Bank: 100 });
});

test('loads Transfer tags, saves changes to them and rejects a stale tag edit', async () => {
  const id = await addCashToBank({ tagText: 'Shared' });
  const original = required(await loadTransfer(id));
  assert.deepEqual(
    original.tags.map((tag) => tag.name),
    ['Shared'],
  );

  await saveTransferEdit(original, { ...original, tagText: 'Trip' });
  const edited = required(await loadTransfer(id));
  assert.deepEqual(
    edited.tags.map((tag) => tag.name),
    ['Trip'],
  );
  await assert.rejects(saveTransferEdit(original, { ...original, tagText: '' }), /changed/);
  assert.deepEqual(await loadTransfer(id), edited);
});
