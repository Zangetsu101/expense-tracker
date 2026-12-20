import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  historyPeriods,
  median,
  periodSoFar,
  moverRows,
  paceResult,
  periodsBack,
} from './usual-spending.ts';
import type { SpendRow } from './reports.ts';
import { utcDay as day } from '../test/days.ts';

// Friday 13 November 2026.
const today = day(2026, 11, 13);
const months = periodsBack('month', today, 1, historyPeriods);
const row = (date: number, amountMinor: number, extra: Partial<SpendRow> = {}): SpendRow => ({
  currencyCode: 'BDT',
  categoryId: 11,
  categoryName: 'Groceries',
  topId: 1,
  topName: 'Food',
  date,
  amountMinor,
  ...extra,
});
/** One Expense on the 5th and one on the 20th of each month before November 2026. */
const history = (early: number[], late: number[], from = 5) =>
  Array.from({ length: from }, (_, k) => [
    row(day(2026, 10 - k, 5), early[k]),
    row(day(2026, 10 - k, 20), late[k]),
  ]).flat();

test('periodsBack gives the current period first and then each period before it', () => {
  assert.deepEqual(months[0], { start: day(2026, 11, 1), end: day(2026, 12, 1) });
  assert.deepEqual(months[1], { start: day(2026, 10, 1), end: day(2026, 11, 1) });
  assert.equal(periodsBack('month', today, 1, 7).length, 8);
  const payday = periodsBack('month', today, 25, 1);
  assert.deepEqual(payday[0], { start: day(2026, 10, 25), end: day(2026, 11, 25) });
  // Weeks start on Saturday, as on Home. 13 November 2026 is a Friday.
  const weeks = periodsBack('week', today, 1, 1);
  assert.deepEqual(weeks[0], { start: day(2026, 11, 7), end: day(2026, 11, 14) });
  assert.deepEqual(weeks[1], { start: day(2026, 10, 31), end: day(2026, 11, 7) });
});

test('median takes the middle value, or the mean of the two middle values', () => {
  assert.equal(median([3, 1, 2]), 2);
  assert.equal(median([100, 200, 300, 400, 500, 600]), 350);
  assert.equal(median([]), 0);
});

test('pace compares the period so far with the median of 6 periods at the same day', () => {
  const rows = [
    ...history([100, 200, 300, 400, 500, 600, 9999], [50, 50, 50, 50, 50, 50, 50], 7),
    row(day(2026, 11, 2), 500),
  ];
  const pace = paceResult(rows, months, today, 'BDT');
  assert.equal(pace.status, 'ready');
  assert.equal(pace.spentMinor, 500);
  assert.equal(pace.usualMinor, 350, 'the seventh month back is not part of usual');
  assert.equal(pace.usualFullMinor, 400);
  assert.equal(pace.periods, 6);
  assert.equal(pace.dayOfPeriod, 13);
  assert.equal(pace.length, 30);
  assert.equal(pace.projectedMinor, Math.round((500 / 13) * 30));
  assert.equal(pace.leftPerDayMinor, Math.round((400 - 500) / 17));
  assert.equal(pace.spent.length, 13);
  assert.equal(pace.spent[0], 0);
  assert.equal(pace.spent[12], 500);
  assert.equal(pace.usual.length, 30);
  assert.equal(pace.usual[3], 0, 'no month has spending before the 5th');
  assert.equal(pace.usual[4], 350);
  assert.equal(pace.usual[29], 400);
  assert.ok(pace.low[4] <= pace.usual[4] && pace.usual[4] <= pace.high[4]);
});

test('pace needs 3 full periods with Expenses, and counts empty periods after the first', () => {
  const two = paceResult(history([100, 200], [0, 0], 2), months, today, 'BDT');
  assert.deepEqual(two, { status: 'notEnough', spentMinor: 0, needed: 1 });
  // An empty month between months with Expenses counts as zero.
  const gap = [row(day(2026, 10, 5), 300), row(day(2026, 8, 5), 300)];
  const pace = paceResult(gap, months, today, 'BDT');
  assert.equal(pace.status, 'ready');
  assert.equal(pace.periods, 3);
  assert.equal(pace.usualMinor, 300);
});

test('pace counts a month whose Expenses were fully refunded', () => {
  const rows = [
    row(day(2026, 10, 5), 300),
    row(day(2026, 9, 5), 300),
    row(day(2026, 8, 5), 500),
    row(day(2026, 8, 9), -500),
  ];
  const pace = paceResult(rows, months, today, 'BDT');
  assert.equal(pace.status, 'ready');
  assert.equal(pace.periods, 3);
});

test('pace counts only the chosen Currency', () => {
  const rows = [
    ...history([100, 100, 100], [0, 0, 0], 3),
    row(day(2026, 11, 2), 700, { currencyCode: 'USD' }),
  ];
  assert.equal(paceResult(rows, months, today, 'BDT').spentMinor, 0);
  assert.deepEqual(paceResult(rows, months, today, 'USD'), {
    status: 'notEnough',
    spentMinor: 700,
    needed: 3,
  });
});

test('the month so far rolls children up into parent Categories against their usual full month', () => {
  const coffee = { categoryId: 12, categoryName: 'Coffee' };
  const doctor = { categoryId: 21, categoryName: 'Doctor', topId: 2, topName: 'Health' };
  const rows = [
    ...history([100, 100, 100], [0, 0, 0], 3),
    ...[10, 9, 8].map((m) => row(day(2026, m, 6), 40, coffee)),
    ...[10, 9, 8].map((m) => row(day(2026, m, 25), 200, doctor)),
    row(day(2026, 11, 2), 150),
    row(day(2026, 11, 3), 80, coffee),
    row(day(2026, 11, 4), 900, doctor),
    row(day(2026, 11, 20), 999, doctor),
  ];
  const result = periodSoFar(rows, months, today, 'BDT');
  assert.equal(result.status, 'ready');
  assert.deepEqual(
    result.rows.map((r) => [r.name, r.nowMinor, r.usualMinor]),
    [
      ['Health', 900, 200],
      ['Food', 230, 140],
    ],
    'Doctor comes on the 25th, so its usual is the full month, not 0 by day 13',
  );
  assert.deepEqual(
    result.rows[1].children.map((r) => [r.name, r.id, r.nowMinor, r.usualMinor]),
    [
      ['Groceries', 11, 150, 100],
      ['Coffee', 12, 80, 40],
    ],
  );
  assert.deepEqual(result.total, { nowMinor: 1130, usualMinor: 340 });
});

test('an Expense that comes earlier than usual is not above usual', () => {
  // Rent usually comes on the 5th. This month it came on the 2nd, and today is the 3rd.
  const rows = [...history([500, 500, 500], [0, 0, 0], 3), row(day(2026, 11, 2), 500)];
  const result = periodSoFar(rows, months, day(2026, 11, 3), 'BDT');
  assert.equal(result.status, 'ready');
  assert.deepEqual(
    result.rows.map((r) => [r.name, r.nowMinor, r.usualMinor]),
    [['Food', 500, 500]],
  );
});

test('the month so far counts Expenses up to and including today', () => {
  const rows = [
    ...history([100, 100, 100], [0, 0, 0], 3),
    row(day(2026, 11, 13), 50),
    row(day(2026, 11, 14), 900),
  ];
  const result = periodSoFar(rows, months, today, 'BDT');
  assert.equal(result.status, 'ready');
  assert.equal(result.total.nowMinor, 50);
  assert.equal(result.rows[0].nowMinor, 50);
});

test('movers for the last month compare the full month with the 6 months before it', () => {
  const rows = [
    ...history([100, 100, 100, 100], [0, 0, 0, 0], 4),
    row(day(2026, 10, 25), 300),
    row(day(2026, 11, 1), 5000),
  ];
  const movers = moverRows(rows, months, 'BDT');
  assert.equal(movers.status, 'ready');
  assert.deepEqual(
    movers.rows.map((r) => [r.name, r.nowMinor, r.usualMinor]),
    [['Food', 400, 100]],
  );
});

test('movers use the length of each past month for its full total', () => {
  // October has 31 days and an Expense on the 31st. The comparison for November, which has
  // 30 days, must still count that Expense in the usual amount.
  const rows = [...[10, 8, 7].map((m) => row(day(2026, m, 31), 100)), row(day(2026, 9, 30), 100)];
  const movers = moverRows(rows, periodsBack('month', day(2026, 12, 3), 1, historyPeriods), 'BDT');
  assert.equal(movers.status, 'ready');
  assert.deepEqual(
    movers.rows.map((r) => [r.name, r.nowMinor, r.usualMinor]),
    [['Food', 0, 100]],
  );
  assert.equal(movers.total.usualMinor, 100);
});

test('movers need 3 full periods with Expenses', () => {
  // October is the last month, so only September counts toward usual.
  assert.deepEqual(moverRows(history([100, 100], [0, 0], 2), months, 'BDT'), {
    status: 'notEnough',
    needed: 2,
  });
  assert.deepEqual(periodSoFar(history([100], [0], 1), months, today, 'BDT'), {
    status: 'notEnough',
    needed: 2,
  });
});

test('an Expense with no Category is its own row', () => {
  const none = { categoryId: null, categoryName: null, topId: null, topName: null };
  const rows = [
    ...[10, 9, 8].map((m) => row(day(2026, m, 6), 40, none)),
    row(day(2026, 11, 2), 100, none),
  ];
  const result = periodSoFar(rows, months, today, 'BDT');
  assert.equal(result.status, 'ready');
  assert.deepEqual(
    result.rows.map((r) => [r.id, r.name, r.nowMinor, r.usualMinor, r.children.length]),
    [[null, null, 100, 40, 1]],
  );
});

test('the allowance is the usual full period minus the spending so far, and goes below zero when spending passes it', () => {
  const below = paceResult(history([100, 100, 100], [300, 300, 300], 3), months, today, 'BDT');
  assert.equal(below.status, 'ready');
  // A usual month is 400. Nothing is spent yet in November.
  assert.equal(below.allowanceMinor, 400);

  const above = paceResult(
    [...history([100, 100, 100], [300, 300, 300], 3), row(day(2026, 11, 2), 450)],
    months,
    today,
    'BDT',
  );
  assert.equal(above.status, 'ready');
  assert.equal(above.allowanceMinor, -50);
});

test('the allowance of a week uses the usual full week', () => {
  // Friday 13 November 2026. Its week started on Saturday 7 November.
  const weeks = periodsBack('week', today, 1, historyPeriods);
  const rows = [1, 2, 3].map((back) => row(weeks[back].start + 1, 200 * back));
  const pace = paceResult([...rows, row(weeks[0].start, 150)], weeks, today, 'BDT');
  assert.equal(pace.status, 'ready');
  // The usual week is the median of 200, 400 and 600, and 150 is spent.
  assert.equal(pace.allowanceMinor, 250);
});
