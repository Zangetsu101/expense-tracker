import assert from 'node:assert/strict';
import { test } from 'node:test';
import { investmentSplit } from './investment-split.ts';
import type { InvestmentBalance, InvestmentReport } from './investments.ts';

const balance = (extra: Partial<InvestmentBalance> & { id: number }): InvestmentBalance => ({
  currencyCode: 'BDT',
  investedMinor: 0,
  growthMinor: 0,
  hasValuations: true,
  dividends: [],
  ...extra,
});

// Stocks and Bonds are in BDT. Fund is in USD.
const stocks = 1;
const bonds = 2;
const fund = 3;
const report: InvestmentReport = {
  periods: [],
  balances: [
    balance({
      id: stocks,
      investedMinor: 448_000,
      growthMinor: 72_000,
      dividends: [
        { currencyCode: 'BDT', amountMinor: 30_000 },
        { currencyCode: 'USD', amountMinor: 500 },
      ],
    }),
    balance({
      id: bonds,
      investedMinor: 802_000,
      growthMinor: -23_000,
      dividends: [{ currencyCode: 'USD', amountMinor: 300 }],
    }),
    balance({ id: fund, currencyCode: 'USD', investedMinor: 9_000, growthMinor: 1_000 }),
    // Empty had no money in it yet at the end of the report.
    balance({ id: 4 }),
  ],
  months: [],
  dividends: [],
};

test('the split of one Currency adds the put-in and the market of its Investments', () => {
  const split = investmentSplit(report, 'BDT');
  assert.equal(split.valueMinor, 1_299_000);
  assert.equal(split.putInMinor, 1_250_000);
  assert.equal(split.marketMinor, 49_000);
  assert.equal(split.dividendsMinor, 30_000);
  assert.equal(split.returnMinor, 79_000);
  assert.deepEqual(split.otherDividends, [{ currencyCode: 'USD', amountMinor: 800 }]);
  // Bonds has the larger value, so it comes first.
  assert.deepEqual(split.accounts, [
    {
      id: bonds,
      valueMinor: 779_000,
      putInMinor: 802_000,
      marketMinor: -23_000,
      dividendsMinor: 0,
      returnMinor: -23_000,
    },
    {
      id: stocks,
      valueMinor: 520_000,
      putInMinor: 448_000,
      marketMinor: 72_000,
      dividendsMinor: 30_000,
      returnMinor: 102_000,
    },
  ]);
});

test('each month gets its put-in, market and Dividends, and the value and the put-in at its end', () => {
  // November starts on day 0, December on day 10 and January on day 20. January is the last month.
  const withMonths: InvestmentReport = {
    ...report,
    periods: [
      { start: 0, end: 10 },
      { start: 10, end: 20 },
      { start: 20, end: 30 },
    ],
    months: [
      { start: 10, accountId: stocks, putInMinor: 20_000, marketMinor: 3_000 },
      { start: 10, accountId: bonds, putInMinor: 5_000, marketMinor: -1_000 },
      { start: 10, accountId: fund, putInMinor: 4_000, marketMinor: 0 },
      { start: 20, accountId: stocks, putInMinor: 0, marketMinor: 12_000 },
    ],
    dividends: [
      { start: 10, accountId: stocks, currencyCode: 'BDT', amountMinor: 9_000 },
      { start: 10, accountId: stocks, currencyCode: 'USD', amountMinor: 500 },
      { start: 20, accountId: fund, currencyCode: 'BDT', amountMinor: 700 },
    ],
  };
  // November has no rows.
  assert.deepEqual(investmentSplit(withMonths, 'BDT').months, [
    {
      start: 0,
      putInMinor: 0,
      marketMinor: 0,
      dividendsMinor: 0,
      valueMinor: 1_260_000,
      putInTotalMinor: 1_225_000,
    },
    {
      start: 10,
      putInMinor: 25_000,
      marketMinor: 2_000,
      dividendsMinor: 9_000,
      valueMinor: 1_287_000,
      putInTotalMinor: 1_250_000,
    },
    {
      start: 20,
      putInMinor: 0,
      marketMinor: 12_000,
      dividendsMinor: 0,
      valueMinor: 1_299_000,
      putInTotalMinor: 1_250_000,
    },
  ]);
});
