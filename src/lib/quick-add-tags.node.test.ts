import assert from 'node:assert/strict';
import { test } from 'node:test';
import { DatabaseSync } from 'node:sqlite';
import { registerHooks, stripTypeScriptTypes } from 'node:module';
import { readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { assertGuardMatchesSql } from '../test/account-kind-fixtures.ts';

const sqlite = new DatabaseSync(':memory:');
let failLink = false;
const adapter = {
  async getAllAsync(sql, params = []) {
    return sqlite.prepare(sql).all(...params);
  },
  async execAsync(sql) {
    sqlite.exec(sql);
  },
  async runAsync(sql, params = []) {
    if (failLink && sql.startsWith('INSERT INTO transaction_tags')) throw new Error('link failed');
    const result = sqlite.prepare(sql).run(...params);
    return { lastInsertRowId: Number(result.lastInsertRowid) };
  },
  async getFirstAsync(sql, params = []) {
    return sqlite.prepare(sql).get(...params) ?? null;
  },
  async withExclusiveTransactionAsync(callback) {
    sqlite.exec('SAVEPOINT quick_add');
    try {
      const result = await callback(adapter);
      sqlite.exec('RELEASE quick_add');
      return result;
    } catch (error) {
      sqlite.exec('ROLLBACK TO quick_add; RELEASE quick_add');
      throw error;
    }
  },
};
globalThis.__quickAddDb = adapter;
registerHooks({
  resolve(specifier, context, next) {
    if (specifier === 'expo-sqlite') return { url: 'test:sqlite', shortCircuit: true };
    if (specifier.startsWith('./') && context.parentURL?.endsWith('.ts')) {
      const path = resolve(dirname(fileURLToPath(context.parentURL)), specifier);
      return next(pathToFileURL(path.endsWith('.ts') ? path : `${path}.ts`).href, context);
    }
    return next(specifier, context);
  },
  load(url, context, next) {
    if (url === 'test:sqlite')
      return {
        format: 'module',
        source: 'export const openDatabaseAsync = async () => globalThis.__quickAddDb;',
        shortCircuit: true,
      };
    if (url.endsWith('.ts'))
      return {
        format: 'module',
        source: stripTypeScriptTypes(readFileSync(fileURLToPath(url), 'utf8')),
        shortCircuit: true,
      };
    return next(url, context);
  },
});
const { database } = await import('./database.ts');
const {
  addQuickTransaction,
  dividendDestinationSql,
  isDividendDestination,
  parseQuickAddTags,
  MAX_QUICK_ADD_TAGS,
} = await import('./quick-add-tags.ts');
await database();
sqlite.exec("INSERT INTO tags (name) VALUES ('Food')");
const localDay = (date) =>
  Math.floor(Date.UTC(date.getFullYear(), date.getMonth(), date.getDate()) / 86400000);
const input = {
  type: 'EXPENSE',
  amountMinor: 1234,
  accountId: 1,
  categoryId: 1,
  date: new Date(),
  note: null,
};

test('normalizes input and limits unique tags', () => {
  assert.deepEqual(parseQuickAddTags(' Food, food , Travel '), ['Food', 'Travel']);
  assert.throws(() => parseQuickAddTags('a, ,b'), /empty tags/);
  assert.throws(() => parseQuickAddTags('a,'), /empty tags/);
  assert.throws(
    () =>
      parseQuickAddTags(
        Array.from({ length: MAX_QUICK_ADD_TAGS + 1 }, (_, i) => `tag${i}`).join(','),
      ),
    /at most/,
  );
});

test('saves Transaction and reuses existing tags regardless of case', async () => {
  await addQuickTransaction(input, ' food, FOOD , New ');
  assert.deepEqual(
    sqlite
      .prepare('SELECT name FROM tags ORDER BY id')
      .all()
      .map((row) => row.name),
    ['Food', 'New'],
  );
  assert.equal(sqlite.prepare('SELECT count(*) AS n FROM transaction_tags').get().n, 2);
  assert.ok(Number.isSafeInteger(sqlite.prepare('SELECT date FROM transactions').get().date));
  await addQuickTransaction({ ...input, type: 'INCOME' }, '  ');
  assert.equal(sqlite.prepare('SELECT count(*) AS n FROM transactions').get().n, 2);
});

test('a new Transaction tells listeners its id, date and Account', async (t) => {
  const { subscribeDataChanges } = await import('./data-changes.ts');
  const saved = [];
  t.after(subscribeDataChanges((change) => saved.push(change)));
  await addQuickTransaction(input, '');
  const id = sqlite.prepare('SELECT MAX(id) AS id FROM transactions').get().id;
  assert.deepEqual(saved, [{ id, date: localDay(input.date), accountIds: [1] }]);
  sqlite.prepare('DELETE FROM transactions WHERE id = ?').run(id);
});

test('invalid input or a tag write failure leaves no orphan Transaction or tag', async () => {
  await assert.rejects(
    () => addQuickTransaction({ ...input, amountMinor: 0 }, 'ok'),
    /positive amount/,
  );
  await assert.rejects(() => addQuickTransaction(input, 'bad,'), /empty tags/);
  failLink = true;
  await assert.rejects(() => addQuickTransaction(input, 'Brand New'), /link failed/);
  failLink = false;
  assert.equal(sqlite.prepare('SELECT count(*) AS n FROM transactions').get().n, 2);
  assert.equal(
    sqlite.prepare("SELECT count(*) AS n FROM tags WHERE name = 'Brand New'").get().n,
    0,
  );
});

test('persists the chosen local calendar day and rejects future days', async () => {
  const chosen = new Date(2020, 0, 1, 23, 45);
  await addQuickTransaction({ ...input, date: chosen }, '');
  const row = sqlite.prepare('SELECT date FROM transactions ORDER BY id DESC LIMIT 1').get();
  assert.equal(row.date, Math.floor(Date.UTC(2020, 0, 1) / 86400000));
  const future = new Date();
  future.setDate(future.getDate() + 1);
  await assert.rejects(() => addQuickTransaction({ ...input, date: future }, ''), /past date/);
});

test('saves report exclusion and signed Line Items with an Expense', async (t) => {
  const { subscribeDataChanges } = await import('./data-changes.ts');
  const { loadEditableTransaction } = await import('./transaction-edit.ts');
  let saved;
  t.after(
    subscribeDataChanges((change) => {
      saved = change;
    }),
  );
  await addQuickTransaction(
    {
      ...input,
      excludeFromReport: true,
      lineItems: [{ name: 'Discount', amountMinor: -100, quantity: null }],
    },
    '',
  );
  const receipt = await loadEditableTransaction(saved.id);
  t.after(() => {
    sqlite.prepare('DELETE FROM transactions WHERE id = ?').run(saved.id);
  });
  assert.equal(receipt.excludeFromReport, 1);
  assert.equal(receipt.lineItems[0].amountMinor, -100);
});

test('the Dividend destination guard and SQL accept the same Accounts', async () => {
  assert.deepEqual(
    await assertGuardMatchesSql(isDividendDestination, dividendDestinationSql),
    [1, 2],
  );
});

test('an Expense on an Investment names the Accounts that it can use', async () => {
  sqlite.exec(`INSERT INTO accounts (id, name, currencyCode) VALUES (40, 'Fund', 'BDT');
    INSERT INTO investments (accountId) VALUES (40);`);
  try {
    await assert.rejects(
      addQuickTransaction({ ...input, accountId: 40 }, ''),
      /Choose a Liquid Account or Credit Card\./,
    );
  } finally {
    sqlite.exec('DELETE FROM accounts WHERE id = 40');
  }
});

test('a save fails with a clear error when its Account was archived after the form opened', async () => {
  sqlite.exec("INSERT INTO accounts (id, name, currencyCode) VALUES (41, 'Wallet', 'BDT')");
  try {
    sqlite.exec('UPDATE accounts SET archived = 1 WHERE id = 41');
    await assert.rejects(
      addQuickTransaction({ ...input, accountId: 41 }, ''),
      /Wallet is archived\. Restore it or choose another Account\./,
    );
    assert.equal(sqlite.prepare('SELECT count(*) AS n FROM legs WHERE accountId = 41').get().n, 0);
  } finally {
    sqlite.exec('DELETE FROM accounts WHERE id = 41');
  }
});
