import assert from 'node:assert/strict';
import { afterEach, beforeEach, mock, test } from 'node:test';
import { registerSqliteStandIn } from '../test/node-sqlite-stand-in.ts';
import { required } from '../test/required.ts';
import type { SavedTransaction } from './data-changes.ts';
import type { QuickAddInput } from './quick-add-tags.ts';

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
const { addQuickTransaction, parseQuickAddTags } = await import('./quick-add-tags.ts');
const { loadEditableTransaction } = await import('./transaction-edit.ts');

/** The time of each test. */
const now = new Date(2026, 10, 25, 12);
let cash: number;
let input: QuickAddInput;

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
  const tags = (count: number) => Array.from({ length: count }, (_, i) => `tag${i}`).join(',');
  assert.equal(parseQuickAddTags(tags(20)).length, 20);
  assert.throws(() => parseQuickAddTags(tags(21)), /at most 20/);
});

test('saves a Transaction and reuses existing tags regardless of case', async () => {
  const first = await addedId(() => addQuickTransaction(input, 'Food'));
  const second = await addedId(() => addQuickTransaction(input, ' food, FOOD , New '));

  assert.deepEqual(
    required(await loadEditableTransaction(second)).tags.map(({ name }) => name),
    ['Food', 'New'],
  );
  assert.deepEqual(
    required(await loadEditableTransaction(first)).tags.map(({ name }) => name),
    ['Food'],
  );
  assert.deepEqual(storedTagNames(), ['Food', 'New']);
});

test('a save without tags saves an Income with no tags', async () => {
  const id = await addedId(() => addQuickTransaction({ ...input, type: 'INCOME' }, '  '));

  const saved = required(await loadEditableTransaction(id));
  assert.equal(saved.type, 'INCOME');
  assert.deepEqual(saved.tags, []);
  assert.deepEqual(await balancesByName(), { Cash: 1234 });
});

test('a new Transaction tells listeners its id, date and Account', async (t) => {
  const saved: SavedTransaction[] = [];
  t.after(subscribeDataChanges((change) => saved.push(required(change, 'saved Transaction'))));
  await addQuickTransaction(input, '');
  await addQuickTransaction({ ...input, amountMinor: 99, date: new Date(2026, 10, 24, 9) }, '');

  // 24 and 25 November 2026 are the epoch days 20781 and 20782.
  assert.deepEqual(
    saved.map(({ date, accountIds }) => ({ date, accountIds })),
    [
      { date: 20782, accountIds: [cash] },
      { date: 20781, accountIds: [cash] },
    ],
  );
  const [first, second] = saved;
  assert.equal(required(await loadEditableTransaction(first.id)).amountMinor, 1234);
  assert.equal(required(await loadEditableTransaction(second.id)).amountMinor, 99);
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

  // 1 January 2020 and 25 November 2026 are the epoch days 18262 and 20782.
  assert.equal(required(await loadEditableTransaction(late)).date, 18262);
  assert.equal(required(await loadEditableTransaction(today)).date, 20782);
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

  const receipt = required(await loadEditableTransaction(id));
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
