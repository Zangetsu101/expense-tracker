import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { registerHooks } from 'node:module';
import { DatabaseSync, type SQLInputValue } from 'node:sqlite';
import { test } from 'node:test';
import { decodeV1 } from '../test/decode-v1.ts';
import { required } from '../test/required.ts';
import { expoQueries, type ExpoQueries } from '../test/expo-queries.ts';
import { resolveSource } from '../test/node-source-resolve.ts';
import { type AccountKind, emptyCardSettings } from './account-kind.ts';
import type { AccountInput } from './accounts.ts';
import type { BackupV1 } from './backup-v1.ts';
import type { BackupV2 } from './backup-v2.ts';
import type { Backup, LegsBackup } from './backup.ts';

type BackupTestDb = ExpoQueries & {
  withExclusiveTransactionAsync(task: (tx: BackupTestDb) => Promise<void>): Promise<void>;
};

const sql = new DatabaseSync(':memory:');
const adapter: BackupTestDb = {
  ...expoQueries(sql),
  async withExclusiveTransactionAsync(task) {
    sql.exec('SAVEPOINT backup_test');
    try {
      await task(adapter);
      sql.exec('RELEASE backup_test');
    } catch (error) {
      sql.exec('ROLLBACK TO backup_test; RELEASE backup_test');
      throw error;
    }
  },
};
registerHooks({
  resolve: resolveSource({
    'expo-sqlite': 'test:sqlite',
    'expo-document-picker': 'test:picker',
    'expo-file-system/legacy': 'test:legacy',
    'expo-file-system': 'test:file',
    'expo-sharing': 'test:sharing',
  }),
  load(url, context, nextLoad) {
    if (url === 'test:sqlite')
      return {
        format: 'module',
        source: 'export const openDatabaseAsync = async () => globalThis.__backupDb;',
        shortCircuit: true,
      };
    if (url === 'test:sharing')
      return {
        format: 'module',
        source: 'export const isAvailableAsync = async () => true, shareAsync = async () => {};',
        shortCircuit: true,
      };
    if (url === 'test:picker')
      return {
        format: 'module',
        source: 'export const getDocumentAsync = async () => ({ canceled: true });',
        shortCircuit: true,
      };
    if (url === 'test:legacy')
      return {
        format: 'module',
        source:
          'export const StorageAccessFramework = {}; export const writeAsStringAsync = async () => {};',
        shortCircuit: true,
      };
    if (url === 'test:file')
      return {
        format: 'module',
        source: 'export class File {}',
        shortCircuit: true,
      };
    return nextLoad(url, context);
  },
});
Object.assign(globalThis, { __backupDb: adapter });
const { database } = await import('./database.ts');
const { backupStore } = await import('./backup-adapter.ts');
const { encodeBackup, restoreBackup } = await import('./backup.ts');
const { addTransaction } = await import('../test/ledger-rows.ts');
await database();

// Leg ids and Write-off ids are not stable across a restore, so the state leaves them out.
const tables = {
  accounts: 'SELECT * FROM accounts ORDER BY id',
  categories: 'SELECT * FROM categories ORDER BY id',
  transactions: "SELECT * FROM transactions WHERE kind <> 'WRITE_OFF' ORDER BY id",
  legs: `SELECT l.transactionId, l.accountId, l.personId, l.currencyCode, l.amountMinor FROM legs l
    JOIN transactions t ON t.id = l.transactionId WHERE t.kind <> 'WRITE_OFF'
    ORDER BY l.transactionId, l.accountId, l.personId`,
  lineItems: 'SELECT * FROM line_items ORDER BY id',
  tags: 'SELECT * FROM tags ORDER BY id',
  transactionTags: 'SELECT * FROM transaction_tags ORDER BY transactionId, tagId',
  settings: 'SELECT * FROM app_settings ORDER BY key',
  people: 'SELECT * FROM people ORDER BY id',
  splitShares: 'SELECT * FROM split_shares ORDER BY expenseId, personId',
  reimbursements: 'SELECT * FROM reimbursements ORDER BY transactionId',
  creditCards: 'SELECT * FROM credit_cards ORDER BY accountId',
};
function state() {
  return Object.fromEntries(
    Object.entries(tables).map(([name, query]) => [
      name,
      sql
        .prepare(query)
        .all()
        .map((row) => ({ ...row })),
    ]),
  );
}
function insert(query: string, ...values: SQLInputValue[]) {
  sql.prepare(query).run(...values);
}
/** Restores the JSON text as the app does: decode, confirm, then replace. */
function restoreText(text: string) {
  return restoreBackup(
    backupStore,
    {
      pickJsonDocument: async () => ({ uri: 'content://synthetic-backup', name: 'saved.json' }),
      readText: async () => text,
    },
    async () => true,
  );
}
const replaceDocument = (data: Backup) => restoreText(JSON.stringify(data));
/** The parsed JSON that the export writes. */
const exported = async (): Promise<LegsBackup> =>
  JSON.parse(encodeBackup(await backupStore.snapshot()));
const legsOf = (backup: LegsBackup, transactionId: number) =>
  backup.legs.filter((leg) => leg.transactionId === transactionId);
/** A v1 file with one Account, one Category and one Expense. */
const fixture = () =>
  decodeV1(readFileSync(new URL('../../scripts/fixtures/backup-v1.json', import.meta.url), 'utf8'));

test('SQLite snapshot and replace retain Accounts, Categories, Transfers, tags, Line Items and settings', async () => {
  insert(
    "INSERT INTO accounts (id, name, currencyCode, openingBalanceMinor) VALUES (10, 'Wallet', 'BDT', 12000)",
  );
  insert("INSERT INTO accounts (id, name, currencyCode) VALUES (11, 'Bank', 'BDT')");
  insert("INSERT INTO categories (id, name, type, iconKey) VALUES (20, 'Food', 'EXPENSE', 'food')");
  insert("INSERT INTO categories (id, name, type, parentId) VALUES (21, 'Lunch', 'EXPENSE', 20)");
  addTransaction(sql, {
    id: 30,
    type: 'TRANSFER',
    amountMinor: 500,
    date: 20120,
    accountId: 10,
    transferAccountId: 11,
  });
  addTransaction(sql, {
    id: 31,
    type: 'EXPENSE',
    amountMinor: 275,
    date: 20121,
    accountId: 10,
    categoryId: 21,
    note: 'synthetic lunch',
    excludeFromReport: 1,
  });
  addTransaction(sql, { id: 32, type: 'INCOME', amountMinor: 275, date: 20121, accountId: 11 });
  insert(
    "INSERT INTO line_items (id, transactionId, name, amountMinor, quantity) VALUES (40, 31, 'Rice', 275, 2.5)",
  );
  insert("INSERT INTO tags (id, name) VALUES (50, 'sample')");
  insert('INSERT INTO transaction_tags (transactionId, tagId) VALUES (31, 50)');
  insert("INSERT OR REPLACE INTO app_settings (key, value) VALUES ('favoriteAccountId', '10')");
  insert(
    "INSERT OR REPLACE INTO app_settings (key, value) VALUES ('displayRate', ?)",
    JSON.stringify({ base: 'BDT', quote: 'USD', rate: 0.01 }),
  );
  const original = await exported();
  assert.equal(original.schemaVersion, 2);
  assert.equal(required(original.categories.find((row) => row.id === 21)).parentId, 20);
  assert.equal(
    required(original.transactions.find((row) => row.id === 31)).excludeFromReport,
    true,
  );
  assert.deepEqual(
    original.transactions.find((row) => row.id === 30),
    {
      id: 30,
      kind: 'TRANSFER',
      direction: null,
      date: 20120,
      categoryId: null,
      note: null,
      excludeFromReport: false,
    },
  );
  assert.deepEqual(
    legsOf(original, 30),
    [
      { transactionId: 30, accountId: 10, personId: null, currencyCode: 'BDT', amountMinor: -500 },
      { transactionId: 30, accountId: 11, personId: null, currencyCode: 'BDT', amountMinor: 500 },
    ],
    'the Legs come in the order that the app reads them in',
  );
  assert.deepEqual(original.settings, {
    favoriteAccountId: 10,
    displayRate: { base: 'BDT', quote: 'USD', rate: 0.01 },
  });
  const before = state();
  addTransaction(sql, { id: 99, type: 'EXPENSE', amountMinor: 1, date: 20122, accountId: 10 });
  await replaceDocument(original);
  assert.deepEqual(state(), before);
  assert.deepEqual(await exported(), original);
});

test('lending links, write-offs and people survive restore', async () => {
  const lending = await import('./lending.ts');
  const person = await lending.createPerson('Synthetic person');
  const lent = await lending.saveLendingEntry({
    personId: person.id,
    kind: 'LEND',
    amountMinor: 1000,
    date: 20149,
    accountId: 10,
    note: 'synthetic lending',
  });
  assert.equal(lent.status, 'saved');
  const writeOff = await lending.saveLendingEntry({
    personId: person.id,
    kind: 'WRITE_OFF_LENT',
    amountMinor: 100,
    date: 20150,
    currencyCode: 'BDT',
    note: 'synthetic waiver',
  });
  assert.equal(writeOff.status, 'saved');
  const { loadEditableTransaction, saveTransactionEdit } = await import('./transaction-edit.ts');
  await saveTransactionEdit(required(await loadEditableTransaction(lent.id)), {
    note: 'edited principal note',
    excludeFromReport: false,
    tagText: '',
  });
  const original = await exported();
  const row = (id: number) => required(original.transactions.find((item) => item.id === id));
  assert.deepEqual(
    [row(lent.id), row(writeOff.id)].map(({ kind, direction, note }) => [kind, direction, note]),
    [
      ['LENDING', 'LENT', 'edited principal note'],
      ['WRITE_OFF', 'LENT', 'synthetic waiver'],
    ],
  );
  assert.deepEqual(legsOf(original, writeOff.id), [
    {
      transactionId: writeOff.id,
      accountId: null,
      personId: person.id,
      currencyCode: 'BDT',
      amountMinor: -100,
    },
  ]);
  assert.deepEqual(original.people, [person]);
  const before = state();
  await replaceDocument(original);
  assert.deepEqual(state(), before);
  assert.deepEqual(await exported(), original, 'a Write-off keeps its id');
  assert.equal((await lending.listLendingEntries(person.id)).length, 2);
  assert.equal((await lending.listLendingTotals(person.id))[0].outstandingMinor, 900);
});

test('native v1 fixture restores into SQLite and drops the MoneyLover data', async () => {
  const native = readFileSync(
    new URL('../../scripts/fixtures/native-shaped-backup-v1.json', import.meta.url),
    'utf8',
  );
  const data = decodeV1(native);
  assert.equal(data.moneyLoverImportRows, undefined);
  await replaceDocument(data);
  const bdt = { personId: null, currencyCode: 'BDT' };
  const usd = { personId: null, currencyCode: 'USD' };
  // The legs model has no source and no transfer candidates (ADR 0012), and it keeps the
  // received amount of every Transfer between Currencies (ADR 0013).
  assert.deepEqual(await exported(), {
    schemaVersion: 2,
    accounts: [
      { id: 1, name: 'Cash', currencyCode: 'BDT', openingBalanceMinor: 5000 },
      { id: 2, name: 'Bank USD', currencyCode: 'USD', openingBalanceMinor: 0 },
    ],
    creditCards: [],
    categories: [
      { id: 10, name: 'Food', type: 'EXPENSE', parentId: null, iconKey: null },
      { id: 11, name: 'Groceries', type: 'EXPENSE', parentId: 10, iconKey: 'cart' },
      { id: 12, name: 'Salary', type: 'INCOME', parentId: null, iconKey: null },
    ],
    people: [],
    tags: [
      { id: 300, name: 'work' },
      { id: 301, name: 'reimbursable' },
    ],
    transactions: [
      {
        id: 100,
        kind: 'EXPENSE',
        direction: null,
        date: 20000,
        categoryId: 11,
        note: 'lunch, with a comma',
        excludeFromReport: false,
      },
      {
        id: 101,
        kind: 'TRANSFER',
        direction: null,
        date: 20001,
        categoryId: null,
        note: null,
        excludeFromReport: false,
      },
      {
        id: 102,
        kind: 'INCOME',
        direction: null,
        date: 20002,
        categoryId: 12,
        note: null,
        excludeFromReport: true,
      },
    ],
    legs: [
      { transactionId: 100, accountId: 1, ...bdt, amountMinor: -1299 },
      { transactionId: 101, accountId: 1, ...bdt, amountMinor: -100000 },
      { transactionId: 101, accountId: 2, ...usd, amountMinor: 100000 },
      { transactionId: 102, accountId: 2, ...usd, amountMinor: 500000 },
    ],
    lineItems: [{ id: 200, transactionId: 100, name: 'Sandwich', amountMinor: 999, quantity: 2 }],
    transactionTags: [
      { transactionId: 100, tagId: 300 },
      { transactionId: 102, tagId: 301 },
    ],
    splitShares: [],
    reimbursements: [],
    settings: { favoriteAccountId: 1, displayRate: { base: 'USD', quote: 'BDT', rate: 120 } },
  });
});

test('failed SQLite replacement rolls back every table including settings', async () => {
  const before = state();
  const data = await backupStore.snapshot();
  data.accounts.push({ id: 999, name: 'New', currencyCode: 'BDT', openingBalanceMinor: 0 });
  data.settings.displayRate = null;
  sql.exec(
    "CREATE TRIGGER fail_backup BEFORE INSERT ON line_items BEGIN SELECT RAISE(ABORT, 'forced backup failure'); END",
  );
  try {
    await assert.rejects(backupStore.replace(data), /forced backup failure/);
    assert.deepEqual(state(), before);
  } finally {
    sql.exec('DROP TRIGGER fail_backup');
  }
});

test('a v1 restore rejects rows that break the legs model and changes nothing', async () => {
  const before = state();
  const data = fixture();
  data.transactions.push({
    id: 998,
    type: 'EXPENSE',
    amountMinor: 1,
    dateEpochDay: 20000,
    accountId: 4040,
    transferAccountId: null,
    categoryId: null,
    note: null,
    excludeFromReport: false,
    source: 'MANUAL',
  });
  await assert.rejects(
    backupStore.replace(data),
    /Row 998 of transactions needs Account 4040, which does not exist/,
  );
  assert.deepEqual(state(), before);
});

type LendingEntry = NonNullable<BackupV1['lendingEntries']>[number];
const writeOff = (id: number, amountMinor = 100): LendingEntry => ({
  id,
  personId: 1,
  kind: 'WRITE_OFF_LENT',
  transactionId: null,
  currencyCode: 'BDT',
  amountMinor,
  dateEpochDay: 20722,
  note: null,
});

test('a restore leaves out rows of a deleted Transaction and repairs missing Categories', async () => {
  // Old phones deleted on a connection with foreign keys off, so old backups can have these.
  const data = fixture();
  data.categories.push({
    id: 2,
    name: 'Orphan',
    type: 'EXPENSE',
    parentId: 99,
    iconKey: null,
    needsReview: false,
  });
  data.transactions[0].categoryId = 98;
  data.tags = [{ id: 5, name: 'old' }];
  // Transaction 2 was deleted. The Write-off gets id 2, but it must not get these rows.
  data.transactionTags = [
    { transactionId: 1, tagId: 5 },
    { transactionId: 2, tagId: 5 },
  ];
  data.lineItems = [{ id: 7, transactionId: 2, name: 'left', amountMinor: 1, quantity: null }];
  data.people = [{ id: 1, name: 'Ali' }];
  data.lendingEntries = [writeOff(4)];
  await replaceDocument(data);
  const restored = await exported();
  assert.deepEqual(
    restored.transactions.map(({ id, kind }) => [id, kind]),
    [
      [1, 'EXPENSE'],
      [2, 'WRITE_OFF'],
    ],
  );
  assert.deepEqual(restored.lineItems, []);
  assert.deepEqual(restored.transactionTags, [{ transactionId: 1, tagId: 5 }]);
  assert.equal(required(restored.categories.find((row) => row.id === 2)).parentId, null);
  assert.equal(restored.transactions[0].categoryId, null);
});

test('a restore of a raw file deletes each kind of row that a delete left behind', async () => {
  // A clean backup with an Expense, a split share, a reimbursement and a card.
  const clean = fixture();
  clean.accounts.push({
    id: 2,
    name: 'Card',
    currencyCode: 'BDT',
    openingBalanceMinor: 0,
    isFavorite: false,
  });
  clean.transactions.push({
    ...clean.transactions[0],
    id: 2,
    type: 'INCOME',
    categoryId: null,
    dateEpochDay: clean.transactions[0].dateEpochDay + 1,
  });
  clean.people = [{ id: 1, name: 'Ali' }];
  clean.splitShares = [{ expenseId: 1, personId: 1, amountMinor: 500 }];
  clean.reimbursements = [{ transactionId: 2, expenseId: 1, personId: 1 }];
  clean.creditCards = [{ accountId: 2, parentAccountId: 1, statementDay: null, dueDay: null }];
  clean.lendingEntries = [];
  clean.moneyLoverImportRows = [];
  await restoreText(JSON.stringify(clean));
  const expected = await backupStore.snapshot();

  // Transaction 9 and Account 9 were deleted. Each row below points to one of them.
  const orphans = {
    moneyLoverImportRows: [{ rowKey: 'gone', transactionId: 9 }],
    lendingEntries: [
      {
        id: 1,
        personId: 1,
        kind: 'LEND',
        transactionId: 9,
        currencyCode: 'BDT',
        amountMinor: 1,
        dateEpochDay: 1,
        note: null,
      },
    ],
    splitShares: [...clean.splitShares, { expenseId: 9, personId: 1, amountMinor: 1 }],
    reimbursements: [
      ...clean.reimbursements,
      { transactionId: 9, expenseId: 1, personId: null },
      { transactionId: 1, expenseId: 9, personId: null },
    ],
    creditCards: [
      ...clean.creditCards,
      { accountId: 9, parentAccountId: 1, statementDay: null, dueDay: null },
    ],
  };
  for (const [key, rows] of Object.entries(orphans)) {
    await restoreText(JSON.stringify(fixture()));
    assert.equal(await restoreText(JSON.stringify({ ...clean, [key]: rows })), true, key);
    assert.deepEqual(await backupStore.snapshot(), expected, key);
  }

  // A reimbursement whose split share was deleted goes with the share.
  await restoreText(JSON.stringify({ ...clean, splitShares: [] }));
  const withoutShare = await backupStore.snapshot();
  assert.deepEqual(withoutShare.reimbursements, []);
  // A missing card parent becomes no parent, as SET NULL would do.
  await restoreText(
    JSON.stringify({ ...clean, creditCards: [{ ...clean.creditCards[0], parentAccountId: 9 }] }),
  );
  assert.equal((await backupStore.snapshot()).creditCards[0].parentAccountId, null);
});

test('a raw file with a received amount on an Expense restores without it', async () => {
  const data = fixture();
  data.transactions[0].receivedAmountMinor = 50;
  assert.equal(await restoreText(JSON.stringify(data)), true);
  assert.deepEqual((await exported()).legs, [
    { transactionId: 1, accountId: 1, personId: null, currencyCode: 'BDT', amountMinor: -1234 },
  ]);
});

test('a raw file with a Transfer from a missing Account stops and names the row', async () => {
  await restoreText(JSON.stringify(fixture()));
  const before = state();
  const data = fixture();
  data.transactions[0] = {
    ...data.transactions[0],
    type: 'TRANSFER',
    categoryId: null,
    accountId: 8,
    transferAccountId: 9,
    receivedAmountMinor: 100,
  };
  await assert.rejects(restoreText(JSON.stringify(data)), /Row 1 of transactions needs Account 8/);
  assert.deepEqual(state(), before);
});

test('a raw file with a Transfer to a missing Account stops and names the row', async () => {
  await restoreText(JSON.stringify(fixture()));
  const before = state();
  const data = fixture();
  data.accounts.push({
    id: 2,
    name: 'USD',
    currencyCode: 'USD',
    openingBalanceMinor: 0,
    isFavorite: false,
  });
  data.transactions[0] = {
    ...data.transactions[0],
    type: 'TRANSFER',
    categoryId: null,
    transferAccountId: 9,
    receivedAmountMinor: 100,
  };
  await assert.rejects(
    restoreText(JSON.stringify(data)),
    /Row 1 of transactions needs destination Account 9/,
  );
  assert.deepEqual(state(), before);
});

test('a file that names a missing person stops before any change', async () => {
  await restoreText(JSON.stringify(fixture()));
  const before = state();
  const data = fixture();
  data.people = [{ id: 1, name: 'Ali' }];
  data.lendingEntries = [writeOff(1)];
  data.lendingEntries[0].personId = 7;
  await assert.rejects(
    restoreText(JSON.stringify(data)),
    /Row 1 of lending_entries needs person 7, which does not exist/,
  );
  assert.deepEqual(state(), before);
});

test('a restore makes one tag of tags whose names differ only by case', async () => {
  // The old schema compared tag names by case, so an old backup can have both.
  const data = fixture();
  data.tags = [
    { id: 5, name: 'Trip' },
    { id: 6, name: 'trip' },
  ];
  data.transactionTags = [
    { transactionId: 1, tagId: 5 },
    { transactionId: 1, tagId: 6 },
  ];
  await replaceDocument(data);
  const restored = await backupStore.snapshot();
  assert.deepEqual(
    restored.tags.map((tag) => ({ ...tag })),
    [{ id: 5, name: 'Trip' }],
  );
  assert.deepEqual(
    restored.transactionTags.map((link) => ({ ...link })),
    [{ transactionId: 1, tagId: 5 }],
  );
});

test('a restore refuses a Write-off id above the safe integer range and changes nothing', async () => {
  const data = fixture();
  data.transactions[0].id = Number.MAX_SAFE_INTEGER - 1;
  data.people = [{ id: 1, name: 'Ali' }];
  // A large lending entry id does not matter: Write-offs get the next ids in order.
  data.lendingEntries = [writeOff(Number.MAX_SAFE_INTEGER, 100)];
  await replaceDocument(data);
  assert.equal((await backupStore.snapshot()).transactions[1].id, Number.MAX_SAFE_INTEGER);
  await replaceDocument(fixture());
  const restoredOnce = state();
  data.lendingEntries.push(writeOff(1, 50));
  await assert.rejects(replaceDocument(data), /Transaction id that is too large/);
  assert.deepEqual(state(), restoredOnce);
});

test('snapshot reads every table in one transaction and restore preserves device-local scheduling', async () => {
  const schedule = JSON.stringify({
    status: 'connected',
    interval: 'weekly',
    account: { email: 'private@example.com', photoUrl: null },
  });
  await adapter.runAsync(
    "INSERT OR REPLACE INTO app_settings (key, value) VALUES ('driveBackups', ?)",
    [schedule],
  );
  // Each query of the adapter prepares a statement, so this checks every snapshot read.
  const prepare = sql.prepare;
  sql.prepare = (...args) => {
    assert.equal(sql.isTransaction, true, 'snapshot read must share the database transaction');
    return prepare.apply(sql, args);
  };
  const snapshot = await backupStore.snapshot().finally(() => {
    sql.prepare = prepare;
  });
  assert.ok(!encodeBackup(snapshot).includes('private@example.com'));
  await backupStore.replace(snapshot);
  assert.equal(
    required(
      await adapter.getFirstAsync<{ value: string }>(
        "SELECT value FROM app_settings WHERE key = 'driveBackups'",
      ),
    ).value,
    schedule,
  );
});

test('credit-card settings and parent links survive backup; v1 files without cards clear them', async () => {
  const original = await exported();
  const parent = original.accounts[0];
  const cardId = Math.max(...original.accounts.map((a) => a.id)) + 1;
  original.accounts.push({
    id: cardId,
    name: 'Backup card',
    currencyCode: parent.currencyCode,
    openingBalanceMinor: -1200,
  });
  original.creditCards = [
    { accountId: cardId, parentAccountId: parent.id, statementDay: 31, dueDay: 5 },
  ];
  await replaceDocument(original);
  const restored = await exported();
  assert.deepEqual(restored.creditCards, original.creditCards);
  assert.equal(required(restored.accounts.find((a) => a.id === cardId)).openingBalanceMinor, -1200);
  const before = state();
  const card = required(original.creditCards[0]);
  const cases: [LegsBackup['creditCards'], RegExp][] = [
    [[{ ...card, parentAccountId: cardId }], /accountId != parentAccountId/],
    [[{ ...card, statementDay: 32 }], /statementDay BETWEEN 1 AND 31/],
    [[{ ...card, accountId: 99999 }], /"table":"credit_cards"/],
    [[card, card], /Duplicate backup creditCards row 2/],
  ];
  for (const [creditCards, error] of cases) {
    await assert.rejects(replaceDocument({ ...original, creditCards }), error);
    assert.deepEqual(state(), before);
  }
  const v1 = fixture();
  assert.equal(v1.creditCards, undefined);
  await replaceDocument(v1);
  assert.deepEqual((await exported()).creditCards, []);
});

test('received amounts and a cross-Currency card parent survive JSON backup and replacement; old backups still restore', async () => {
  const data = fixture();
  data.accounts.push({
    id: 2,
    name: 'USD card',
    currencyCode: 'USD',
    openingBalanceMinor: -20000,
    isFavorite: false,
  });
  data.transactions = [
    {
      ...data.transactions[0],
      type: 'TRANSFER',
      amountMinor: 1220000,
      receivedAmountMinor: 10000,
      transferAccountId: 2,
      categoryId: null,
    },
  ];
  data.creditCards = [{ accountId: 2, parentAccountId: 1, statementDay: null, dueDay: null }];
  await replaceDocument(data);
  const saved = await exported();
  assert.deepEqual(
    legsOf(saved, 1).map((leg) => leg.amountMinor),
    [-1220000, 10000],
  );
  assert.equal(saved.creditCards[0].parentAccountId, 1);
  const { accountBalances } = await import('./reports.ts');
  assert.equal(
    required((await accountBalances(99999)).find((a) => a.id === 2)).balanceMinor,
    -10000,
  );
  delete data.transactions[0].receivedAmountMinor;
  await replaceDocument(data);
  assert.equal(
    required((await accountBalances(99999)).find((a) => a.id === 2)).balanceMinor,
    1200000,
  );
  // An old file has no received amount, so the destination Leg gets the amount sent.
  assert.deepEqual(
    legsOf(await exported(), 1).map((leg) => leg.amountMinor),
    [-1220000, 1220000],
  );
});

test('first-rate lookup finds the newest Transfer in either direction and gives Display Rate priority', async () => {
  const { loadFirstTransferRate } = await import('./transfer-rate-store.ts');
  const { saveDisplayRate } = await import('./display-rate-store.ts');
  await saveDisplayRate(null);
  sql.exec(`DELETE FROM credit_cards; DELETE FROM reimbursements; DELETE FROM transactions;
    DELETE FROM accounts;
    INSERT INTO accounts (id, name, currencyCode) VALUES (1, 'BDT bank', 'BDT'), (2, 'USD bank', 'USD');`);
  assert.deepEqual(await loadFirstTransferRate('BDT', 'USD'), {
    base: 'USD',
    quote: 'BDT',
    rate: undefined,
  });
  for (const [id, amountMinor, receivedAmountMinor, date, accountId, transferAccountId] of [
    [1, 1200000, 10000, 20000, 1, 2],
    [2, 10000, 1214000, 20001, 2, 1],
    [3, 1220000, 10000, 20001, 1, 2],
  ])
    addTransaction(sql, {
      id,
      type: 'TRANSFER',
      amountMinor,
      receivedAmountMinor,
      date,
      accountId,
      transferAccountId,
    });
  assert.deepEqual(await loadFirstTransferRate('USD', 'BDT'), {
    base: 'USD',
    quote: 'BDT',
    rate: 122,
    date: 20001,
  });
  await saveDisplayRate({ base: 'BDT', quote: 'USD', rate: 0.0082 });
  assert.deepEqual(await loadFirstTransferRate('USD', 'BDT'), {
    base: 'BDT',
    quote: 'USD',
    rate: 0.0082,
  });
});

test('split shares, person payments and refunds survive a backup round trip', async () => {
  const account = (await backupStore.snapshot()).accounts[0];
  const { addQuickTransaction } = await import('./quick-add-tags.ts');
  const { createPerson } = await import('./lending.ts');
  const person = await createPerson('Split backup person');
  const entry = { accountId: account.id, categoryId: null, date: new Date(2025, 0, 1), note: null };
  await addQuickTransaction(
    {
      ...entry,
      type: 'EXPENSE',
      amountMinor: 3000,
      shares: [{ personId: person.id, amountMinor: 2000 }],
    },
    'dinner',
  );
  const expenseId = Number(
    required(sql.prepare('SELECT MAX(id) AS id FROM transactions').get()).id,
  );
  await assert.rejects(
    addQuickTransaction(
      {
        ...entry,
        type: 'INCOME',
        amountMinor: 1500,
        date: new Date(2024, 11, 31),
        reimbursement: { expenseId, personId: person.id },
      },
      '',
    ),
    /on or after the expense/,
  );
  await addQuickTransaction(
    {
      ...entry,
      type: 'INCOME',
      amountMinor: 1500,
      reimbursement: { expenseId, personId: person.id },
    },
    '',
  );
  await addQuickTransaction(
    { ...entry, type: 'INCOME', amountMinor: 200, reimbursement: { expenseId, personId: null } },
    '',
  );
  const backup = await exported();
  assert.deepEqual(backup.splitShares, [{ expenseId, personId: person.id, amountMinor: 2000 }]);
  assert.deepEqual(
    backup.reimbursements.map(({ personId }) => personId),
    [person.id, null],
  );
  const before = state();
  await assert.rejects(replaceDocument({ ...backup, splitShares: [] }), /does not fit its expense/);
  const early = structuredClone(backup);
  const payment = required(
    early.transactions.find(({ id }) => id === early.reimbursements[0].transactionId),
  );
  payment.date = required(early.transactions.find(({ id }) => id === expenseId)).date - 1;
  await assert.rejects(replaceDocument(early), /does not fit its expense/);
  assert.deepEqual(state(), before);
  // A v1 file from before split shares has no reimbursements.
  await replaceDocument(fixture());
  assert.deepEqual((await exported()).reimbursements, []);
  await replaceDocument(backup);
  assert.deepEqual(await exported(), backup);
});

const v2File = () =>
  readFileSync(new URL('../../scripts/fixtures/backup-v2.json', import.meta.url), 'utf8');
/** The rows of each v2 table, in the order and with the fields of a v2 file. */
const v2Tables = {
  accounts: 'SELECT id, name, currencyCode, openingBalanceMinor FROM accounts ORDER BY id',
  creditCards:
    'SELECT accountId, parentAccountId, statementDay, dueDay FROM credit_cards ORDER BY accountId',
  categories: 'SELECT id, name, type, parentId, iconKey FROM categories ORDER BY id',
  people: 'SELECT id, name FROM people ORDER BY id',
  transactions: `SELECT id, kind, direction, date, categoryId, note,
    excludeFromReport = 1 AS excludeFromReport FROM transactions ORDER BY id`,
  legs: `SELECT transactionId, accountId, personId, currencyCode, amountMinor FROM legs
    ORDER BY transactionId, id`,
  lineItems: 'SELECT id, transactionId, name, amountMinor, quantity FROM line_items ORDER BY id',
  tags: 'SELECT id, name FROM tags ORDER BY id',
  transactionTags:
    'SELECT transactionId, tagId FROM transaction_tags ORDER BY transactionId, tagId',
  splitShares:
    'SELECT expenseId, personId, amountMinor FROM split_shares ORDER BY expenseId, personId',
  reimbursements:
    'SELECT transactionId, expenseId, personId FROM reimbursements ORDER BY transactionId',
};
function v2State() {
  return Object.fromEntries(
    Object.entries(v2Tables).map(([name, query]) => [
      name,
      sql
        .prepare(query)
        .all()
        .map((row) =>
          name === 'transactions'
            ? { ...row, excludeFromReport: Boolean(row.excludeFromReport) }
            : { ...row },
        ),
    ]),
  );
}
function setting(key: string) {
  const value = sql.prepare('SELECT value FROM app_settings WHERE key = ?').get(key)?.value;
  assert.ok(typeof value === 'string', `Expected the ${key} setting.`);
  return value;
}

test('a v2 file restores into the tables as the file has them, and device settings stay', async () => {
  insert("INSERT OR REPLACE INTO app_settings (key, value) VALUES ('deviceOnly', '\"kept\"')");
  const file = JSON.parse(v2File());
  assert.equal(await restoreText(v2File()), true);
  const { schemaVersion, settings, ...tables } = file;
  assert.equal(schemaVersion, 2);
  assert.deepEqual(v2State(), tables);
  assert.equal(setting('favoriteAccountId'), '1');
  assert.deepEqual(JSON.parse(setting('displayRate')), settings.displayRate);
  assert.equal(setting('deviceOnly'), '"kept"');
  const { listLendingTotals } = await import('./lending.ts');
  assert.equal((await listLendingTotals(1))[0].outstandingMinor, 4500);
  assert.deepEqual(
    { ...sql.prepare('SELECT paidMinor, leftMinor FROM split_share_progress').get() },
    { paidMinor: 600, leftMinor: 0 },
  );
});

test('an export of a restored v2 file gives the same file', async () => {
  await restoreText(v2File());
  assert.deepEqual(JSON.parse(encodeBackup(await backupStore.snapshot())), JSON.parse(v2File()));
});

test('a v2 restore refuses rows that break the Legs model and changes nothing', async (t) => {
  await restoreText(v2File());
  const before = state();
  const broken = (change: (data: BackupV2) => unknown) => {
    const data: BackupV2 = JSON.parse(v2File());
    change(data);
    return restoreText(JSON.stringify(data));
  };
  const transaction = (id: number): BackupV2['transactions'][number] => ({
    id,
    kind: 'EXPENSE',
    direction: null,
    date: 20800,
    categoryId: null,
    note: null,
    excludeFromReport: false,
  });
  const cases: [(data: BackupV2) => unknown, RegExp][] = [
    [(data) => data.transactions.push(transaction(8)), /a Transaction without legs: 8/],
    [
      (data) =>
        data.lineItems.push({
          id: 9,
          transactionId: 99,
          name: 'Lost',
          amountMinor: 1,
          quantity: null,
        }),
      /Foreign key violations/,
    ],
    [
      (data) => data.transactionTags.push({ transactionId: 2, tagId: 99 }),
      /Foreign key violations/,
    ],
    [(data) => (required(data.legs[0]).accountId = 99), /does not fit its Transaction or Account/],
    [
      (data) => (required(data.legs[0]).currencyCode = 'USD'),
      /does not fit its Transaction or Account/,
    ],
    [(data) => (required(data.legs[3]).amountMinor = -100), /a Transfer with the wrong legs: 3/],
    [(data) => data.legs.splice(5, 1), /a lending Transaction with the wrong legs: 4/],
    [(data) => (required(data.reimbursements[0]).personId = 2), /does not fit its expense/],
    [(data) => (required(data.transactions[3]).categoryId = 1), /CHECK constraint failed/],
    [(data) => data.tags.push({ id: 2, name: 'TRIP' }), /UNIQUE constraint failed/],
    [(data) => (data.settings.favoriteAccountId = 99), /favorite Account 99/],
  ];
  for (const [index, [change, error]] of cases.entries())
    await t.test(`case ${index + 1}: ${error}`, async () => {
      await assert.rejects(broken(change), error);
      assert.deepEqual(state(), before);
    });
});

async function investmentFixture() {
  const empty: BackupV2 = {
    ...JSON.parse(v2File()),
    transactions: [],
    legs: [],
    lineItems: [],
    transactionTags: [],
    splitShares: [],
    reimbursements: [],
  };
  await restoreText(JSON.stringify(empty));
  const accounts = await import('./accounts.ts');
  const input: AccountInput = {
    name: 'Fund',
    currencyCode: 'USD',
    openingBalance: '100',
    kind: 'LIQUID',
  };
  await accounts.createAccount({ ...input, kind: 'INVESTMENT' });
  await accounts.createAccount({
    name: 'Payout cash',
    currencyCode: 'BDT',
    openingBalance: '0',
    kind: 'LIQUID',
  });
  const managed = await accounts.listManagedAccounts();
  const fund = required(managed.find(({ name }) => name === input.name));
  const payout = required(managed.find(({ name }) => name === 'Payout cash'));
  const investment = await import('./investments.ts');
  const { addQuickTransaction } = await import('./quick-add-tags.ts');
  const { epochDay } = await import('./database.ts');
  const date = new Date(2025, 0, 2);
  const day = epochDay(date);
  const addDividend = (accountId = payout.id) =>
    addQuickTransaction(
      {
        type: 'INCOME',
        accountId,
        investmentAccountId: fund.id,
        amountMinor: 6000,
        categoryId: 3,
        date,
        note: null,
      },
      '',
    );
  return { accounts, input, fund, payout, investment, addDividend, day };
}

test('a backdated Transfer preserves the gain from a Valuation and a Dividend counts as Income', async () => {
  const { fund, investment, addDividend, day } = await investmentFixture();
  const { addTransfer } = await import('./transfers.ts');
  const { accountBalances, rangeReport } = await import('./reports.ts');
  const [beforeValuation] = await investment.investmentBalances(day);
  assert.equal(beforeValuation.hasValuations, false);
  await investment.recordValuation(fund.id, 12000, day);
  await addTransfer({
    fromAccountId: 1,
    toAccountId: fund.id,
    amountMinor: 24000,
    receivedAmountMinor: 2000,
    note: '2025 savings cert',
    date: new Date(2025, 0, 1),
  });
  await addDividend();

  assert.equal(
    required((await accountBalances(day)).find(({ id }) => id === fund.id)).balanceMinor,
    14000,
  );
  const [balance] = await investment.investmentBalances(day);
  assert.equal(balance.investedMinor, 12000);
  assert.equal(balance.growthMinor, 2000);
  assert.equal(balance.hasValuations, true);
  assert.deepEqual(balance.dividends, [{ currencyCode: 'BDT', amountMinor: 6000 }]);
  assert.deepEqual(
    investment.investmentReturnTotals(balance, { base: 'USD', quote: 'BDT', rate: 120 }),
    [{ currencyCode: 'USD', amountMinor: 2050 }],
  );
  const history = await investment.investmentHistory(fund.id);
  assert.deepEqual(
    history.map(({ kind }) => kind),
    ['INCOME', 'VALUATION', 'TRANSFER'],
  );
  assert.equal(history.find(({ kind }) => kind === 'TRANSFER')?.note, '2025 savings cert');
  assert.equal(history.find(({ kind }) => kind === 'INCOME')?.note, null);
  const { summaries } = await rangeReport(day - 1, day + 1);
  assert.deepEqual(
    summaries.find(({ currencyCode }) => currencyCode === 'USD'),
    { currencyCode: 'USD', incomeMinor: 0, expenseMinor: 0, investedMinor: 2000 },
  );
  assert.deepEqual(
    { ...summaries.find(({ currencyCode }) => currencyCode === 'BDT') },
    { currencyCode: 'BDT', incomeMinor: 6000, expenseMinor: 0 },
  );
});

test('new Investments clear Favorite and linked Transactions limit conversion', async () => {
  const { accounts, input, fund, payout, investment, addDividend, day } = await investmentFixture();
  const { deleteTransaction } = await import('./transaction-delete.ts');
  const { accountBalances } = await import('./reports.ts');
  await accounts.updateAccount(fund.id, input);
  await accounts.setFavoriteAccount(fund.id);
  await accounts.updateAccount(fund.id, { ...input, kind: 'INVESTMENT' });
  assert.equal(
    required((await accounts.listManagedAccounts()).find(({ id }) => id === fund.id)).isFavorite,
    0,
  );
  await assert.rejects(
    accounts.setFavoriteAccount(fund.id),
    /Choose an active Liquid Account or Credit Card as Favorite\./,
  );
  await investment.recordValuation(fund.id, 12000, day);
  await assert.rejects(accounts.updateAccount(fund.id, input), /Valuations/);
  await assert.rejects(addDividend(2), /liquid destination/);
  await addDividend();
  const kinds: AccountKind[] = [
    { kind: 'CREDIT_CARD', card: emptyCardSettings },
    { kind: 'INVESTMENT' },
  ];
  for (const kind of kinds)
    await assert.rejects(
      accounts.updateAccount(payout.id, {
        name: payout.name,
        currencyCode: payout.currencyCode,
        openingBalance: '0',
        ...kind,
      }),
      /dividends paid into this Account/,
    );

  const history = await investment.investmentHistory(fund.id);
  const valuation = required(history.find(({ kind }) => kind === 'VALUATION'));
  const dividend = required(history.find(({ kind }) => kind === 'INCOME'));
  await investment.saveValuationEdit(valuation.id, 2000, -1000);
  assert.equal(
    required((await accountBalances(day)).find(({ id }) => id === fund.id)).balanceMinor,
    9000,
  );
  await deleteTransaction(valuation.id);
  await assert.rejects(accounts.updateAccount(fund.id, input), /linked dividends/);
  await deleteTransaction(dividend.id);
  await accounts.updateAccount(fund.id, input);
});

test('a v3 backup restores Valuations and Dividend links and rejects a card as the Dividend recipient', async () => {
  const { fund, investment, addDividend, day } = await investmentFixture();
  await investment.recordValuation(fund.id, 12000, day);
  await addDividend();
  const backup = await backupStore.snapshot();
  assert.equal(backup.schemaVersion, 3);
  await restoreText(v2File());
  await restoreText(encodeBackup(backup));
  assert.deepEqual(await backupStore.snapshot(), backup);

  const missingInvestment = { ...backup, investments: [] };
  await assert.rejects(restoreText(JSON.stringify(missingInvestment)), /does not fit/);
  const cardRecipient = structuredClone(backup);
  const { transactionId } = cardRecipient.investmentDividends[0];
  required(cardRecipient.legs.find((leg) => leg.transactionId === transactionId)).accountId = 2;
  await assert.rejects(restoreText(JSON.stringify(cardRecipient)), /liquid destination/);
  assert.deepEqual(await backupStore.snapshot(), backup);
});

test('a v3 backup preserves archived Accounts and rejects an archived favorite Account', async () => {
  await restoreText(v2File());
  const accounts = await import('./accounts.ts');
  await accounts.createAccount({
    name: 'Old Bank',
    currencyCode: 'BDT',
    openingBalance: '0',
    kind: 'LIQUID',
  });
  const oldBank = required(
    (await accounts.listManagedAccounts()).find((a) => a.name === 'Old Bank'),
  );
  await accounts.archiveAccount(oldBank.id);

  const backup = await backupStore.snapshot();
  assert.equal(backup.schemaVersion, 3);
  assert.equal(required(backup.accounts.find((a) => a.id === oldBank.id)).archived, true);

  await restoreText(v2File());
  await restoreText(encodeBackup(backup));
  assert.deepEqual(await backupStore.snapshot(), backup);
  assert.equal(
    required((await accounts.listManagedAccounts()).find((a) => a.id === oldBank.id)).archived,
    true,
  );
  const { listAccounts } = await import('./database.ts');
  assert.deepEqual(
    (await listAccounts()).map(({ id, archived }) => ({ id, archived })),
    [
      { id: 1, archived: false },
      { id: 2, archived: false },
      { id: 3, archived: false },
    ],
  );
  assert.equal(
    required((await listAccounts({ includeArchived: true })).find((a) => a.id === oldBank.id))
      .archived,
    true,
  );

  const archivedFavorite = structuredClone(backup);
  archivedFavorite.settings.favoriteAccountId = oldBank.id;
  await assert.rejects(restoreText(JSON.stringify(archivedFavorite)), /favorite Account/);
});

test('a v3 backup clears a Credit Card parent that fails the card payer rule', async () => {
  await restoreText(v2File());
  const accounts = await import('./accounts.ts');
  await accounts.createAccount({
    name: 'Archived Payer',
    currencyCode: 'BDT',
    openingBalance: '0',
    kind: 'LIQUID',
  });
  await accounts.createAccount({
    name: 'Card Fund',
    currencyCode: 'BDT',
    openingBalance: '0',
    kind: 'INVESTMENT',
  });
  await accounts.createAccount({
    name: 'Second Card',
    currencyCode: 'BDT',
    openingBalance: '0',
    kind: 'CREDIT_CARD',
    card: emptyCardSettings,
  });
  const managed = await accounts.listManagedAccounts();
  const archivedPayer = required(managed.find((a) => a.name === 'Archived Payer'));
  const cardFund = required(managed.find((a) => a.name === 'Card Fund'));
  const secondCard = required(managed.find((a) => a.name === 'Second Card'));
  await accounts.archiveAccount(archivedPayer.id);

  const backup = await backupStore.snapshot();
  assert.equal(backup.schemaVersion, 3);
  const card = required(backup.creditCards.find((c) => c.accountId === 2));
  assert.equal(card.parentAccountId, 1);

  for (const [label, invalidParentId] of [
    ['archived Account', archivedPayer.id],
    ['Credit Card', secondCard.id],
    ['Investment', cardFund.id],
    ['missing Account', 99999],
  ] as const) {
    const mutated: LegsBackup = structuredClone(backup);
    required(mutated.creditCards.find((c) => c.accountId === 2)).parentAccountId = invalidParentId;
    assert.equal(await restoreText(JSON.stringify(mutated)), true, label);
    const restoredCard = required(
      (await backupStore.snapshot()).creditCards.find((c) => c.accountId === 2),
    );
    assert.equal(restoredCard.parentAccountId, null, label);
  }
});
