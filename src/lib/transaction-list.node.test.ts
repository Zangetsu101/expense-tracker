import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  dayLabel,
  listRow,
  type ListRow,
  markMatches,
  matchesSearch,
  type RowScope,
  rowTags,
  rowView,
  searchSections,
} from './transaction-list.ts';
import { utcDay as day } from '../test/days.ts';

const today = day(2026, 12, 8);
const now = new Date(2026, 11, 8, 15);
const cash = 1;
const card = 2;
const pace: RowScope = { face: 'pace', accountId: null };
const onePace: RowScope = { face: 'pace', accountId: cash };
const trend = (accountId: number): RowScope => ({ face: 'trend', accountId });
const plain: RowScope = { face: 'plain', accountId: null };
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
    transferAccountId: card,
    transferAccountName: 'Card',
    categoryName: null,
    parentCategoryName: null,
    categoryEmoji: null,
    ...patch,
  });
const reimbursement = (patch: Partial<ListRow> = {}) =>
  row({
    type: 'INCOME',
    amountMinor: 24000,
    categoryName: null,
    parentCategoryName: null,
    categoryEmoji: null,
    reimbursement: {
      expenseId: 9,
      expenseDate: today - 2,
      personName: 'Rafi',
      categoryPath: 'Food › Coffee',
    },
    ...patch,
  });

test('a row with a note leads with the note, then the Category and the Account', () => {
  assert.deepEqual(rowView(row({ note: ' Lunch with Rahim ' }), pace), {
    title: 'Lunch with Rahim',
    detail: 'Restaurants · Cash',
    amount: '−৳450.00',
    tone: 'normal',
    icon: { kind: 'category', text: '🍔' },
    excluded: false,
    tags: [],
  });
  assert.equal(rowView(row({ note: 'Lunch' }), trend(cash)).detail, 'Restaurants');
});

test('a row with no note leads with the Category, then the Account', () => {
  const view = rowView(row(), pace);
  assert.equal(view.title, 'Restaurants');
  assert.equal(view.detail, 'Cash');
  assert.equal(rowView(row(), onePace).detail, null, 'one Account does not repeat its name');
});

test('a row names only the child Category, not its parents', () => {
  const deep = row({ categoryPath: 'Food › Out › Restaurants' });
  assert.equal(rowView(deep, pace).title, 'Restaurants');
  assert.equal(rowView({ ...deep, categoryName: null }, pace).title, 'Restaurants');
});

test('a row with no Category is named by its type', () => {
  assert.equal(
    rowView(row({ categoryName: null, parentCategoryName: null }), pace).title,
    'Expense',
  );
  assert.equal(
    rowView(row({ type: 'INCOME', categoryName: null, parentCategoryName: null }), pace).title,
    'Income',
  );
});

test('a row with no emoji shows the first letter of its Category, not of its note', () => {
  const view = rowView(row({ categoryEmoji: null, categoryName: 'rent', note: 'May' }), pace);
  assert.deepEqual(view.icon, { kind: 'category', text: 'R' });
});

test('an excluded row is marked, and its amount is grey only on a Pace card', () => {
  const excluded = row({ excludeFromReport: 1 });
  assert.equal(rowView(excluded, pace).excluded, true);
  assert.equal(rowView(excluded, pace).tone, 'muted');
  assert.equal(rowView(excluded, pace).amount, '−৳450.00', 'the sign stays');
  assert.equal(rowView(excluded, trend(cash)).tone, 'normal');
  assert.equal(rowView(excluded, plain).tone, 'normal');
  assert.equal(rowView(row({ type: 'INCOME', excludeFromReport: 1 }), plain).tone, 'income');
});

test('a lending row names the person, is grey on Pace, and is not marked excluded', () => {
  const lent = row({
    lendingKind: 'LEND',
    personName: 'Rafi',
    note: 'Concert ticket',
    categoryName: null,
    parentCategoryName: null,
    categoryEmoji: null,
    excludeFromReport: 1,
  });
  const view = rowView(lent, pace);
  assert.equal(view.title, 'Lent to Rafi');
  assert.equal(view.detail, 'Cash · Concert ticket');
  assert.equal(view.tone, 'muted');
  assert.equal(view.excluded, false);
  assert.deepEqual(view.icon, { kind: 'category', text: 'L' });
  assert.equal(rowView(lent, onePace).detail, 'Concert ticket');
  assert.equal(rowView(lent, plain).tone, 'normal');
  const repaid = rowView(
    row({ type: 'INCOME', lendingKind: 'RECEIVE_REPAYMENT', personName: 'Rafi' }),
    plain,
  );
  assert.equal(repaid.title, 'Repayment from Rafi');
});

test('a split Expense shows what is still owed', () => {
  assert.equal(rowView(row({ owedMinor: 24000 }), pace).owed, '৳240.00 owed');
});

test('a reimbursement names the payer and the Expense it pays back', () => {
  assert.deepEqual(rowView(reimbursement(), pace), {
    title: 'Reimbursement from Rafi',
    detail: 'for Coffee · 6 Dec · Cash',
    amount: '+৳240.00',
    tone: 'income',
    icon: { kind: 'category', text: '↩' },
    excluded: false,
    tags: [],
  });
  assert.equal(rowView(reimbursement(), onePace).detail, 'for Coffee · 6 Dec');
});

test('a reimbursement of an excluded Expense is marked excluded and grey on Pace', () => {
  const view = rowView(reimbursement({ excludeFromReport: 1 }), pace);
  assert.equal(view.excluded, true);
  assert.equal(view.tone, 'muted');
  assert.equal(rowView(reimbursement({ excludeFromReport: 1 }), plain).tone, 'income');
});

test('a Transfer on All accounts shows its route and a grey amount with no sign', () => {
  assert.deepEqual(rowView(transfer(), pace), {
    title: 'Cash → Card',
    detail: 'Transfer',
    amount: '৳450.00',
    tone: 'muted',
    icon: { kind: 'transfer' },
    excluded: false,
    tags: [],
  });
  assert.equal(rowView(transfer({ note: 'Bill' }), plain).detail, 'Bill');
});

test('a Transfer on one Account says where the money went or came from', () => {
  const out = rowView(transfer(), trend(cash));
  assert.equal(out.title, 'To Card');
  assert.equal(out.amount, '−৳450.00');
  assert.equal(out.tone, 'normal');
  const incoming = rowView(transfer(), { face: 'plain', accountId: card });
  assert.equal(incoming.title, 'From Cash');
  assert.equal(incoming.amount, '+৳450.00');
  assert.equal(incoming.tone, 'income');
});

test('a two-Currency Transfer shows the other amount below', () => {
  const movement = transfer({
    amountMinor: 1220000,
    receivedAmountMinor: 10000,
    destinationCurrencyCode: 'USD',
  });
  assert.equal(rowView(movement, plain).amount, '৳12,200.00');
  assert.equal(rowView(movement, plain).otherAmount, '$100.00');
});

test('listRow gathers the reimbursement columns, and leaves them out for other rows', () => {
  const columns = {
    reimbursementExpenseId: null,
    reimbursementExpenseDate: null,
    reimbursementPerson: null,
    reimbursementCategoryPath: null,
    tags: null,
  };
  assert.deepEqual(listRow({ ...row(), ...columns }), row());
  assert.deepEqual(
    listRow({
      ...row({ type: 'INCOME' }),
      tags: null,
      reimbursementExpenseId: 9,
      reimbursementExpenseDate: today - 2,
      reimbursementPerson: null,
      reimbursementCategoryPath: 'Food',
    }),
    row({
      type: 'INCOME',
      reimbursement: {
        expenseId: 9,
        expenseDate: today - 2,
        personName: null,
        categoryPath: 'Food',
      },
    }),
  );
});

test('listRow reads the tag names, and leaves them out for a row with no tags', () => {
  const columns = {
    reimbursementExpenseId: null,
    reimbursementExpenseDate: null,
    reimbursementPerson: null,
    reimbursementCategoryPath: null,
  };
  assert.deepEqual(listRow({ ...row(), ...columns, tags: '["japan-trip","food"]' }), {
    ...row(),
    tags: ['japan-trip', 'food'],
  });
  assert.deepEqual(listRow({ ...row(), ...columns, tags: '[]' }), row());
});

test('a row view has the tags of the row', () => {
  assert.deepEqual(rowView(row({ tags: ['office'] }), plain).tags, ['office']);
  assert.deepEqual(rowView(row(), plain).tags, []);
  assert.deepEqual(rowView(transfer({ tags: ['move'] }), plain).tags, ['move']);
  assert.deepEqual(rowView(reimbursement({ tags: ['refund'] }), plain).tags, ['refund']);
});

test('a row shows at most 2 tags, then the count of the others', () => {
  assert.deepEqual(rowTags([], ''), { shown: [], more: 0 });
  assert.deepEqual(rowTags(['a', 'b'], ''), { shown: ['a', 'b'], more: 0 });
  assert.deepEqual(rowTags(['a', 'b', 'c', 'd', 'e'], ''), { shown: ['a', 'b'], more: 3 });
});

test('tags that match the search text or the tag filter come first', () => {
  const tags = ['office', 'reimbursable', 'acme-offsite', 'client', 'dinner'];
  assert.deepEqual(rowTags(tags, 'DIN'), { shown: ['dinner', 'office'], more: 3 });
  assert.deepEqual(rowTags(tags, '#cli'), { shown: ['client', 'office'], more: 3 });
  assert.deepEqual(rowTags(tags, '', 'client'), { shown: ['client', 'office'], more: 3 });
  assert.deepEqual(rowTags(tags, 'din', 'client'), { shown: ['client', 'dinner'], more: 3 });
});

test('a day header names the day and its weekday, with the year only for another year', () => {
  assert.equal(dayLabel(today, now), 'Today · Tue');
  assert.equal(dayLabel(today - 1, now), 'Yesterday · Mon');
  assert.equal(dayLabel(day(2026, 12, 4), now), '4 Dec · Fri');
  assert.equal(dayLabel(day(2025, 11, 14), now), '14 Nov 2025 · Fri');
});

test('search matches the note, the Category path, the Accounts and the people', () => {
  assert.ok(matchesSearch(row({ note: 'Lunch with RAHIM' }), ' rahim '));
  assert.ok(matchesSearch(row(), 'food'), 'the parent Category');
  assert.ok(matchesSearch(row({ categoryPath: 'Home › Bills › Power' }), 'bills'));
  assert.ok(matchesSearch(row(), 'cash'));
  assert.ok(matchesSearch(transfer(), 'card'));
  assert.ok(matchesSearch(row({ lendingKind: 'LEND', personName: 'Karim' }), 'kar'));
  assert.ok(matchesSearch(reimbursement(), 'coffee'));
  assert.ok(!matchesSearch(row(), 'bus'));
});

test('search matches the tag names, and text that starts with # matches them only', () => {
  const tagged = row({ note: 'office pens', tags: ['japan-trip'] });
  assert.ok(matchesSearch(tagged, 'JAPAN'));
  assert.ok(matchesSearch(tagged, '#japan'));
  assert.ok(matchesSearch(tagged, 'office'));
  assert.ok(!matchesSearch(tagged, '#office'), 'not the note');
  assert.ok(!matchesSearch(row({ note: '#japan' }), '#japan'), 'a row with no tags');
});

test('search sections are days with no totals, newest first, rows in order', () => {
  const sections = searchSections([
    row({ id: 1, date: today - 1 }),
    row({ id: 2 }),
    row({ id: 3, date: today - 1 }),
  ]);
  assert.deepEqual(
    sections.map((s) => [
      s.date,
      s.totals,
      s.data.map((item) => ('row' in item ? item.row.id : item.kind)),
    ]),
    [
      [today, [], [2]],
      [today - 1, [], [1, 3]],
    ],
  );
});

test('markMatches marks each match and keeps the case of the text', () => {
  assert.deepEqual(markMatches('Rahim and rahim', 'RAHIM'), [
    { text: 'Rahim', match: true },
    { text: ' and ', match: false },
    { text: 'rahim', match: true },
  ]);
  assert.deepEqual(markMatches('Lunch', ' '), [{ text: 'Lunch', match: false }]);
});
