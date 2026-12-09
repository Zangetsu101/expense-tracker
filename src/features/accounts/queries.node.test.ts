import assert from 'node:assert/strict';
import { beforeEach, test } from 'node:test';
import { addAccountFixtures } from '../../test/account-kind-fixtures.ts';
import { registerSqliteStandIn } from '../../test/node-sqlite-stand-in.ts';

registerSqliteStandIn();
const { omitRows, sqlite } = await import('../../test/expo-sqlite-stand-in.ts');
const { freshDatabase } = await import('../../test/fresh-database.ts');
const { epochDay } = await import('../../lib/database.ts');
const { readAccountsOverview } = await import('./queries.ts');

const today = epochDay(new Date(2026, 10, 10));

beforeEach(async () => {
  await freshDatabase();
  sqlite.exec(`DELETE FROM app_settings; DELETE FROM accounts;`);
  addAccountFixtures(sqlite);
  sqlite.exec(`
    UPDATE accounts SET openingBalanceMinor = 5000 WHERE id = 1;
    UPDATE accounts SET openingBalanceMinor = 1200 WHERE id = 2;
    UPDATE accounts SET openingBalanceMinor = -3000 WHERE id = 3;
    UPDATE accounts SET openingBalanceMinor = -800 WHERE id = 4;
    UPDATE accounts SET openingBalanceMinor = 10000 WHERE id = 5;
    UPDATE accounts SET openingBalanceMinor = 4000 WHERE id = 6;
    INSERT INTO transactions (id, kind, date) VALUES (1, 'VALUATION', ${today}), (2, 'VALUATION', ${today});
    INSERT INTO legs (transactionId, accountId, currencyCode, amountMinor) VALUES
      (1, 5, 'USD', 2500),
      (2, 6, 'USD', 500);
  `);
});

test('readAccountsOverview splits active and archived items with data for each kind', async () => {
  const overview = await readAccountsOverview(today);

  assert.deepEqual(
    overview.active.map((item) => item.id).sort((a, b) => a - b),
    [1, 3, 5, 7],
  );
  assert.deepEqual(
    overview.archived.map((item) => item.id).sort((a, b) => a - b),
    [2, 4, 6],
  );
  assert.equal(overview.rate, null);

  const cash = overview.active.find((item) => item.id === 1);
  assert.equal(cash?.kind, 'LIQUID');
  assert.equal(cash?.balanceMinor, 5000);
  assert.equal('bill' in cash!, false);
  assert.equal('metrics' in cash!, false);

  const card = overview.active.find((item) => item.id === 3);
  assert.equal(card?.kind, 'CREDIT_CARD');
  assert.equal(card?.balanceMinor, -3000);
  assert.equal(card?.bill.billMinor, 3000);
  assert.equal(card?.bill.owedMinor, 3000);

  const stocks = overview.active.find((item) => item.id === 5);
  assert.equal(stocks?.kind, 'INVESTMENT');
  assert.equal(stocks?.balanceMinor, 12500);
  assert.deepEqual(stocks?.metrics, {
    investedMinor: 10000,
    growthMinor: 2500,
    hasValuations: true,
    dividends: [],
  });

  const oldCash = overview.archived.find((item) => item.id === 2);
  assert.equal(oldCash?.kind, 'LIQUID');
  assert.equal(oldCash?.balanceMinor, 1200);

  const oldCard = overview.archived.find((item) => item.id === 4);
  assert.equal(oldCard?.kind, 'CREDIT_CARD');
  assert.equal(oldCard?.balanceMinor, -800);
  assert.equal(oldCard?.bill.billMinor, 800);

  const oldStocks = overview.archived.find((item) => item.id === 6);
  assert.equal(oldStocks?.kind, 'INVESTMENT');
  assert.equal(oldStocks?.balanceMinor, 4500);
  assert.deepEqual(oldStocks?.metrics, {
    investedMinor: 4000,
    growthMinor: 500,
    hasValuations: true,
    dividends: [],
  });
});

test('readAccountsOverview throws when a balance is missing', async () => {
  omitRows((sql) => sql.includes('AS balanceMinor'));
  await assert.rejects(readAccountsOverview(today), { message: 'Account data unavailable.' });
});

test('readAccountsOverview throws when a Credit Card Bill is missing', async () => {
  omitRows((sql) => sql.includes('FROM credit_cards c'));
  await assert.rejects(readAccountsOverview(today), { message: 'Account data unavailable.' });
});

test('readAccountsOverview throws when Investment metrics are missing', async () => {
  omitRows((sql) => sql.includes('FROM investments i'));
  await assert.rejects(readAccountsOverview(today), { message: 'Account data unavailable.' });
});
