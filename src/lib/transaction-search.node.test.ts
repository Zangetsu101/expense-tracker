import assert from 'node:assert/strict';
import { test } from 'node:test';
import { DatabaseSync } from 'node:sqlite';
import { registerHooks } from 'node:module';
import { addTransaction, type TestTransaction } from '../test/ledger-rows.ts';
import { expoQueries } from '../test/expo-queries.ts';
import { required } from '../test/required.ts';
import type { ListRecord } from './transaction-list.ts';
import type { SearchFilters } from './transaction-search.ts';
import { legsSchema } from './legs-schema.ts';

registerHooks({
  resolve(specifier, context, next) {
    if (specifier === './database') return next('./database.ts', context);
    if (specifier === 'expo-sqlite') return { url: 'test:sqlite', shortCircuit: true };
    return next(specifier, context);
  },
  load(url, context, next) {
    if (url === 'test:sqlite')
      return {
        format: 'module',
        source: 'export const openDatabaseAsync = async () => { throw Error("not used"); };',
        shortCircuit: true,
      };
    return next(url, context);
  },
});
const { searchStatement, searchTotals, validDate, parseAmountMinor } =
  await import('./transaction-search.ts');
const { transactionTitle } = await import('./transaction-format.ts');
const { listRow } = await import('./transaction-list.ts');
const { readTagCounts } = await import('./tag-store.ts');

const db = new DatabaseSync(':memory:');
db.exec(legsSchema);
db.exec(`INSERT INTO accounts (id, name, currencyCode) VALUES (1,'Cash','BDT'),(2,'Bank','BDT'),(3,'Dollar','USD');
INSERT INTO categories (id, name, type, parentId) VALUES (1,'Food','EXPENSE',NULL),(2,'Lunch','EXPENSE',1),(3,'Snacks','EXPENSE',2),(4,'Travel','EXPENSE',NULL),(5,'Food','INCOME',NULL),(6,'Refund','INCOME',5);`);
/** Runs a search on the database, and returns the rows as SQL reads them. */
function searchRows(
  database: DatabaseSync,
  patch: Partial<SearchFilters> = {},
  offset = 0,
  now?: Date,
) {
  const { sql, params } = searchStatement(
    { query: '', type: 'ALL', accountId: null, ...patch },
    offset,
    now,
  );
  return database.prepare(sql).all(...params) as ListRecord[];
}
const add = (
  id: number,
  type: TestTransaction['type'],
  amountMinor: number,
  date: number,
  note: string | null,
  accountId: number,
  transferAccountId: number | null,
  categoryId: number | null,
) =>
  addTransaction(db, {
    id,
    type,
    amountMinor,
    date,
    note,
    accountId,
    transferAccountId,
    categoryId,
  });
add(1, 'EXPENSE', 1200, 20000, 'coffee', 1, null, 1);
add(2, 'TRANSFER', 500, 20001, 'move', 1, 2, null);
add(3, 'INCOME', 800, 20002, 'bonus', 2, null, null);
add(4, 'EXPENSE', 100, 20000, '100%_literal', 2, null, null);
add(5, 'EXPENSE', 1200, 20003, 'hosting', 3, null, null);
const search = (patch: Partial<SearchFilters> = {}, offset = 0) =>
  searchRows(db, { month: '', ...patch }, offset).map((row) => row.id);

test('Search returns lending labels ahead of notes and categories while keeping ordinary rows', () => {
  db.exec("INSERT INTO people VALUES (1, 'Sam')");
  addTransaction(db, {
    id: 50,
    type: 'EXPENSE',
    amountMinor: 700,
    date: 20000,
    accountId: 1,
    lending: { personId: 1, kind: 'LEND' },
  });
  try {
    const rows = searchRows(db);
    const title = (id: number) => transactionTitle(required(rows.find((row) => row.id === id)));
    assert.equal(rows.length, 6);
    assert.equal(title(50), 'Lent to Sam');
    assert.equal(title(1), 'Food');
    assert.equal(title(3), 'Income');
  } finally {
    db.exec('DELETE FROM transactions WHERE id = 50; DELETE FROM people');
  }
});

test('searches notes, category and either account literally', () => {
  assert.deepEqual(search({ query: 'food' }), [1]);
  assert.deepEqual(search({ query: 'bank' }), [3, 2, 4]);
  assert.deepEqual(search({ query: '%_' }), [4]);
  assert.deepEqual(search({ query: "' OR 1=1 --" }), []);
});
test('combines type, account and month filters without dropping transfers', () => {
  assert.deepEqual(search({ type: 'TRANSFER', accountId: 2 }), [2]);
  assert.deepEqual(search({ type: 'EXPENSE', accountId: 1 }), [1]);
  assert.deepEqual(search({ month: '2020-10' }), []);
  assert.throws(() => search({ month: '2024-13' }), /Invalid month/);
});
test('orders deterministically for pagination', () => {
  assert.deepEqual(search(), [5, 3, 2, 4, 1]);
  assert.deepEqual(search({}, 2), [2, 4, 1]);
});

test('category, date presets and inclusive custom range combine with independent account', () => {
  assert.deepEqual(search({ categoryId: 1 }), [1]);
  assert.deepEqual(search({ categoryId: 1, accountId: 2 }), []);
  const now = new Date(20002 * 86400000);
  const run = (patch: Partial<SearchFilters>) => searchRows(db, patch, 0, now).map((row) => row.id);
  assert.deepEqual(run({ datePreset: 'TODAY' }), [3]);
  assert.deepEqual(run({ datePreset: 'LAST_7_DAYS' }), [3, 2, 4, 1]);
  assert.deepEqual(run({ datePreset: 'THIS_MONTH' }), [5, 3, 2, 4, 1]);
  const startDate = new Date(20000 * 86400000).toISOString().slice(0, 10);
  assert.deepEqual(run({ datePreset: 'CUSTOM', startDate, endDate: startDate }), [4, 1]);
  assert.throws(
    () => run({ datePreset: 'CUSTOM', startDate: '2024-02-30', endDate: startDate }),
    /valid dates/,
  );
  assert.throws(
    () => run({ datePreset: 'CUSTOM', startDate: '2025-01-02', endDate: '2025-01-01' }),
    /valid dates/,
  );
  assert.equal(validDate('2024-02-29'), true);
  assert.equal(validDate('2025-02-29'), false);
});

test('amount modes compare stored minor units across currencies without conversion', () => {
  assert.deepEqual(search({ amountMode: 'EQUAL', amount: '12.00' }), [5, 1]);
  assert.deepEqual(search({ amountMode: 'GREATER', amount: '8' }), [5, 1]);
  assert.deepEqual(search({ amountMode: 'LESS', amount: '5' }), [4]);
  assert.deepEqual(search({ amountMode: 'BETWEEN', amount: '5', maximum: '8' }), [3, 2]);
  assert.deepEqual(search({ amountMode: 'ANY', amount: 'not valid' }), [5, 3, 2, 4, 1]);
  assert.equal(parseAmountMinor('1,234.50'), 123450);
  assert.equal(parseAmountMinor('1.234'), null);
  assert.throws(() => search({ amountMode: 'BETWEEN', amount: '8', maximum: '5' }), /maximum/);
});

test('nested category filters include only same-type descendants; text finds ancestor names and paths', () => {
  add(6, 'EXPENSE', 200, 20004, '', 1, null, 2);
  add(7, 'EXPENSE', 300, 20005, '', 1, null, 3);
  add(8, 'EXPENSE', 400, 20006, '', 1, null, 4);
  add(9, 'INCOME', 500, 20007, '', 1, null, 6);
  assert.deepEqual(search({ categoryId: 1 }), [7, 6, 1]);
  assert.deepEqual(search({ categoryId: 2 }), [7, 6]);
  assert.deepEqual(search({ categoryId: 5 }), [9]);
  assert.deepEqual(search({ categoryId: 1, type: 'TRANSFER' }), []);
  assert.deepEqual(search({ query: 'food' }), [9, 7, 6, 1]);
  assert.deepEqual(search({ query: 'lunch' }), [7, 6]);
  assert.deepEqual(search({ query: 'travel' }), [8]);
  assert.deepEqual(
    searchRows(db, { categoryId: 2 }).map(({ categoryPath }) => categoryPath),
    ['Food › Lunch › Snacks', 'Food › Lunch'],
  );
  db.exec('DELETE FROM transactions WHERE id >= 6');
});

test('amount search respects currency prefix and literal text search', () => {
  assert.deepEqual(search({ query: '$12.00' }), [5]);
  assert.deepEqual(search({ query: '৳12' }), [1]);
  assert.deepEqual(search({ query: '12.00' }), [5, 1]);
});

test('signed numeric amounts match only their transaction direction', () => {
  assert.deepEqual(search({ query: '-12' }), [5, 1]);
  assert.deepEqual(search({ query: '−12.00' }), [5, 1]);
  assert.deepEqual(search({ query: '+8' }), [3]);
  assert.deepEqual(search({ query: '-8' }), []);
  assert.deepEqual(search({ query: '+5' }), []); // Transfers have no signed direction.
  assert.deepEqual(search({ query: '৳-12' }), [1]);
  assert.deepEqual(search({ query: '$-12' }), [5]);
  assert.deepEqual(search({ query: 'USD+8' }), []);
  assert.deepEqual(search({ query: 'BDT+8' }), [3]);
  assert.deepEqual(search({ query: '5' }), [2]);
});

/**
 * Returns a search over a new database that has an Expense that reports leave out, its
 * reimbursement, and a lending row.
 */
function searchReimbursedLedger() {
  const fresh = new DatabaseSync(':memory:');
  fresh.exec(legsSchema);
  fresh.exec(`INSERT INTO accounts (id, name, currencyCode) VALUES (1,'Cash','BDT'),(2,'Bank','BDT');
    INSERT INTO categories (id, name, type, parentId, iconKey) VALUES
      (1,'Food','EXPENSE',NULL,NULL),(2,'Lunch','EXPENSE',1,'🍔'),(3,'Snacks','EXPENSE',2,NULL);
    INSERT INTO people VALUES (1, 'Rafi'), (2, 'Sam');`);
  addTransaction(fresh, {
    id: 60,
    type: 'EXPENSE',
    amountMinor: 1000,
    date: 20010,
    accountId: 1,
    categoryId: 3,
    excludeFromReport: 1,
  });
  fresh.exec('INSERT INTO split_shares (expenseId, personId, amountMinor) VALUES (60, 1, 500)');
  addTransaction(fresh, {
    id: 61,
    type: 'INCOME',
    amountMinor: 200,
    date: 20011,
    accountId: 2,
    reimburses: { expenseId: 60, personId: 1 },
  });
  addTransaction(fresh, {
    id: 62,
    type: 'EXPENSE',
    amountMinor: 700,
    date: 20012,
    accountId: 1,
    lending: { personId: 2, kind: 'LEND' },
  });
  return (query: string) => searchRows(fresh, { query });
}

test('every search gives the columns of a list row', () => {
  const rows = searchReimbursedLedger()('');
  const expense = required(rows.find((row) => row.id === 60));
  assert.deepEqual(
    [expense.categoryPath, expense.categoryEmoji, expense.excludeFromReport, expense.owedMinor],
    ['Food › Lunch › Snacks', '🍔', 1, 300],
  );
  const payment = required(rows.find((row) => row.id === 61));
  assert.deepEqual(
    [
      payment.reimbursementExpenseId,
      payment.reimbursementExpenseDate,
      payment.reimbursementPerson,
      payment.reimbursementCategoryPath,
      payment.excludeFromReport,
    ],
    [60, 20010, 'Rafi', 'Food › Lunch › Snacks', 1],
    'a reimbursement of an excluded Expense is excluded',
  );
});

test('search matches the people and the Category of the reimbursed Expense, as Home does', () => {
  const search = searchReimbursedLedger();
  const ids = (query: string) => search(query).map((row) => row.id);
  assert.deepEqual(ids('rafi'), [61], 'the payer');
  assert.deepEqual(ids('sam'), [62], 'the person of a lending row');
  assert.deepEqual(ids('snacks'), [61, 60], 'the Category path of the reimbursed Expense');
});

/**
 * Returns a new database with tagged Transactions: three for #japan-trip in two Currencies,
 * one of them an Income and one a Transfer, and one for #office.
 */
function taggedLedger() {
  const fresh = new DatabaseSync(':memory:');
  fresh.exec(legsSchema);
  fresh.exec(`INSERT INTO accounts (id, name, currencyCode) VALUES (1,'Cash','BDT'),(2,'Card','USD');
    INSERT INTO categories (id, name, type, parentId) VALUES (1,'Travel','EXPENSE',NULL);
    INSERT INTO tags (id, name) VALUES (1,'japan-trip'),(2,'office'),(3,'reimbursable');`);
  const rows: TestTransaction[] = [
    { id: 1, type: 'EXPENSE', amountMinor: 1850, date: 20010, accountId: 1, note: 'ramen' },
    { id: 2, type: 'EXPENSE', amountMinor: 2500, date: 20012, accountId: 2, note: 'Suica' },
    { id: 3, type: 'INCOME', amountMinor: 1200, date: 20013, accountId: 1, note: 'Hotel refund' },
    { id: 4, type: 'TRANSFER', amountMinor: 900, date: 20014, accountId: 1, transferAccountId: 2 },
    { id: 5, type: 'EXPENSE', amountMinor: 720, date: 20011, accountId: 1, note: 'Lunch' },
    {
      id: 6,
      type: 'EXPENSE',
      amountMinor: 300,
      date: 20009,
      accountId: 1,
      note: 'Trip snacks',
      excludeFromReport: 1,
    },
    { id: 7, type: 'EXPENSE', amountMinor: 50, date: 20015, accountId: 1, note: 'office pens' },
  ];
  for (const row of rows) addTransaction(fresh, row);
  fresh.exec(`INSERT INTO transaction_tags (transactionId, tagId) VALUES
    (1,1),(2,1),(3,1),(4,1),(6,1),(5,2),(5,3);`);
  return fresh;
}

test('the text search also matches tag names', () => {
  const fresh = taggedLedger();
  const ids = (query: string) => searchRows(fresh, { query }).map((row) => row.id);
  assert.deepEqual(ids('japan'), [4, 3, 2, 1, 6]);
  assert.deepEqual(ids('reimb'), [5]);
  assert.deepEqual(ids('office'), [7, 5], 'the note or a tag');
});

test('text that starts with # matches tag names only', () => {
  const fresh = taggedLedger();
  const ids = (query: string) => searchRows(fresh, { query }).map((row) => row.id);
  assert.deepEqual(ids('#office'), [5], 'not the note "office pens"');
  assert.deepEqual(ids('#OFF'), [5]);
  assert.deepEqual(ids('#trip'), [4, 3, 2, 1, 6]);
  assert.deepEqual(ids('#18'), [], 'no amount match');
});

test('a tag filter keeps only the Transactions with that tag, and works with the text', () => {
  const fresh = taggedLedger();
  const ids = (patch: Partial<SearchFilters>) => searchRows(fresh, patch).map((row) => row.id);
  assert.deepEqual(ids({ tagId: 2 }), [5]);
  assert.deepEqual(ids({ tagId: 1, query: 'refund' }), [3]);
  assert.deepEqual(ids({ tagId: 2, query: 'reimb' }), [5], 'the filter and the text act as "and"');
  assert.deepEqual(ids({ tagId: 1, type: 'TRANSFER' }), [4]);
});

test('a list row has the names of its tags', () => {
  const fresh = taggedLedger();
  const rows = searchRows(fresh);
  const tags = (id: number) => listRow(required(rows.find((row) => row.id === id))).tags;
  assert.deepEqual(tags(5), ['office', 'reimbursable']);
  assert.deepEqual(tags(1), ['japan-trip']);
  assert.equal(tags(7), undefined, 'a row with no tags has no list');
});

test('the totals of a search count every result and sum the Expenses and Incomes in reports by Currency', async () => {
  const fresh = taggedLedger();
  fresh.exec("INSERT INTO people (id, name) VALUES (1, 'Rahim')");
  addTransaction(fresh, {
    id: 8,
    type: 'EXPENSE',
    amountMinor: 400,
    date: 20016,
    accountId: 1,
    lending: { personId: 1, kind: 'LEND' },
  });
  fresh.exec('INSERT INTO transaction_tags (transactionId, tagId) VALUES (8, 1)');
  const totals = (patch: Partial<SearchFilters>) =>
    searchTotals(expoQueries(fresh), { query: '', type: 'ALL', accountId: null, ...patch });
  assert.deepEqual(
    await totals({ tagId: 1 }),
    {
      count: 6,
      firstDate: 20009,
      lastDate: 20016,
      spent: [
        { currencyCode: 'BDT', amountMinor: 1850 },
        { currencyCode: 'USD', amountMinor: 2500 },
      ],
      received: [{ currencyCode: 'BDT', amountMinor: 1200 }],
    },
    'the count and the dates cover every result, but the sums leave out the excluded Expense and the loan',
  );
  assert.deepEqual(
    await totals({ tagId: 1, query: 'ramen' }),
    {
      count: 1,
      firstDate: 20010,
      lastDate: 20010,
      spent: [{ currencyCode: 'BDT', amountMinor: 1850 }],
      received: [],
    },
    'the totals follow the search text',
  );
  assert.deepEqual(
    await totals({ tagId: 1, query: 'snacks' }),
    { count: 1, firstDate: 20009, lastDate: 20009, spent: [], received: [] },
    'an excluded Expense alone gives no sum',
  );
  assert.deepEqual(await totals({ tagId: 99 }), {
    count: 0,
    firstDate: null,
    lastDate: null,
    spent: [],
    received: [],
  });
});

test('the tag counts put the most used tags first, then order by name', async () => {
  const fresh = taggedLedger();
  fresh.exec("INSERT INTO tags (id, name) VALUES (4, 'Unused'), (5, 'gift')");
  fresh.exec('INSERT INTO transaction_tags (transactionId, tagId) VALUES (7, 5)');
  assert.deepEqual(
    (await readTagCounts(expoQueries(fresh))).map(({ name, count }) => [name, count]),
    [
      ['japan-trip', 5],
      ['gift', 1],
      ['office', 1],
      ['reimbursable', 1],
      ['Unused', 0],
    ],
  );
});
