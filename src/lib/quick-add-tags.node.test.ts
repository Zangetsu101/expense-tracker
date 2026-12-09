import assert from 'node:assert/strict';
import { afterEach, beforeEach, mock, test } from 'node:test';
import { registerSqliteStandIn } from '../test/node-sqlite-stand-in.ts';

registerSqliteStandIn();
const { failQueries } = await import('../test/expo-sqlite-stand-in.ts');
const { freshDatabase } = await import('../test/fresh-database.ts');
const {
  addAccounts,
  addCategory,
  addedId,
  balancesByName,
  investment,
  liquid,
  replaceAccounts,
  storedTagNames,
} = await import('../test/app-data.ts');
const { archiveAccount } = await import('./accounts.ts');
const { subscribeDataChanges } = await import('./data-changes.ts');
const { epochDay } = await import('./database.ts');
const { addQuickTransaction, parseQuickAddTags, MAX_QUICK_ADD_TAGS } =
  await import('./quick-add-tags.ts');
const { loadEditableTransaction } = await import('./transaction-edit.ts');

/** The time of each test. */
const now = new Date(2026, 10, 25, 12);
let cash;
let input;

beforeEach(async () => {
  mock.timers.enable({ apis: ['Date'], now });
  await freshDatabase();
  [cash] = await replaceAccounts(liquid('Cash', '0', 'BDT'));
  const food = await addCategory('Food', 'EXPENSE');
  input = {
    type: 'EXPENSE',
    amountMinor: 1234,
    accountId: cash,
    categoryId: food,
    date: new Date(2026, 10, 25, 9),
    note: null,
  };
});
afterEach(() => mock.timers.reset());

test('normalizes input and limits unique tags', () => {
  assert.deepEqual(parseQuickAddTags(' Food, food , Travel '), ['Food', 'Travel']);
  assert.throws(() => parseQuickAddTags('a, ,b'), /empty tags/);
  assert.throws(() => parseQuickAddTags('a,'), /empty tags/);
  const tags = (count) => Array.from({ length: count }, (_, i) => `tag${i}`).join(',');
  assert.equal(parseQuickAddTags(tags(MAX_QUICK_ADD_TAGS)).length, MAX_QUICK_ADD_TAGS);
  assert.throws(() => parseQuickAddTags(tags(MAX_QUICK_ADD_TAGS + 1)), /at most/);
});

test('saves a Transaction and reuses existing tags regardless of case', async () => {
  const first = await addedId(() => addQuickTransaction(input, 'Food'));
  const second = await addedId(() => addQuickTransaction(input, ' food, FOOD , New '));

  assert.deepEqual(
    (await loadEditableTransaction(second)).tags.map(({ name }) => name),
    ['Food', 'New'],
  );
  assert.deepEqual(
    (await loadEditableTransaction(first)).tags.map(({ name }) => name),
    ['Food'],
  );
  assert.deepEqual(storedTagNames(), ['Food', 'New']);
});

test('a save without tags saves an Income with no tags', async () => {
  const id = await addedId(() => addQuickTransaction({ ...input, type: 'INCOME' }, '  '));

  const saved = await loadEditableTransaction(id);
  assert.equal(saved.type, 'INCOME');
  assert.deepEqual(saved.tags, []);
  assert.deepEqual(await balancesByName(), { Cash: 1234 });
});

test('a new Transaction tells listeners its id, date and Account', async (t) => {
  const saved = [];
  t.after(subscribeDataChanges((change) => saved.push(change)));
  await addQuickTransaction(input, '');

  assert.equal(saved.length, 1);
  assert.deepEqual(saved, [{ id: saved[0].id, date: epochDay(input.date), accountIds: [cash] }]);
  assert.equal((await loadEditableTransaction(saved[0].id)).amountMinor, 1234);
});

test('invalid input or a tag write failure leaves no orphan Transaction or tag', async () => {
  await assert.rejects(
    () => addQuickTransaction({ ...input, amountMinor: 0 }, 'ok'),
    /positive amount/,
  );
  await assert.rejects(() => addQuickTransaction(input, 'bad,'), /empty tags/);
  failQueries(new Error('link failed'), { table: 'transaction_tags', writes: true });
  await assert.rejects(() => addQuickTransaction(input, 'Brand New'), /link failed/);

  assert.deepEqual(await balancesByName(), { Cash: 0 });
  assert.deepEqual(storedTagNames(), []);
});

test('persists the chosen local calendar day and rejects future days', async () => {
  const late = await addedId(() =>
    addQuickTransaction({ ...input, date: new Date(2020, 0, 1, 23, 45) }, ''),
  );
  const today = await addedId(() =>
    addQuickTransaction({ ...input, date: new Date(2026, 10, 25, 23, 59) }, ''),
  );

  assert.equal((await loadEditableTransaction(late)).date, epochDay(new Date(2020, 0, 1)));
  assert.equal((await loadEditableTransaction(today)).date, epochDay(now));
  await assert.rejects(
    () => addQuickTransaction({ ...input, date: new Date(2026, 10, 26, 0, 1) }, ''),
    /past date/,
  );
});

test('saves report exclusion and signed Line Items with an Expense', async () => {
  const id = await addedId(() =>
    addQuickTransaction(
      {
        ...input,
        excludeFromReport: true,
        lineItems: [{ name: 'Discount', amountMinor: -100, quantity: null }],
      },
      '',
    ),
  );

  const receipt = await loadEditableTransaction(id);
  assert.equal(receipt.excludeFromReport, 1);
  assert.deepEqual(
    receipt.lineItems.map(({ name, amountMinor, quantity }) => ({ name, amountMinor, quantity })),
    [{ name: 'Discount', amountMinor: -100, quantity: null }],
  );
});

test('an Expense on an Investment names the Accounts that it can use', async () => {
  const [fund] = await addAccounts({ ...investment('Fund'), currencyCode: 'BDT' });

  await assert.rejects(
    addQuickTransaction({ ...input, accountId: fund }, ''),
    /Choose a Liquid Account or Credit Card\./,
  );
  assert.deepEqual(await balancesByName(), { Cash: 0, Fund: 0 });
});

test('a save fails with a clear error when its Account was archived after the form opened', async () => {
  const [wallet] = await addAccounts(liquid('Wallet', '0', 'BDT'));
  await archiveAccount(wallet);

  await assert.rejects(
    addQuickTransaction({ ...input, accountId: wallet }, ''),
    /Wallet is archived\. Restore it or choose another Account\./,
  );
  assert.deepEqual(await balancesByName(), { Cash: 0, Wallet: 0 });
});
