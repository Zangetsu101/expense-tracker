import assert from 'node:assert/strict';
import { beforeEach, test } from 'node:test';
import type { LendingAction } from '../../lib/ledger.ts';
import type { TestTransaction } from '../../test/ledger-rows.ts';
import { registerSqliteStandIn } from '../../test/node-sqlite-stand-in.ts';
import { required, requiredKind } from '../../test/required.ts';
import type { PeriodSetting } from './period.ts';

registerSqliteStandIn();
const { sqlite } = await import('../../test/expo-sqlite-stand-in.ts');
const { freshDatabase } = await import('../../test/fresh-database.ts');
const { database, epochDay } = await import('../../lib/database.ts');
const { addTransaction, addWriteOff } = await import('../../test/ledger-rows.ts');
const { replaceTransactionTags } = await import('../../lib/tag-store.ts');
const {
  expenseReimbursements,
  expensesForReimbursement,
  homeDeckData,
  homeListPage,
  homePace,
  homeSearch,
  homeTrend,
  reimbursementReceipt,
  savePeriodSetting,
} = await import('./read-home.ts');
const { transactionTitle } = await import('../../lib/transaction-format.ts');
const { rowView } = await import('../../lib/transaction-list.ts');

/** Each test starts with Cash in BDT, Bank in USD, the Food Category, and no Transactions. */
beforeEach(async () => {
  await freshDatabase();
  sqlite.exec(`DELETE FROM accounts; DELETE FROM categories;
    INSERT INTO accounts (id, name, currencyCode) VALUES (1, 'Cash', 'BDT'), (2, 'Bank', 'USD');
    INSERT INTO categories (id, name, type) VALUES (1, 'Food', 'EXPENSE');`);
});
const day = (year: number, month: number, date: number) =>
  epochDay(new Date(year, month - 1, date));
const january = {
  start: day(2025, 1, 1),
  end: day(2025, 1, 21),
  previousStart: day(2024, 12, 1),
  previousSameEnd: day(2024, 12, 21),
};
const add = (
  id: number,
  type: TestTransaction['type'],
  amount: number,
  date: number,
  account: number,
  excluded = 0,
  destination: number | null = null,
  extra: Partial<TestTransaction> = {},
) =>
  addTransaction(sqlite, {
    id,
    type,
    amountMinor: amount,
    date,
    accountId: account,
    categoryId: type === 'EXPENSE' && !extra.lending ? 1 : null,
    excludeFromReport: excluded,
    transferAccountId: destination,
    ...extra,
  });

/** Reads the Credit Card with this id from the deck. */
const deckCard = async (id: number, today: number) =>
  requiredKind(
    (await homeDeckData(today)).accounts.find((a) => a.id === id),
    'CREDIT_CARD',
  );

const month: PeriodSetting = { range: 'month', monthStart: 1 };
type ListPage = Awaited<ReturnType<typeof homeListPage>>;
const ids = (page: ListPage) =>
  page.periods.map(({ period, rows }) => [period.label, rows.map((r) => r.id)]);
/** Adds six Transactions in January 2025, one in November 2024, and none in December. */
function seedList() {
  add(1, 'EXPENSE', 12000, day(2025, 1, 3), 1);
  add(2, 'INCOME', 500, day(2025, 1, 4), 2);
  add(3, 'TRANSFER', 100, day(2025, 1, 5), 1, 0, 2);
  add(4, 'EXPENSE', 200, day(2025, 1, 5), 2, 1);
  add(5, 'EXPENSE', 900, day(2024, 11, 30), 2);
  add(6, 'EXPENSE', 900, day(2025, 1, 21), 1);
}
/** Adds a lending Transaction for Sam. */
function lend(id: number, kind: LendingAction, type: TestTransaction['type']) {
  sqlite.exec("INSERT OR IGNORE INTO people (id, name) VALUES (1, 'Sam')");
  add(id, type, 10000, day(2025, 1, 10), 1, 0, null, { lending: { personId: 1, kind } });
}

test('the list reads the range of the cards and says where older Transactions start', async () => {
  seedList();
  const today = day(2025, 1, 20);
  const page = await homeListPage(null, month, today, 0);
  assert.deepEqual(ids(page), [['January', [4, 3, 2, 1]]], 'a future Transaction does not show');
  assert.equal(page.firstDay, day(2024, 11, 30));
  assert.equal(page.next, 1);
  const transfer = required(page.periods[0].rows.find((row) => row.id === 3));
  assert.deepEqual(
    [transfer.accountName, transfer.transferAccountName, transfer.currencyCode],
    ['Cash', 'Bank', 'BDT'],
  );
  assert.equal(required(page.periods[0].rows.find((row) => row.id === 4)).excludeFromReport, 1);
  const older = await homeListPage(null, month, today, 1);
  assert.deepEqual(ids(older), [['December 2024', []]], 'an empty older period still shows');
  assert.equal(older.next, 2);
  const oldest = await homeListPage(null, month, today, 2);
  assert.deepEqual(ids(oldest), [['November 2024', [5]]]);
  assert.equal(oldest.next, null, 'no Transactions are older');
});

test('an empty range of the cards also reads the period before it', async () => {
  seedList();
  const page = await homeListPage(null, month, day(2025, 2, 1), 0);
  assert.deepEqual(ids(page), [
    ['February', []],
    ['January', [6, 4, 3, 2, 1]],
  ]);
  assert.equal(page.next, 2);
  const none = await homeListPage(999, month, day(2025, 2, 1), 0);
  assert.deepEqual(none, {
    periods: [{ period: none.periods[0].period, rows: [] }],
    firstDay: null,
    next: null,
  });
});

test('firstDay skips write-offs, valuations, and investment-only activity, but keeps transfers touching a Home account', async () => {
  const cash = 1;
  const bank = 2;
  const stocks = 3;
  const bonds = 4;
  sqlite.exec(`INSERT INTO accounts (id, name, currencyCode) VALUES
    (${stocks}, 'Stocks', 'USD'),
    (${bonds}, 'Bonds', 'USD');
    INSERT INTO investments (accountId) VALUES (${stocks}), (${bonds});
    INSERT INTO people (id, name) VALUES (1, 'Sam');
    INSERT INTO transactions (id, kind, date) VALUES (11, 'VALUATION', ${day(2024, 2, 1)});
    INSERT INTO legs (transactionId, accountId, currencyCode, amountMinor)
      VALUES (11, ${stocks}, 'USD', 500);`);
  addWriteOff(sqlite, {
    id: 10,
    personId: 1,
    direction: 'LENT',
    currencyCode: 'BDT',
    amountMinor: 500,
    date: day(2024, 1, 1),
  });
  add(12, 'TRANSFER', 1000, day(2024, 3, 1), stocks, 0, bonds);
  const emptyHome = await homeListPage(null, month, day(2025, 1, 20), 0);
  assert.equal(emptyHome.firstDay, null);
  assert.equal(emptyHome.next, null);
  assert.equal((await homeListPage(stocks, month, day(2025, 1, 20), 0)).firstDay, day(2024, 3, 1));

  add(13, 'TRANSFER', 1000, day(2024, 6, 15), stocks, 0, bank);
  add(14, 'EXPENSE', 500, day(2025, 1, 10), cash);
  assert.equal((await homeListPage(null, month, day(2025, 1, 20), 0)).firstDay, day(2024, 6, 15));
  assert.equal((await homeListPage(bank, month, day(2025, 1, 20), 0)).firstDay, day(2024, 6, 15));
  assert.equal((await homeListPage(cash, month, day(2025, 1, 20), 0)).firstDay, day(2025, 1, 10));
});

test('Account scope includes either side of a Transfer', async () => {
  seedList();
  const today = day(2025, 1, 20);
  const bank = await homeListPage(2, month, today, 0);
  assert.deepEqual(ids(bank), [['January', [4, 3, 2]]]);
  const cash = await homeListPage(1, month, today, 0);
  assert.deepEqual(ids(cash), [['January', [3, 1]]]);
  assert.equal(cash.next, null);
});

test('All accounts leaves out Transfers between Investments and keeps archived Accounts', async () => {
  seedList();
  sqlite.exec(`INSERT INTO accounts (id, name, currencyCode, archived) VALUES
    (70, 'Stocks', 'BDT', 0), (71, 'Bonds', 'BDT', 0), (72, 'Old wallet', 'BDT', 1);
    INSERT INTO investments (accountId) VALUES (70), (71);`);
  add(10, 'TRANSFER', 100, day(2025, 1, 6), 70, 0, 71);
  add(11, 'TRANSFER', 100, day(2025, 1, 7), 70, 0, 1);
  add(12, 'EXPENSE', 100, day(2025, 1, 8), 72);
  const page = await homeListPage(null, month, day(2025, 1, 20), 0);
  assert.deepEqual(ids(page), [['January', [12, 11, 4, 3, 2, 1]]]);
});

test('a row has the emoji of its Category, or of the parent Category', async () => {
  seedList();
  sqlite.exec(`INSERT INTO categories (id, name, type, parentId, iconKey) VALUES
    (2, 'Eating out', 'EXPENSE', NULL, '🍽'), (3, 'Restaurants', 'EXPENSE', 2, NULL),
    (4, 'Cafes', 'EXPENSE', 2, '☕'), (5, 'Empty', 'EXPENSE', NULL, '')`);
  for (const [id, category] of [
    [20, 3],
    [21, 4],
    [22, 5],
  ]) {
    add(id, 'EXPENSE', 100, day(2025, 1, 6), 1);
    sqlite.prepare('UPDATE transactions SET categoryId = ? WHERE id = ?').run(category, id);
  }
  const rows = (await homeListPage(1, month, day(2025, 1, 20), 0)).periods[0].rows;
  const row = (id: number) => required(rows.find((r) => r.id === id));
  assert.deepEqual(
    [row(20).categoryEmoji, row(20).categoryName, row(20).parentCategoryName],
    ['🍽', 'Restaurants', 'Eating out'],
  );
  assert.equal(row(21).categoryEmoji, '☕');
  assert.equal(row(22).categoryEmoji, null, 'an empty emoji is no emoji');
  assert.equal(row(1).categoryEmoji, null);
});

test('the list joins all lending kinds to saved people without duplicating ordinary rows or changing reports', async () => {
  seedList();
  const read = async () => (await homeListPage(null, month, day(2025, 1, 20), 0)).periods[0].rows;
  const before = await read();
  const paceBefore = await homePace(null, january);
  const movements = [
    ['LEND', 'EXPENSE', 'Lent to Sam'],
    ['BORROW', 'INCOME', 'Borrowed from Sam'],
    ['RECEIVE_REPAYMENT', 'INCOME', 'Repayment from Sam'],
    ['REPAY', 'EXPENSE', 'Repaid to Sam'],
  ] as const;
  for (const [index, [kind, type]] of movements.entries()) lend(10 + index, kind, type);
  const after = await read();
  assert.deepEqual(await homePace(null, january), paceBefore, 'lending stays out of Pace');
  assert.equal(after.length, before.length + 4);
  assert.deepEqual(
    after.filter((row) => row.id >= 10).map(transactionTitle),
    movements.toReversed().map((movement) => movement[2]),
  );
  assert.equal(required(after.find((row) => row.id === 1)).lendingKind, null);
});

test('search on all dates matches the note, the Categories, the Accounts and the person', async () => {
  seedList();
  lend(10, 'LEND', 'EXPENSE');
  sqlite.prepare("UPDATE transactions SET note = 'Lunch 100% with Rahim' WHERE id = 1").run();
  const found = async (accountId: number | null, query: string) =>
    (await homeSearch(accountId, query)).map((row) => row.id);
  assert.deepEqual(await found(null, ' rahim '), [1]);
  assert.deepEqual(await found(null, '100%'), [1]);
  assert.deepEqual(await found(null, '%'), [1], 'a % in the search is a plain character');
  assert.deepEqual(await found(null, 'food'), [6, 4, 1, 5], 'the Category');
  assert.deepEqual(await found(2, 'cash'), [3], 'the other side of a Transfer');
  assert.deepEqual(await found(null, 'sam'), [10]);
  assert.deepEqual(await found(1, 'bank'), [3]);
  assert.deepEqual(await found(2, 'rahim'), []);
});

test('Home search also matches tag names, and the rows have their tags', async () => {
  seedList();
  await replaceTransactionTags(await database(), 3, ['japan-trip', 'food']);
  const rows = await homeSearch(null, 'japan');
  assert.deepEqual(
    rows.map((row) => [row.id, row.tags]),
    [[3, ['japan-trip', 'food']]],
  );
  assert.deepEqual(
    (await homeSearch(null, '#food')).map((row) => row.id),
    [3],
    'only the tag, not the Category Food',
  );
});

/**
 * Replaces the Accounts with Cash (opens at 1000, the favorite), Bank (opens at 0) and Wise
 * (USD, opens at 500), and no settings.
 */
function seedDeckAccounts() {
  sqlite.exec(`DELETE FROM app_settings; DELETE FROM accounts;
    INSERT INTO accounts (id, name, currencyCode, openingBalanceMinor)
    VALUES (1, 'Cash', 'BDT', 1000), (2, 'Bank', 'BDT', 0), (3, 'Wise', 'USD', 500);
    INSERT INTO app_settings (key, value) VALUES ('favoriteAccountId', '1');`);
}
/**
 * Replaces the Accounts with the deck Accounts. Cash spends 200 on 2 November 2026, Bank sends 300 to Cash on the
 * 5th, and Bank gets a future Income of 900 on the 20th.
 */
function seedDeck() {
  seedDeckAccounts();
  add(1, 'EXPENSE', 200, day(2026, 11, 2), 1);
  add(2, 'TRANSFER', 300, day(2026, 11, 5), 2, 0, 1);
  add(3, 'INCOME', 900, day(2026, 11, 20), 2);
}

test('the deck read gives balances as of today, the last day of use, and saved settings', async () => {
  seedDeck();
  const today = day(2026, 11, 9);
  const deck = await homeDeckData(today);
  assert.deepEqual(
    deck.accounts.map(({ id, balanceMinor, lastUsedDay }) => [id, balanceMinor, lastUsedDay]),
    [
      [2, -300, day(2026, 11, 5)],
      [1, 1100, day(2026, 11, 5)],
      [3, 500, null],
    ],
    'a future Transaction counts for neither the balance nor the last day of use',
  );
  assert.deepEqual(deck.period, { range: 'month', monthStart: 1 });
  assert.equal(deck.displayRate, null);
  await savePeriodSetting({ range: 'week', monthStart: 25 });
  sqlite.exec(`INSERT INTO app_settings (key, value) VALUES ('displayRate',
    '{"base":"USD","quote":"BDT","rate":120}')`);
  const saved = await homeDeckData(today);
  assert.deepEqual(saved.period, { range: 'week', monthStart: 25 });
  assert.deepEqual(saved.displayRate, { base: 'USD', quote: 'BDT', rate: 120 });
  assert.deepEqual(saved.allCurrencies, ['BDT', 'USD']);

  sqlite.exec(`INSERT INTO accounts (id, name, currencyCode, openingBalanceMinor)
    VALUES (4, 'Fund', 'EUR', 0);
    INSERT INTO investments (accountId) VALUES (4);`);
  const withFund = await homeDeckData(today);
  assert.deepEqual(
    withFund.accounts.map((account) => account.id),
    [2, 1, 3],
  );
  assert.deepEqual(
    withFund.allCurrencies,
    ['BDT', 'EUR', 'USD'],
    'the Currencies include investment accounts, which the deck leaves out',
  );
});

test('the trend read gives the end-of-day balance from the day before the period to today', async () => {
  seedDeck();
  const start = day(2026, 11, 1);
  const today = day(2026, 11, 6);
  assert.deepEqual(await homeTrend(1, start, today), [1000, 1000, 800, 800, 800, 1100, 1100]);
  assert.deepEqual(await homeTrend(2, day(2026, 11, 4), today), [0, 0, -300, -300]);
  assert.deepEqual(await homeTrend(1, day(2026, 11, 3), today), [800, 800, 800, 1100, 1100]);
});

test('Pace sums reportable Expenses for each Currency in three windows', async () => {
  seedDeckAccounts();
  add(1, 'EXPENSE', 100, day(2026, 11, 3), 1);
  add(2, 'EXPENSE', 40, day(2026, 10, 2), 1);
  add(3, 'EXPENSE', 60, day(2026, 10, 20), 2);
  add(4, 'EXPENSE', 7, day(2026, 11, 4), 3);
  add(5, 'EXPENSE', 999, day(2026, 11, 4), 1, 1);
  add(6, 'INCOME', 999, day(2026, 11, 4), 1);
  add(7, 'TRANSFER', 999, day(2026, 11, 4), 2, 0, 1);
  add(8, 'EXPENSE', 999, day(2026, 9, 30), 1);
  add(9, 'EXPENSE', 999, day(2026, 11, 10), 1);
  const period = {
    start: day(2026, 11, 1),
    end: day(2026, 11, 10),
    previousStart: day(2026, 10, 1),
    previousSameEnd: day(2026, 10, 10),
  };
  assert.deepEqual(await homePace(null, period), [
    { currencyCode: 'BDT', spentMinor: 100, sameMinor: 40, previousMinor: 100 },
    { currencyCode: 'USD', spentMinor: 7, sameMinor: 0, previousMinor: 0 },
  ]);
  assert.deepEqual(await homePace(2, period), [
    { currencyCode: 'BDT', spentMinor: 0, sameMinor: 0, previousMinor: 60 },
  ]);
  assert.deepEqual(await homePace(3, { ...period, previousStart: day(2026, 12, 1) }), [
    { currencyCode: 'USD', spentMinor: 7, sameMinor: 0, previousMinor: 0 },
  ]);
});

test('the deck derives card bills from both Transfer legs, includes today, and excludes future purchases', async () => {
  sqlite
    .prepare(
      'INSERT INTO accounts (id, name, currencyCode, openingBalanceMinor) VALUES (999, ?, ?, ?)',
    )
    .run('Visa', 'BDT', -1000);
  sqlite
    .prepare(
      'INSERT INTO credit_cards (accountId, parentAccountId, statementDay, dueDay) VALUES (999, 1, 20, 5)',
    )
    .run();
  add(100, 'EXPENSE', 250, day(2025, 1, 20), 999);
  add(101, 'EXPENSE', 300, day(2025, 1, 21), 999);
  add(102, 'TRANSFER', 500, day(2025, 1, 22), 1, 0, 999);
  add(103, 'EXPENSE', 900, day(2025, 1, 25), 999);
  add(104, 'EXPENSE', 200, day(2025, 1, 23), 999);
  const visa = await deckCard(999, day(2025, 1, 23));
  assert.equal(visa.balanceMinor, -1250);
  assert.equal(visa.bill.owedMinor, 1250);
  assert.equal(visa.bill.billMinor, 750);
  assert.equal(visa.bill.unbilledMinor, 500);
  assert.equal(visa.bill.parentAccountId, 1);
  assert.equal(visa.bill.dueDate, day(2025, 2, 5));
  sqlite.prepare('UPDATE legs SET amountMinor = -150 WHERE transactionId = 100').run();
  assert.equal((await deckCard(999, day(2025, 1, 23))).bill.billMinor, 650);
});

test('a destination in another Currency uses the received amount for balance, trend and Bill', async () => {
  sqlite.exec(`DELETE FROM accounts;
    INSERT INTO accounts (id, name, currencyCode, openingBalanceMinor) VALUES (1, 'BDT bank', 'BDT', 2000000), (2, 'USD card', 'USD', -20000);
    INSERT INTO credit_cards (accountId, parentAccountId, statementDay) VALUES (2, 1, 20);`);
  add(1, 'TRANSFER', 1220000, day(2025, 1, 22), 1, 0, 2, { receivedAmountMinor: 10000 });
  const today = day(2025, 1, 23);
  const deck = await homeDeckData(today);
  assert.equal(required(deck.accounts.find((a) => a.id === 1)).balanceMinor, 780000);
  const destination = await deckCard(2, today);
  assert.equal(destination.balanceMinor, -10000);
  assert.equal(destination.bill.billMinor, 10000);
  assert.equal(destination.bill.owedMinor, 10000);
  assert.deepEqual(await homeTrend(2, day(2025, 1, 21), today), [-20000, -20000, -10000, -10000]);
  assert.deepEqual(await homeTrend(1, day(2025, 1, 21), today), [2000000, 2000000, 780000, 780000]);
  const row = (await homeListPage(2, month, today, 0)).periods[0].rows[0];
  assert.equal(row.receivedAmountMinor, 10000);
  assert.equal(row.destinationCurrencyCode, 'USD');
});

test('owed amounts decrease only for the matched person and stop at zero', async () => {
  seedList();
  const scope = { face: 'pace', accountId: null } as const;
  sqlite.exec(`INSERT INTO people (id, name) VALUES (1, 'Rafi'), (2, 'Nabila');
    INSERT INTO split_shares (expenseId, personId, amountMinor) VALUES (1, 1, 3000), (1, 2, 5000);`);
  sqlite.exec(`INSERT INTO categories (id, name, type, parentId) VALUES
    (2, 'Restaurants', 'EXPENSE', 1), (3, 'Dining out', 'EXPENSE', 2);
    UPDATE transactions SET categoryId = 3 WHERE id = 1;`);
  const reimburse = (id: number, amount: number, date: number, personId: number | null) =>
    add(id, 'INCOME', amount, date, 1, 0, null, { reimburses: { expenseId: 1, personId } });
  reimburse(10, 4500, day(2025, 1, 10), 1);
  reimburse(11, 2000, day(2025, 1, 11), 2);
  reimburse(12, 2500, day(2025, 1, 12), null);

  const { shares, payments } = await expenseReimbursements(1);
  assert.deepEqual(
    shares.map((s) => [s.name, s.paidMinor, s.leftMinor]),
    [
      ['Nabila', 2000, 3000],
      ['Rafi', 4500, 0],
    ],
  );
  assert.deepEqual(
    payments.map((row) => row.id),
    [12, 11, 10],
  );
  const loadRows = async () =>
    (await homeListPage(null, month, day(2025, 1, 20), 0)).periods[0].rows;
  const rows = await loadRows();
  const receipt = required(await reimbursementReceipt(10, 'INCOME'));
  assert.equal(receipt.payer, 'Rafi');
  assert.equal(receipt.expense.id, 1);
  assert.equal(receipt.expense.categoryPath, 'Food › Restaurants › Dining out');
  assert.equal(
    required((await expensesForReimbursement()).find((row) => row.id === 1)).categoryPath,
    'Food › Restaurants › Dining out',
  );
  assert.equal(rowView(required(rows.find((r) => r.id === 1)), scope).owed, '৳30.00 owed');
  assert.deepEqual(rowView(required(rows.find((r) => r.id === 10)), scope), {
    title: 'Reimbursement from Rafi',
    detail: 'for Dining out · 3 Jan · Cash',
    amount: '+৳45.00',
    tone: 'income',
    icon: { kind: 'category', text: '↩' },
    excluded: false,
    tags: [],
  });
  assert.equal(
    required(rows.find((r) => r.id === 1)).categoryPath,
    'Food › Restaurants › Dining out',
  );
  assert.equal(
    required((await homePace(null, january)).find((row) => row.currencyCode === 'BDT')).spentMinor,
    3000,
  );
  reimburse(13, 3000, day(2025, 1, 13), 2);
  assert.equal(
    rowView(required((await loadRows()).find((r) => r.id === 1)), scope).owed,
    undefined,
  );
});

test('homeDeckData omits archived Accounts and their Currencies', async () => {
  sqlite.exec(`DELETE FROM accounts;
    INSERT INTO accounts (id, name, currencyCode, openingBalanceMinor, archived) VALUES
      (1, 'Cash', 'BDT', 5000, 0),
      (2, 'Old EUR', 'EUR', 9000, 1);`);
  const deck = await homeDeckData(day(2025, 1, 20));
  assert.deepEqual(
    deck.accounts.map((account) => account.name),
    ['Cash'],
  );
  assert.deepEqual(deck.allCurrencies, ['BDT']);
});
