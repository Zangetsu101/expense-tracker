import assert from 'node:assert/strict';
import { test } from 'node:test';
import { suggestAmounts, type AmountSuggestion } from './amount-suggestions.ts';
import type { CategoryEvidence } from './category-prediction.ts';

const day = 1000;
const row = (
  amountMinor: number,
  categoryId: number,
  note: string | null = null,
  extra: Partial<CategoryEvidence> = {},
): CategoryEvidence => ({
  categoryId,
  accountId: 1,
  amountMinor,
  day,
  note,
  ...extra,
});

test('a typed prefix offers the past amount that it completes', () => {
  assert.deepEqual(suggestAmounts([row(450004, 2)], '45', 1, day), [
    { kind: 'completion', amountMinor: 450004, categoryId: 2, note: '', accountId: 1 },
  ]);
});

test('a typed amount that equals a past amount keeps the typed amount', () => {
  assert.deepEqual(suggestAmounts([row(15000, 3)], '150', 1, day), [
    { kind: 'match', amountMinor: 15000, categoryId: 3, note: '', accountId: 1 },
  ]);
});

test('a past amount within 10% of the typed amount keeps the typed amount', () => {
  const history = [row(285000, 4), row(330000, 5)];
  assert.deepEqual(suggestAmounts(history, '2885', 1, day), [
    { kind: 'match', amountMinor: 288500, categoryId: 4, note: '', accountId: 1 },
  ]);
});

test('suggestions group by Category and repeated note; a one-off note joins the note-less group', () => {
  const history = [
    row(20000, 6, 'Office canteen'),
    row(20000, 6, ' Office canteen '),
    row(20000, 6, 'With Sarah'),
    row(20000, 6),
    row(20000, 6, ''),
  ];
  assert.deepEqual(suggestAmounts(history, '200', 1, day), [
    { kind: 'match', amountMinor: 20000, categoryId: 6, note: '', accountId: 1 },
    { kind: 'match', amountMinor: 20000, categoryId: 6, note: 'Office canteen', accountId: 1 },
  ]);
});

const categoryOrder = (suggestions: AmountSuggestion[]) =>
  suggestions.map((item) => item.categoryId);

test('one score ranks exact, completion and nearby matches, so a habit can come first', () => {
  const exact = row(15000, 1);
  const completion = row(15050, 2);
  assert.deepEqual(categoryOrder(suggestAmounts([exact, completion], '150', 1, day)), [1, 2]);
  assert.deepEqual(
    categoryOrder(suggestAmounts([exact, completion, completion], '150', 1, day)),
    [1, 2],
  );
  assert.deepEqual(
    categoryOrder(suggestAmounts([exact, completion, completion, completion], '150', 1, day)),
    [2, 1],
  );
  assert.deepEqual(
    categoryOrder(suggestAmounts([row(10500, 1), row(10200, 2)], '100', 1, day)),
    [2, 1],
  );
  // 100.50 completes 100. A past 101 is 1% away, so it weighs a little more than a completion.
  assert.deepEqual(
    categoryOrder(suggestAmounts([row(10050, 1), row(10100, 2)], '100', 1, day)),
    [2, 1],
  );
});

test('history from the same Account and recent history weigh more', () => {
  const history = [
    row(10000, 1, null, { accountId: 2 }),
    row(10000, 2, null, { day: day - 180 }),
    row(10000, 3),
  ];
  assert.deepEqual(categoryOrder(suggestAmounts(history, '100', 1, day)), [3, 1, 2]);
});

test('no suggestions without a positive typed number or while a calculation is open', () => {
  const history = [row(15000, 1), row(150, 2)];
  for (const amount of ['', '0', '.', '0.00', '15+', '150−5', '15×2', '15÷3', '-150.00'])
    assert.deepEqual(suggestAmounts(history, amount, 1, day), [], amount);
});

test('an equals result has two decimals, so it offers exact and nearby matches but no completions', () => {
  const history = [row(14500, 1), row(14000, 2), row(145000, 3)];
  assert.deepEqual(categoryOrder(suggestAmounts(history, '145.00', 1, day)), [1, 2]);
});

test('history after the chosen day does not count', () => {
  assert.deepEqual(suggestAmounts([row(15000, 1, null, { day: day + 1 })], '150', 1, day), []);
});

test('at most five suggestions, best first', () => {
  const history = [1, 2, 3, 4, 5, 6].flatMap((categoryId) =>
    Array.from({ length: categoryId }, () => row(15000, categoryId)),
  );
  assert.deepEqual(categoryOrder(suggestAmounts(history, '150', 1, day)), [6, 5, 4, 3, 2]);
});

test('a typed decimal point completes past amounts with a fractional part', () => {
  assert.deepEqual(suggestAmounts([row(1250, 1)], '12.', 1, day), [
    { kind: 'completion', amountMinor: 1250, categoryId: 1, note: '', accountId: 1 },
  ]);
});

test('a card has the Account where the habit has the most weight', () => {
  const shop = (accountId: number) => row(150000, 7, 'Shwapno', { accountId });
  const history = [shop(1), shop(2), shop(2), shop(2), row(20000, 8, null, { accountId: 3 })];
  assert.deepEqual(suggestAmounts(history, '1500', 1, day), [
    { kind: 'match', amountMinor: 150000, categoryId: 7, note: 'Shwapno', accountId: 2 },
  ]);
  assert.deepEqual(suggestAmounts(history, '200', 1, day), [
    { kind: 'match', amountMinor: 20000, categoryId: 8, note: '', accountId: 3 },
  ]);
});

test('the open Account counts twice, so it keeps a close split', () => {
  const lunch = (accountId: number) => row(20000, 8, null, { accountId });
  assert.deepEqual(
    suggestAmounts([lunch(1), lunch(2), lunch(2)], '200', 1, day).map((item) => item.accountId),
    [1],
  );
  assert.deepEqual(
    suggestAmounts([lunch(1), lunch(2), lunch(2), lunch(2)], '200', 1, day).map(
      (item) => item.accountId,
    ),
    [2],
  );
});
