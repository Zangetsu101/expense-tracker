import assert from 'node:assert/strict';
import { test } from 'node:test';
import { utcDay as day } from '../test/days.ts';
import { findRepeats, type RepeatExpense } from './repeats.ts';

// The four full months before March 2026, which starts on day 1.
const months = [
  { start: day(2025, 11, 1), end: day(2025, 12, 1) },
  { start: day(2025, 12, 1), end: day(2026, 1, 1) },
  { start: day(2026, 1, 1), end: day(2026, 2, 1) },
  { start: day(2026, 2, 1), end: day(2026, 3, 1) },
];
const bills = 1;
const groceries = 2;

const expense = (
  date: number,
  amountMinor: number,
  note: string | null,
  extra: Partial<RepeatExpense> = {},
): RepeatExpense => ({
  date,
  categoryId: bills,
  categoryName: 'Bills',
  note,
  currencyCode: 'BDT',
  amountMinor,
  ...extra,
});

test('an Expense with the same Category and note in 3 of the last 4 months repeats', () => {
  const expenses = [
    expense(day(2025, 12, 5), 200_000, 'Link3'),
    expense(day(2026, 1, 6), 200_000, 'Link3'),
    expense(day(2026, 2, 5), 200_000, 'Link3'),
  ];
  assert.deepEqual(findRepeats(expenses, months), [
    {
      categoryId: bills,
      noteKey: 'link',
      currencyCode: 'BDT',
      name: 'Link3',
      categoryName: 'Bills',
      usualMinor: 200_000,
      usualOffset: 4,
    },
  ]);
});

test('amounts within 20% of the middle amount count, and the usual amount is the middle one', () => {
  const expenses = [
    expense(day(2025, 11, 8), 340_000, 'DESCO bill'),
    expense(day(2025, 12, 7), 260_000, 'desco  BILL 12'),
    expense(day(2026, 1, 7), 310_000, 'Desco bill'),
    expense(day(2026, 2, 7), 900_000, 'Desco bill 02'),
  ];
  const [repeat] = findRepeats(expenses, months);
  assert.equal(repeat.noteKey, 'desco bill');
  assert.equal(repeat.usualMinor, 310_000);
  assert.equal(repeat.usualOffset, 6);
  assert.equal(repeat.name, 'Desco bill');
});

test('these do not repeat', () => {
  const cases: [string, RepeatExpense[]][] = [
    [
      'two months only',
      [expense(day(2026, 1, 5), 50_000, 'Gym'), expense(day(2026, 2, 5), 50_000, 'Gym')],
    ],
    [
      'two months near the middle amount',
      [
        expense(day(2025, 12, 5), 100_000, 'Gym'),
        expense(day(2026, 1, 5), 100_000, 'Gym'),
        expense(day(2026, 2, 5), 200_000, 'Gym'),
      ],
    ],
    [
      'one month more than 20% above the middle amount',
      [
        expense(day(2025, 12, 5), 100_000, 'Gym'),
        expense(day(2026, 1, 5), 100_000, 'Gym'),
        expense(day(2026, 2, 5), 120_001, 'Gym'),
      ],
    ],
    [
      'a different Category in one month',
      [
        expense(day(2025, 12, 5), 50_000, 'Gym'),
        expense(day(2026, 1, 5), 50_000, 'Gym', { categoryId: groceries }),
        expense(day(2026, 2, 5), 50_000, 'Gym'),
      ],
    ],
    [
      'a different Currency in one month',
      [
        expense(day(2025, 12, 5), 50_000, 'Gym'),
        expense(day(2026, 1, 5), 50_000, 'Gym', { currencyCode: 'USD' }),
        expense(day(2026, 2, 5), 50_000, 'Gym'),
      ],
    ],
    [
      'two Expenses in one month',
      [
        expense(day(2025, 12, 5), 50_000, 'Gym'),
        expense(day(2026, 1, 5), 50_000, 'Gym'),
        expense(day(2026, 1, 20), 50_000, 'Gym'),
        expense(day(2026, 2, 5), 50_000, 'Gym'),
      ],
    ],
    [
      'a month before the four months',
      [
        expense(day(2025, 10, 5), 50_000, 'Gym'),
        expense(day(2026, 1, 5), 50_000, 'Gym'),
        expense(day(2026, 2, 5), 50_000, 'Gym'),
      ],
    ],
  ];
  for (const [name, expenses] of cases) assert.deepEqual(findRepeats(expenses, months), [], name);
});

test('a repeat with no note takes the name of its Category, and repeats come in order of day', () => {
  const tv = (date: number) => expense(date, 80_000, null, { categoryName: 'Subscriptions' });
  const rent = (date: number) => expense(date, 2_500_000, 'Rent');
  const expenses = [
    tv(day(2025, 12, 12)),
    tv(day(2026, 1, 12)),
    tv(day(2026, 2, 12)),
    rent(day(2025, 12, 1)),
    rent(day(2026, 1, 1)),
    rent(day(2026, 2, 2)),
  ];
  assert.deepEqual(
    findRepeats(expenses, months).map((repeat) => [repeat.name, repeat.usualOffset]),
    [
      ['Rent', 0],
      ['Subscriptions', 11],
    ],
  );
});

test('an amount at exactly 20% from the middle amount counts', () => {
  const expenses = [
    expense(day(2025, 12, 5), 80_000, 'Gym'),
    expense(day(2026, 1, 5), 100_000, 'Gym'),
    expense(day(2026, 2, 5), 120_000, 'Gym'),
  ];
  assert.deepEqual(
    findRepeats(expenses, months).map((repeat) => repeat.usualMinor),
    [100_000],
  );
});

test('a repeat with no note and no Category is Uncategorized', () => {
  const expenses = [day(2025, 12, 9), day(2026, 1, 9), day(2026, 2, 9)].map((date) =>
    expense(date, 30_000, null, { categoryId: null, categoryName: null }),
  );
  assert.deepEqual(
    findRepeats(expenses, months).map((repeat) => [repeat.name, repeat.categoryName]),
    [['Uncategorized', null]],
  );
});

test('a month with a total far from the usual amount does not stop a repeat in the other 3 months', () => {
  const expenses = [
    expense(day(2025, 11, 12), 80_000, 'Netflix'),
    expense(day(2025, 12, 12), 80_000, 'Netflix'),
    expense(day(2026, 1, 12), 80_000, 'Netflix'),
    expense(day(2026, 1, 20), 300_000, 'Netflix'),
    expense(day(2026, 2, 12), 80_000, 'Netflix'),
  ];
  assert.deepEqual(
    findRepeats(expenses, months).map((repeat) => [repeat.name, repeat.usualMinor]),
    [['Netflix', 80_000]],
  );
});

test('a payment in two parts is one repeat with the total, due on the day of the last part', () => {
  const rent = (date: number, amountMinor: number) =>
    expense(date, amountMinor, null, { categoryId: 3, categoryName: 'Rent' });
  const expenses = [
    rent(day(2025, 12, 1), 2_000_000),
    rent(day(2025, 12, 8), 500_000),
    rent(day(2026, 1, 2), 2_000_000),
    rent(day(2026, 1, 10), 500_000),
    rent(day(2026, 2, 1), 2_000_000),
    rent(day(2026, 2, 9), 500_000),
  ];
  assert.deepEqual(
    findRepeats(expenses, months).map((repeat) => [
      repeat.name,
      repeat.usualMinor,
      repeat.usualOffset,
    ]),
    [['Rent', 2_500_000, 8]],
  );
});

test('a payment near the first day of the month counts in the month that it is nearest to', () => {
  const expenses = [
    expense(day(2025, 11, 1), 50_000, 'Gym'),
    expense(day(2025, 12, 1), 50_000, 'Gym'),
    expense(day(2025, 12, 31), 50_000, 'Gym'),
    expense(day(2026, 2, 1), 50_000, 'Gym'),
  ];
  assert.deepEqual(
    findRepeats(expenses, months).map((repeat) => [repeat.name, repeat.usualOffset]),
    [['Gym', 0]],
  );
});

test('a month with more than 3 Expenses of the group does not count', () => {
  const coffee = (month: number, year = 2026) =>
    [3, 10, 17, 24].map((date) => expense(day(year, month, date), 2_000, 'Coffee'));
  const expenses = [...coffee(12, 2025), ...coffee(1), ...coffee(2)];
  assert.deepEqual(findRepeats(expenses, months), []);
});

test('a month with 3 Expenses of the group counts, and the usual amount is their total', () => {
  const expenses = [12, 1, 2].flatMap((month) => {
    const year = month === 12 ? 2025 : 2026;
    return [
      expense(day(year, month, 1), 1_000, 'Tuition'),
      expense(day(year, month, 8), 1_000, 'Tuition'),
      expense(day(year, month, 15), 500, 'Tuition'),
    ];
  });
  assert.deepEqual(
    findRepeats(expenses, months).map((repeat) => [repeat.usualMinor, repeat.usualOffset]),
    [[2_500, 14]],
  );
});

test('a payment with its last part early in the next month is due on the day of that part', () => {
  const expenses = [
    [day(2025, 11, 25), day(2025, 12, 2)],
    [day(2025, 12, 25), day(2026, 1, 2)],
    [day(2026, 1, 25), day(2026, 2, 2)],
  ].flatMap(([first, last]) => [expense(first, 10_000, 'Rent'), expense(last, 5_000, 'Rent')]);
  assert.deepEqual(
    findRepeats(expenses, months).map((repeat) => [repeat.usualMinor, repeat.usualOffset]),
    [[15_000, 1]],
  );
});

test('a payment usually on the 1st, once paid on the 31st, counts for the month that it is nearest to', () => {
  const expenses = [day(2025, 11, 1), day(2025, 12, 31), day(2026, 2, 1)].map((date) =>
    expense(date, 50_000, 'Gym'),
  );
  assert.deepEqual(
    findRepeats(expenses, months).map((repeat) => [repeat.name, repeat.usualOffset]),
    [['Gym', 0]],
  );
});
