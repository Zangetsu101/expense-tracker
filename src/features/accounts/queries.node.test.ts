import assert from 'node:assert/strict';
import { beforeEach, test } from 'node:test';
import type { AccountInput } from '../../lib/accounts.ts';
import { registerSqliteStandIn } from '../../test/node-sqlite-stand-in.ts';

registerSqliteStandIn();
const { omitRows } = await import('../../test/expo-sqlite-stand-in.ts');
const { freshDatabase } = await import('../../test/fresh-database.ts');
const { addAccounts, replaceAccounts } = await import('../../test/app-data.ts');
const { archiveAccount } = await import('../../lib/accounts.ts');
const { epochDay } = await import('../../lib/database.ts');
const { recordValuation } = await import('../../lib/investments.ts');
const { readAccountsOverview } = await import('./queries.ts');

const today = epochDay(new Date(2026, 10, 10));
const account = (
  name: string,
  openingBalance: string,
  kind: 'LIQUID' | 'INVESTMENT' = 'LIQUID',
): AccountInput => ({
  name,
  currencyCode: 'USD',
  openingBalance,
  kind,
});
const card = (
  name: string,
  openingBalance: string,
  parentAccountId: number | null = null,
): AccountInput => ({
  name,
  currencyCode: 'USD',
  openingBalance,
  kind: 'CREDIT_CARD',
  card: { parentAccountId, statementDay: null, dueDay: null },
});

beforeEach(async () => {
  await freshDatabase();
  const [cash, oldCash, , oldCard, stocks, oldStocks] = await replaceAccounts(
    account('Cash', '50'),
    account('Old cash', '12'),
    card('Card', '-30'),
    card('Old card', '-8'),
    account('Stocks', '100', 'INVESTMENT'),
    account('Old stocks', '40', 'INVESTMENT'),
  );
  await addAccounts(card('Paid card', '0', cash));
  await recordValuation(stocks, 12500, today);
  await recordValuation(oldStocks, 4500, today);
  for (const id of [oldCash, oldCard, oldStocks]) await archiveAccount(id);
});

test('readAccountsOverview splits active and archived items with data for each kind', async () => {
  const overview = await readAccountsOverview(today);
  const names = (items) => items.map((item) => item.name).sort();
  const find = (name) => [...overview.active, ...overview.archived].find((i) => i.name === name);

  assert.deepEqual(names(overview.active), ['Card', 'Cash', 'Paid card', 'Stocks']);
  assert.deepEqual(names(overview.archived), ['Old card', 'Old cash', 'Old stocks']);
  assert.equal(overview.rate, null);

  const cash = find('Cash');
  assert.equal(cash?.kind, 'LIQUID');
  assert.equal(cash?.balanceMinor, 5000);
  assert.equal('bill' in cash, false);
  assert.equal('metrics' in cash, false);

  const card = find('Card');
  assert.equal(card?.kind, 'CREDIT_CARD');
  assert.equal(card?.balanceMinor, -3000);
  assert.equal(card?.bill.billMinor, 3000);
  assert.equal(card?.bill.owedMinor, 3000);

  const stocks = find('Stocks');
  assert.equal(stocks?.kind, 'INVESTMENT');
  assert.equal(stocks?.balanceMinor, 12500);
  assert.deepEqual(stocks?.metrics, {
    investedMinor: 10000,
    growthMinor: 2500,
    hasValuations: true,
    dividends: [],
  });

  const oldCash = find('Old cash');
  assert.equal(oldCash?.kind, 'LIQUID');
  assert.equal(oldCash?.balanceMinor, 1200);

  const oldCard = find('Old card');
  assert.equal(oldCard?.kind, 'CREDIT_CARD');
  assert.equal(oldCard?.balanceMinor, -800);
  assert.equal(oldCard?.bill.billMinor, 800);

  const oldStocks = find('Old stocks');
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
