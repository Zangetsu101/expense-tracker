import assert from 'node:assert/strict';
import { beforeEach, test } from 'node:test';
import type { TestTransaction } from '../../test/ledger-rows.ts';
import { registerSqliteStandIn } from '../../test/node-sqlite-stand-in.ts';
import { localNoon, monthIndex as month, utcDay as day } from '../../test/days.ts';

registerSqliteStandIn();
const { sqlite } = await import('../../test/expo-sqlite-stand-in.ts');
const { freshDatabase } = await import('../../test/fresh-database.ts');
const { addTransaction, addWriteOff } = await import('../../test/ledger-rows.ts');
const { netWorthData, reportSettings, saveFiscalStart } = await import('./read-reports.ts');
const { spendDays } = await import('../../lib/reports.ts');
const { savePeriodSetting } = await import('../home/read-home.ts');
const { archiveAccount, setFavoriteAccount } = await import('../../lib/accounts.ts');
const { createPerson } = await import('../../lib/lending.ts');
const { addTransfer } = await import('../../lib/transfers.ts');
const today = day(2026, 11, 13);
const seed = `DELETE FROM categories; DELETE FROM accounts; DELETE FROM app_settings;
  INSERT INTO accounts (id, name, currencyCode, openingBalanceMinor) VALUES
    (1, 'Cash', 'BDT', 1000), (2, 'Wise', 'USD', 50);
  INSERT INTO categories (id, name, type, parentId) VALUES
    (1, 'Food', 'EXPENSE', NULL), (2, 'Coffee', 'EXPENSE', 1);`;
const add = (
  id: number,
  type: TestTransaction['type'],
  amount: number,
  date: number,
  accountId: number,
  categoryId: number | null = null,
  extra: { excluded?: number; to?: number; lending?: TestTransaction['lending'] } = {},
) =>
  addTransaction(sqlite, {
    id,
    type,
    amountMinor: amount,
    date,
    accountId,
    categoryId,
    excludeFromReport: extra.excluded ?? 0,
    transferAccountId: extra.to ?? null,
    lending: extra.lending,
  });

/**
 * Each test starts with Cash in BDT and Wise in USD (the favorite), Food with its child Coffee,
 * the person Rafi, and the Transactions below.
 */
beforeEach(async () => {
  await freshDatabase();
  sqlite.exec(seed);
  await setFavoriteAccount(2);
  await createPerson('Rafi', 1);
  add(1, 'EXPENSE', 100, day(2026, 10, 5), 1, 2);
  add(2, 'EXPENSE', 30, day(2026, 10, 5), 1, 2);
  add(3, 'EXPENSE', 70, day(2026, 10, 6), 1, 1);
  add(4, 'EXPENSE', 9, day(2026, 10, 6), 1, 1, { excluded: 1 });
  add(5, 'EXPENSE', 5, day(2026, 10, 7), 2, null);
  add(6, 'INCOME', 500, day(2026, 9, 1), 1);
  add(7, 'TRANSFER', 200, day(2026, 11, 2), 1, null, { to: 2 });
  add(8, 'EXPENSE', 40, day(2026, 11, 20), 1, 1);
  add(9, 'EXPENSE', 60, day(2026, 11, 3), 1, null, { lending: { personId: 1, kind: 'LEND' } });
  for (const [amountMinor, date] of [
    [10, day(2026, 11, 4)],
    [1, day(2026, 11, 30)],
  ])
    addWriteOff(sqlite, { personId: 1, direction: 'LENT', currencyCode: 'BDT', amountMinor, date });
});

test('spendDays groups reportable Expenses by day and Category, with the top Category', async () => {
  const rows = await spendDays(null, day(2026, 10, 1), day(2026, 11, 1));
  const sorted = rows
    .map((r) => [r.currencyCode, r.categoryName, r.topName, r.date, r.amountMinor] as const)
    .sort((a, b) => a[3] - b[3] || String(a[1]).localeCompare(String(b[1])));
  assert.deepEqual(sorted, [
    ['BDT', 'Coffee', 'Food', day(2026, 10, 5), 130],
    ['BDT', 'Food', 'Food', day(2026, 10, 6), 70],
    ['USD', null, null, day(2026, 10, 7), 5],
  ]);
  assert.equal((await spendDays(2, day(2026, 10, 1), day(2026, 11, 1))).length, 1);
});

test('netWorthData reads month changes up to today and the lending as it happened', async () => {
  const data = await netWorthData(null, today);
  assert.equal(data.mainCurrency, 'USD', 'the favorite Account sets the main Currency');
  assert.deepEqual(
    data.accounts.map((a) => a.name),
    ['Cash', 'Wise'],
  );
  assert.deepEqual(
    data.changes
      .map((c) => [c.accountId, c.month, c.changeMinor])
      .sort((a, b) => a[0] - b[0] || a[1] - b[1]),
    [
      [1, month(2026, 9), 500],
      [1, month(2026, 10), -209],
      [1, month(2026, 11), -260],
      [2, month(2026, 10), -5],
      [2, month(2026, 11), 200],
    ],
  );
  assert.deepEqual(
    data.lending.map((e) => [e.kind, e.currencyCode, e.amountMinor]),
    [
      ['LEND', 'BDT', 60],
      ['WRITE_OFF_LENT', 'BDT', 10],
    ],
  );
  const one = await netWorthData(1, today);
  assert.deepEqual(one.lending, []);
  assert.equal(one.mainCurrency, 'BDT');
});

test('netWorthData keeps an archived Account and marks it', async () => {
  await archiveAccount(2);
  const { accounts } = await netWorthData(null, today);
  assert.deepEqual(
    accounts.map((a) => [a.name, a.archived]),
    [
      ['Cash', false],
      ['Wise', true],
    ],
  );
});

test('netWorthData adds the received amount of a Transfer between Currencies', async () => {
  await addTransfer({
    fromAccountId: 1,
    toAccountId: 2,
    amountMinor: 12000,
    receivedAmountMinor: 100,
    note: null,
    date: localNoon(2026, 8, 1),
  });
  const { changes } = await netWorthData(null, today);
  const august = month(2026, 8);
  assert.deepEqual(
    changes
      .filter((c) => c.month === august)
      .map((c) => [c.accountId, c.changeMinor])
      .sort((a, b) => a[0] - b[0]),
    [
      [1, -12000],
      [2, 100],
    ],
  );
});

test('the report settings read the Home start day and the first month of the fiscal year', async () => {
  assert.deepEqual(await reportSettings(), { monthStart: 1, fiscalStart: 0 });
  await savePeriodSetting({ range: 'week', monthStart: 25 });
  await saveFiscalStart(6);
  assert.deepEqual(await reportSettings(), { monthStart: 25, fiscalStart: 6 });
  await assert.rejects(saveFiscalStart(12), /Invalid month/);
});
