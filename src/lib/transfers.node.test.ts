import assert from 'node:assert/strict';
import { beforeEach, test } from 'node:test';
import { registerSqliteStandIn } from '../test/node-sqlite-stand-in.ts';

registerSqliteStandIn();
const { failQueries, sqlite } = await import('../test/expo-sqlite-stand-in.ts');
const { freshDatabase } = await import('../test/fresh-database.ts');
const { addedId, liquid, replaceAccounts } = await import('../test/app-data.ts');
const { subscribeDataChanges } = await import('./data-changes.ts');
const { dateFromEpochDay, epochDay } = await import('./database.ts');
const { addQuickTransaction } = await import('./quick-add-tags.ts');
const { accountBalances } = await import('./reports.ts');
const { addTransfer, loadTransfer, saveTransferEdit } = await import('./transfers.ts');

const day = 20000;
let cash;
let bank;
let dollars;
let wallet;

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
const addCashToBank = (input = {}) =>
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

const balances = async () =>
  Object.fromEntries((await accountBalances()).map((a) => [a.name, a.balanceMinor]));
const noBalances = { Cash: 0, Bank: 0, Dollars: 0, Wallet: 0 };
const hasTag = (name) =>
  sqlite.prepare('SELECT count(*) AS n FROM tags WHERE name = ?').get(name).n > 0;

test('saves one same-currency transfer with a local date and no category', async () => {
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
      date: epochDay(new Date()),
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
  assert.deepEqual(await balances(), { ...noBalances, Cash: -1234, Bank: 1234 });
  // No read returns the category of a Transfer.
  assert.equal(
    sqlite.prepare('SELECT categoryId FROM transactions WHERE id = ?').get(id).categoryId,
    null,
  );
});

test('a new Transfer tells listeners its id, date and both Accounts', async (t) => {
  const saved = [];
  t.after(subscribeDataChanges((change) => saved.push(change)));
  await addTransfer({
    amountMinor: 100,
    fromAccountId: cash,
    toAccountId: bank,
    date: new Date(2026, 0, 2),
    note: null,
  });

  assert.deepEqual(saved, [
    { id: saved[0].id, date: Date.UTC(2026, 0, 2) / 86400000, accountIds: [cash, bank] },
  ]);
  assert.equal((await loadTransfer(saved[0].id)).amountMinor, 100);
});

test('invalid accounts, currency and amount leave the database unchanged', async () => {
  for (const input of [
    { amountMinor: 0, fromAccountId: cash, toAccountId: bank },
    { amountMinor: 1.5, fromAccountId: cash, toAccountId: bank },
    { amountMinor: Number.MAX_SAFE_INTEGER + 1, fromAccountId: cash, toAccountId: bank },
    { amountMinor: 1, fromAccountId: cash, toAccountId: cash },
    { amountMinor: 1, fromAccountId: cash, toAccountId: dollars },
    { amountMinor: 1, fromAccountId: cash, toAccountId: 999 },
  ]) {
    await assert.rejects(() => addTransfer({ ...input, note: null }));
    assert.deepEqual(await balances(), noBalances);
  }
});

test('loads a Transfer with both Account names and tags', async () => {
  const id = await addCashToBank({ tagText: 'Trip' });
  const expense = await addedId(() =>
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

  const transfer = await loadTransfer(id);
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
  await saveTransferEdit(await loadTransfer(id), {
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
  assert.deepEqual(await balances(), { ...noBalances, Cash: 750, Wallet: -750 });

  await saveTransferEdit(await loadTransfer(id), {
    amountMinor: 750,
    fromAccountId: wallet,
    toAccountId: cash,
    date: 19990,
    note: '  ',
  });
  assert.equal((await loadTransfer(id)).note, null);
});

test('rejects invalid transfer edits and stale originals without changes', async () => {
  const id = await addCashToBank();
  const original = await loadTransfer(id);
  const valid = { amountMinor: 600, fromAccountId: cash, toAccountId: bank, date: day, note: null };
  for (const input of [
    { ...valid, amountMinor: 0 },
    { ...valid, amountMinor: 1.5 },
    { ...valid, toAccountId: cash },
    { ...valid, toAccountId: dollars },
    { ...valid, toAccountId: 999 },
    { ...valid, date: 1.5 },
    { ...valid, date: -1 },
  ]) {
    await assert.rejects(() => saveTransferEdit(original, input));
    assert.deepEqual(await loadTransfer(id), original);
  }

  await saveTransferEdit(original, { ...valid, amountMinor: 501, note: 'move' });
  const current = await loadTransfer(id);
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
  const saved = await loadTransfer(id);
  assert.equal(saved.date, 18262);
  assert.deepEqual(
    saved.tags.map((tag) => tag.name),
    ['Travel'],
  );
  const before = await balances();
  const future = new Date();
  future.setDate(future.getDate() + 1);
  for (const extra of [{ tagText: 'bad,' }, { date: future }, { date: new Date('invalid') }]) {
    await assert.rejects(() =>
      addTransfer({
        amountMinor: 325,
        fromAccountId: cash,
        toAccountId: bank,
        note: null,
        ...extra,
      }),
    );
    assert.deepEqual(await balances(), before);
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
  assert.deepEqual(await balances(), before);
  // No read lists the tags that no Transaction uses.
  assert.equal(hasTag('Rollback'), false);
});

test('a Transfer stores the paid and received amounts independently, and stale received amounts cannot overwrite edits', async () => {
  const id = await addCashToBank({
    amountMinor: 1220000,
    receivedAmountMinor: 10000,
    toAccountId: dollars,
    note: 'FX',
  });
  const original = await loadTransfer(id);
  assert.equal(original.receivedAmountMinor, 10000);
  assert.equal(original.destinationCurrencyCode, 'USD');
  assert.deepEqual(await balances(), { ...noBalances, Cash: -1220000, Dollars: 10000 });
  const edit = {
    amountMinor: 1240000,
    fromAccountId: cash,
    toAccountId: dollars,
    date: original.date,
    note: 'FX',
  };

  await saveTransferEdit(original, { ...edit, receivedAmountMinor: 10500 });
  const edited = await loadTransfer(id);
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
  assert.equal((await loadTransfer(id)).receivedAmountMinor, null);
  assert.deepEqual(await balances(), { ...noBalances, Cash: -100, Bank: 100 });
  for (const receivedAmountMinor of [undefined, 0, -1, 1.5, Number.MAX_SAFE_INTEGER + 1])
    await assert.rejects(() =>
      addTransfer({
        amountMinor: 100,
        receivedAmountMinor,
        fromAccountId: cash,
        toAccountId: dollars,
        note: null,
      }),
    );
  assert.deepEqual(await balances(), { ...noBalances, Cash: -100, Bank: 100 });
});

test('loads Transfer tags, saves changes to them and rejects a stale tag edit', async () => {
  const id = await addCashToBank({ tagText: 'Shared' });
  const original = await loadTransfer(id);
  assert.deepEqual(
    original.tags.map((tag) => tag.name),
    ['Shared'],
  );

  await saveTransferEdit(original, { ...original, tagText: 'Trip' });
  const edited = await loadTransfer(id);
  assert.deepEqual(
    edited.tags.map((tag) => tag.name),
    ['Trip'],
  );
  await assert.rejects(saveTransferEdit(original, { ...original, tagText: '' }), /changed/);
  assert.deepEqual(await loadTransfer(id), edited);
});
