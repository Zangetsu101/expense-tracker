import assert from 'node:assert/strict';
import { registerHooks } from 'node:module';
import { test } from 'node:test';
import type { ListRow } from '../../lib/transaction-list.ts';
import type { ListScope } from './list.ts';
import type { PeriodSetting } from './period.ts';

// Resolve the `@/lib/` path alias that the app bundler provides.
registerHooks({
  resolve: (specifier, context, next) =>
    specifier.startsWith('@/lib/')
      ? {
          url: new URL(`../../lib/${specifier.slice(6)}.ts`, import.meta.url).href,
          shortCircuit: true,
        }
      : next(specifier, context),
});
const { listSections, listTotals, periodBack, searchPlaceholder } = await import('./list.ts');

const day = (y: number, m: number, d: number) => Math.floor(Date.UTC(y, m - 1, d) / 86400000);
const today = day(2026, 11, 12);
const cash = 1;
const card = 2;
/** The card in view: All accounts, the card of one Account in a deck, or the only Account. */
const allAccounts: ListScope = { face: 'pace', accountId: null };
const trend = (accountId: number): ListScope => ({ face: 'trend', accountId });
const onlyAccount: ListScope = { face: 'pace', accountId: cash };
const row = (patch: Partial<ListRow> = {}): ListRow => ({
  id: 1,
  type: 'EXPENSE',
  amountMinor: 45000,
  date: today,
  accountId: cash,
  transferAccountId: null,
  accountName: 'Cash',
  transferAccountName: null,
  currencyCode: 'BDT',
  categoryName: 'Restaurants',
  parentCategoryName: 'Food',
  categoryEmoji: '🍔',
  note: null,
  excludeFromReport: 0,
  ...patch,
});
const transfer = (patch: Partial<ListRow> = {}) =>
  row({
    type: 'TRANSFER',
    accountName: 'Cash',
    transferAccountId: card,
    transferAccountName: 'Card',
    categoryName: null,
    parentCategoryName: null,
    categoryEmoji: null,
    ...patch,
  });

test('the only Account counts spending by the Pace rule', () => {
  assert.deepEqual(listTotals([row(), row({ type: 'INCOME', amountMinor: 100 })], onlyAccount), [
    { text: 'Spent ৳450.00', tone: 'muted' },
    { text: '+৳1.00', tone: 'income' },
  ]);
});

test('totals on All accounts count reportable spending and income for each currency', () => {
  const rows = [
    row({ amountMinor: 90000 }),
    row({ amountMinor: 1200, currencyCode: 'USD' }),
    row({ type: 'INCOME', amountMinor: 5000 }),
    row({ amountMinor: 7000, excludeFromReport: 1 }),
    transfer({ amountMinor: 30000 }),
  ];
  assert.deepEqual(listTotals(rows, allAccounts), [
    { text: 'Spent ৳900.00 $12.00', tone: 'muted' },
    { text: '+৳50.00', tone: 'income' },
  ]);
  assert.deepEqual(listTotals([transfer()], allAccounts), [], 'a day of Transfers has no total');
});

test('totals on one Account are the change of its balance, with Transfers and excluded rows', () => {
  const rows = [
    row({ amountMinor: 1000 }),
    row({ amountMinor: 500, excludeFromReport: 1 }),
    row({ type: 'INCOME', amountMinor: 300 }),
    transfer({ amountMinor: 2000 }),
  ];
  assert.deepEqual(listTotals(rows, trend(cash)), [{ text: '−৳32.00', tone: 'muted' }]);
  assert.deepEqual(listTotals([transfer({ amountMinor: 2000 })], trend(card)), [
    { text: '+৳20.00', tone: 'income' },
  ]);
});

test('sections group rows by day, and older periods start with a divider', () => {
  const november = { start: day(2026, 11, 1), end: today + 1, label: 'November' };
  const october = { start: day(2026, 10, 1), end: day(2026, 11, 1), label: 'October' };
  const sections = listSections(
    [
      { period: november, rows: [row({ id: 3 }), row({ id: 2 }), row({ id: 1, date: today - 2 })] },
      { period: october, rows: [row({ id: 0, date: day(2026, 10, 20) })] },
    ],
    allAccounts,
  );
  assert.deepEqual(
    sections.map((s) => [s.date, s.data.map((item) => ('row' in item ? item.row.id : item.kind))]),
    [
      [today, [3, 2]],
      [today - 2, [1]],
      [null, ['divider']],
      [day(2026, 10, 20), [0]],
    ],
  );
  assert.deepEqual(sections[0].totals, [{ text: 'Spent ৳900.00', tone: 'muted' }]);
  assert.deepEqual(sections[2].data[0], {
    kind: 'divider',
    label: 'October',
    totals: [{ text: 'Spent ৳450.00', tone: 'muted' }],
  });
});

test('an empty period says so, and an empty older period has no change', () => {
  const november = { start: day(2026, 11, 1), end: today + 1, label: 'November' };
  const october = { start: day(2026, 10, 1), end: day(2026, 11, 1), label: 'October' };
  const sections = listSections(
    [
      { period: november, rows: [] },
      { period: october, rows: [] },
    ],
    allAccounts,
  );
  assert.deepEqual(
    sections.flatMap((s) => s.data),
    [
      { kind: 'message', text: 'No transactions in November yet.' },
      { kind: 'divider', label: 'October', totals: [{ text: 'No change', tone: 'muted' }] },
      { kind: 'message', text: 'No transactions in October.' },
    ],
  );
});

test('the search placeholder names the range of the cards', () => {
  assert.equal(
    searchPlaceholder({ range: 'month', monthStart: 1 }, 'November'),
    'Search transactions from November',
  );
  assert.equal(
    searchPlaceholder({ range: 'week', monthStart: 1 }, 'Week of 7 Nov'),
    'Search transactions from this week',
  );
  assert.equal(
    searchPlaceholder({ range: '90d', monthStart: 1 }, 'Last 90 days'),
    'Search transactions from the last 90 days',
  );
  assert.equal(
    searchPlaceholder({ range: 'month', monthStart: 25 }, '25 Oct – 24 Nov'),
    'Search transactions from 25 Oct – 24 Nov',
  );
});

test('periodBack walks back one full period at a time', () => {
  const month: PeriodSetting = { range: 'month', monthStart: 1 };
  assert.deepEqual(periodBack(month, today, 0), {
    start: day(2026, 11, 1),
    end: today + 1,
    label: 'November',
  });
  assert.deepEqual(periodBack(month, today, 1), {
    start: day(2026, 10, 1),
    end: day(2026, 11, 1),
    label: 'October',
  });
  assert.equal(periodBack(month, today, 11).label, 'December 2025', 'another year names it');
  assert.deepEqual(periodBack({ range: 'month', monthStart: 25 }, today, 1), {
    start: day(2026, 9, 25),
    end: day(2026, 10, 25),
    label: '25 Sep – 24 Oct',
  });
  assert.deepEqual(periodBack({ range: '90d', monthStart: 1 }, today, 1), {
    start: today - 179,
    end: today - 89,
    label: '17 May – 14 Aug',
  });
  assert.equal(periodBack({ range: 'year', monthStart: 1 }, today, 1).label, '2025');
  assert.deepEqual(periodBack({ range: 'week', monthStart: 1 }, today, 1), {
    start: day(2026, 10, 31),
    end: day(2026, 11, 7),
    label: 'Week of 31 Oct',
  });
});

test('a two-Currency Transfer into the Account totals the received amount', () => {
  const movement = transfer({
    amountMinor: 1220000,
    receivedAmountMinor: 10000,
    destinationCurrencyCode: 'USD',
  });
  assert.deepEqual(listTotals([movement], trend(card)), [{ text: '+$100.00', tone: 'income' }]);
});
