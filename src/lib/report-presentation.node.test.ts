import assert from 'node:assert/strict';
import test from 'node:test';
import {
  currencyTotals,
  hasChildren,
  aboveUsualFirst,
  isAboveUsual,
  scopeCurrencies,
} from './report-presentation.ts';

const accounts = [
  { id: 1, currencyCode: 'BDT' },
  { id: 2, currencyCode: 'BDT' },
  { id: 3, currencyCode: 'USD' },
  { id: 4, currencyCode: 'EUR' },
];
const spend = (
  categoryId: number | null,
  categoryName: string | null,
  topId: number | null,
  topName: string | null,
  amountMinor: number,
  currencyCode = 'BDT',
) => ({
  categoryId,
  categoryName,
  topId,
  topName,
  amountMinor,
  currencyCode,
});

test('the Currencies in scope put the main Currency first', () => {
  assert.deepEqual(scopeCurrencies(accounts, undefined, 'USD'), ['USD', 'BDT', 'EUR']);
  assert.deepEqual(scopeCurrencies(accounts, 2, 'USD'), ['BDT']);
  assert.deepEqual(scopeCurrencies(accounts, 99, 'USD'), []);
});

test('the totals of one Currency roll children up into parent Categories', () => {
  const totals = currencyTotals(
    {
      summaries: [
        { currencyCode: 'BDT', incomeMinor: 2000, expenseMinor: 1000 },
        { currencyCode: 'USD', incomeMinor: 0, expenseMinor: 50 },
      ],
      spending: [
        spend(11, 'Groceries', 1, 'Food', 300),
        spend(1, 'Food', 1, 'Food', 100),
        spend(12, 'Coffee', 1, 'Food', 200),
        spend(2, 'Rent', 2, 'Rent', 350),
        spend(null, null, null, null, 50),
        spend(3, 'Other', 3, 'Other', 50, 'USD'),
        spend(4, 'Zero', 4, 'Zero', 0),
      ],
    },
    'BDT',
  );
  assert.equal(totals.netMinor, 1000);
  assert.deepEqual(
    totals.categories.map((row) => [row.name, row.amountMinor, row.share]),
    [
      ['Food', 600, 60],
      ['Rent', 350, 35],
      [null, 50, 5],
    ],
  );
  assert.deepEqual(
    totals.categories[0].children.map((row) => [row.name, row.amountMinor, row.share]),
    [
      ['Groceries', 300, 30],
      ['Coffee', 200, 20],
      ['Food', 100, 10],
    ],
  );
  assert.equal(hasChildren(totals.categories[0]), true);
  assert.equal(hasChildren(totals.categories[1]), false);
  assert.equal(hasChildren(totals.categories[2]), false);
});

test('a parent Category with one child that is not itself has children', () => {
  assert.equal(hasChildren({ id: 1, children: [{ id: 5 }] }), true);
});

test('a Currency with no activity has zero totals', () => {
  assert.deepEqual(currencyTotals({ summaries: [], spending: [] }, 'EUR'), {
    currencyCode: 'EUR',
    incomeMinor: 0,
    expenseMinor: 0,
    netMinor: 0,
    categories: [],
  });
});

test('a marker shows spending of at least a fifth above usual', () => {
  assert.equal(isAboveUsual({ nowMinor: 120, usualMinor: 100 }), true);
  assert.equal(isAboveUsual({ nowMinor: 119, usualMinor: 100 }), false);
  assert.equal(isAboveUsual({ nowMinor: 50, usualMinor: 100 }), false);
  assert.equal(isAboveUsual({ nowMinor: 5, usualMinor: 0 }), true);
  assert.equal(isAboveUsual({ nowMinor: 0, usualMinor: 0 }), false);
});

test('the month so far puts Categories above usual first, by the amount above, then the others by the amount spent', () => {
  const rows = [
    { name: 'Rent', nowMinor: 25000, usualMinor: 25000 },
    { name: 'Gifts', nowMinor: 1200, usualMinor: 0 },
    { name: 'Groceries', nowMinor: 6000, usualMinor: 12000 },
    { name: 'Shopping', nowMinor: 11500, usualMinor: 2900 },
    { name: 'Dining', nowMinor: 2100, usualMinor: 2000 },
    { name: 'Travel', nowMinor: 20000, usualMinor: 16000 },
  ];
  assert.deepEqual(
    rows.sort(aboveUsualFirst).map((row) => row.name),
    ['Shopping', 'Travel', 'Gifts', 'Rent', 'Groceries', 'Dining'],
  );
});

test('rows with the same order sort by name', () => {
  const rows = [
    { name: 'Tea', nowMinor: 100, usualMinor: 100 },
    { name: null, nowMinor: 100, usualMinor: 100 },
    { name: 'Coffee', nowMinor: 100, usualMinor: 100 },
  ];
  assert.deepEqual(
    rows.sort(aboveUsualFirst).map((row) => row.name),
    [null, 'Coffee', 'Tea'],
  );
});
