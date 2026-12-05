import assert from 'node:assert/strict';
import { test } from 'node:test';
import { DatabaseSync } from 'node:sqlite';
import { registerHooks, stripTypeScriptTypes } from 'node:module';
import { addTransaction } from '../test/ledger-rows.ts';
import { legsSchema } from './legs-schema.ts';

const sqlite = new DatabaseSync(':memory:');
sqlite.exec('PRAGMA foreign_keys = ON');
sqlite.exec(legsSchema);
sqlite.exec(`INSERT INTO accounts (id, name, currencyCode) VALUES
  (1, 'Cash', 'BDT'), (2, 'Bank', 'BDT'), (3, 'Card', 'USD'), (4, 'Wallet', 'BDT');`);
/** Each Transfer with its source and destination legs. */
const transfers = (id) =>
  sqlite
    .prepare(
      `SELECT t.kind, -source.amountMinor AS amountMinor, t.date, source.accountId,
      destination.accountId AS transferAccountId, destination.amountMinor AS receivedMinor,
      t.categoryId, t.note
      FROM transactions t
      JOIN legs source ON source.transactionId = t.id AND source.amountMinor < 0
      JOIN legs destination ON destination.transactionId = t.id AND destination.amountMinor > 0
      ${id === undefined ? '' : 'WHERE t.id = ?'} ORDER BY t.id`,
    )
    .all(...(id === undefined ? [] : [id]))
    .map((row) => ({ ...row }));
const tx = {
  getFirstAsync: async (sql, params) => sqlite.prepare(sql).get(...params) ?? null,
  getAllAsync: async (sql, params) => sqlite.prepare(sql).all(...params),
  runAsync: async (sql, params) => {
    const result = sqlite.prepare(sql).run(...params);
    return { changes: Number(result.changes), lastInsertRowId: Number(result.lastInsertRowid) };
  },
};
globalThis.__transferTestDb = {
  ...tx,
  withExclusiveTransactionAsync: async (callback) => {
    sqlite.exec('BEGIN');
    try {
      const result = await callback(tx);
      sqlite.exec('COMMIT');
      return result;
    } catch (error) {
      sqlite.exec('ROLLBACK');
      throw error;
    }
  },
};
registerHooks({
  resolve(specifier, context, next) {
    if (specifier === './tag-store') return next('./tag-store.ts', context);
    if (specifier === './database') return { url: 'test:database', shortCircuit: true };
    return next(specifier, context);
  },
  load(url, context, next) {
    if (url === 'test:database')
      return {
        format: 'module',
        source:
          'export const database = async () => globalThis.__transferTestDb; export const epochDay = (date) => Math.floor(Date.UTC(date.getFullYear(), date.getMonth(), date.getDate()) / 86400000);',
        shortCircuit: true,
      };
    if (url.endsWith('.ts')) {
      const loaded = next(url, { ...context, format: 'module' });
      return {
        ...loaded,
        format: 'module',
        source: stripTypeScriptTypes(loaded.source.toString()),
      };
    }
    return next(url, context);
  },
});
const { addTransfer, loadTransfer, saveTransferEdit } = await import('./transfers.ts');

test('saves one same-currency transfer with a local date and no category', async () => {
  await addTransfer({ amountMinor: 1234, fromAccountId: 1, toAccountId: 2, note: '  rent  ' });
  const today = new Date();
  assert.deepEqual(transfers(), [
    {
      kind: 'TRANSFER',
      amountMinor: 1234,
      date: Math.floor(Date.UTC(today.getFullYear(), today.getMonth(), today.getDate()) / 86400000),
      accountId: 1,
      transferAccountId: 2,
      receivedMinor: 1234,
      categoryId: null,
      note: 'rent',
    },
  ]);
});

test('a new Transfer tells listeners its id, date and both Accounts', async (t) => {
  const { subscribeDataChanges } = await import('./data-changes.ts');
  const saved = [];
  t.after(subscribeDataChanges((change) => saved.push(change)));
  await addTransfer({
    amountMinor: 100,
    fromAccountId: 1,
    toAccountId: 2,
    date: new Date(2026, 0, 2),
  });
  const id = sqlite.prepare('SELECT MAX(id) AS id FROM transactions').get().id;
  assert.deepEqual(saved, [
    { id, date: Math.floor(Date.UTC(2026, 0, 2) / 86400000), accountIds: [1, 2] },
  ]);
  sqlite.prepare('DELETE FROM transactions WHERE id = ?').run(id);
});

test('a Transfer into an Investment tells listeners only the other Account', async (t) => {
  sqlite.exec(`INSERT INTO accounts (id, name, currencyCode) VALUES (40, 'Stocks', 'BDT');
    INSERT INTO investments (accountId) VALUES (40);`);
  t.after(() =>
    sqlite.exec(`DELETE FROM transactions WHERE id IN (SELECT transactionId FROM legs WHERE accountId = 40);
      DELETE FROM investments WHERE accountId = 40; DELETE FROM accounts WHERE id = 40;`),
  );
  const { subscribeDataChanges } = await import('./data-changes.ts');
  const saved = [];
  t.after(subscribeDataChanges((change) => saved.push(change)));
  await addTransfer({
    amountMinor: 100,
    fromAccountId: 1,
    toAccountId: 40,
    date: new Date(2026, 0, 2),
  });
  const id = sqlite.prepare('SELECT MAX(id) AS id FROM transactions').get().id;
  assert.deepEqual(saved, [
    { id, date: Math.floor(Date.UTC(2026, 0, 2) / 86400000), accountIds: [1] },
  ]);
});

test('invalid accounts, currency and amount leave the database unchanged', async () => {
  const count = () => sqlite.prepare('SELECT COUNT(*) AS total FROM transactions').get().total;
  const before = count();
  for (const input of [
    { amountMinor: 0, fromAccountId: 1, toAccountId: 2 },
    { amountMinor: 1.5, fromAccountId: 1, toAccountId: 2 },
    { amountMinor: Number.MAX_SAFE_INTEGER + 1, fromAccountId: 1, toAccountId: 2 },
    { amountMinor: 1, fromAccountId: 1, toAccountId: 1 },
    { amountMinor: 1, fromAccountId: 1, toAccountId: 3 },
    { amountMinor: 1, fromAccountId: 1, toAccountId: 999 },
  ]) {
    await assert.rejects(() => addTransfer({ ...input, note: null }));
    assert.equal(count(), before);
  }
});

function insertTransfer() {
  return addTransaction(sqlite, {
    type: 'TRANSFER',
    amountMinor: 500,
    date: 20000,
    accountId: 1,
    transferAccountId: 2,
    note: 'move',
  });
}

test('loads a Transfer with both Account names and tags', async () => {
  const id = insertTransfer();
  const expense = addTransaction(sqlite, {
    type: 'EXPENSE',
    amountMinor: 1,
    date: 20000,
    accountId: 1,
  });
  assert.deepEqual(
    { ...(await loadTransfer(id)) },
    {
      id,
      type: 'TRANSFER',
      amountMinor: 500,
      date: 20000,
      fromAccountId: 1,
      fromAccountName: 'Cash',
      toAccountId: 2,
      toAccountName: 'Bank',
      currencyCode: 'BDT',
      destinationCurrencyCode: 'BDT',
      receivedAmountMinor: null,
      tags: [],
      note: 'move',
    },
  );
  assert.equal(await loadTransfer(expense), null);
  assert.equal(await loadTransfer(99999), null);
});

test('saves edited amount, accounts, date and note', async () => {
  const id = insertTransfer();
  const original = await loadTransfer(id);
  await saveTransferEdit(original, {
    amountMinor: 750,
    fromAccountId: 4,
    toAccountId: 1,
    date: 19990,
    note: '  rent  ',
  });
  assert.deepEqual(transfers(id), [
    {
      kind: 'TRANSFER',
      amountMinor: 750,
      date: 19990,
      accountId: 4,
      transferAccountId: 1,
      receivedMinor: 750,
      categoryId: null,
      note: 'rent',
    },
  ]);
  await saveTransferEdit(await loadTransfer(id), {
    amountMinor: 750,
    fromAccountId: 4,
    toAccountId: 1,
    date: 19990,
    note: '  ',
  });
  assert.equal(sqlite.prepare('SELECT note FROM transactions WHERE id = ?').get(id).note, null);
});

test('rejects invalid transfer edits and stale originals without changes', async () => {
  const id = insertTransfer();
  const original = await loadTransfer(id);
  const row = () => transfers(id)[0];
  const before = row();
  const valid = { amountMinor: 600, fromAccountId: 1, toAccountId: 2, date: 20000, note: null };
  for (const input of [
    { ...valid, amountMinor: 0 },
    { ...valid, amountMinor: 1.5 },
    { ...valid, toAccountId: 1 },
    { ...valid, toAccountId: 3 },
    { ...valid, toAccountId: 999 },
    { ...valid, date: 1.5 },
    { ...valid, date: -1 },
  ]) {
    await assert.rejects(() => saveTransferEdit(original, input));
    assert.deepEqual(row(), before);
  }
  sqlite
    .prepare('UPDATE legs SET amountMinor = -501 WHERE transactionId = ? AND amountMinor < 0')
    .run(id);
  await assert.rejects(() => saveTransferEdit(original, valid), /changed or removed/);
  assert.equal(row().amountMinor, 501);
});

test('quick transfer keeps the chosen day and tags, and rejects invalid drafts atomically', async () => {
  await addTransfer({
    amountMinor: 325,
    fromAccountId: 1,
    toAccountId: 2,
    date: new Date(2020, 0, 1, 23, 30),
    note: null,
    tagText: ' Travel, travel ',
  });
  const rows = sqlite
    .prepare(
      'SELECT t.date, tags.name FROM transactions t JOIN legs l ON l.transactionId=t.id JOIN transaction_tags tt ON tt.transactionId=t.id JOIN tags ON tags.id=tt.tagId WHERE l.amountMinor=-325',
    )
    .all();
  assert.deepEqual(
    rows.map((r) => ({ ...r })),
    [{ date: 18262, name: 'Travel' }],
  );
  const count = () => sqlite.prepare('SELECT count(*) AS n FROM transactions').get().n;
  const before = count();
  const future = new Date();
  future.setDate(future.getDate() + 1);
  for (const extra of [{ tagText: 'bad,' }, { date: future }, { date: new Date('invalid') }]) {
    await assert.rejects(() =>
      addTransfer({ amountMinor: 325, fromAccountId: 1, toAccountId: 2, note: null, ...extra }),
    );
    assert.equal(count(), before);
  }
  sqlite.exec(
    "CREATE TRIGGER fail_transfer_tags BEFORE INSERT ON transaction_tags BEGIN SELECT RAISE(ABORT, 'tag failure'); END;",
  );
  await assert.rejects(
    () =>
      addTransfer({
        amountMinor: 325,
        fromAccountId: 1,
        toAccountId: 2,
        note: null,
        tagText: 'Rollback',
      }),
    /tag failure/,
  );
  sqlite.exec('DROP TRIGGER fail_transfer_tags');
  assert.equal(count(), before);
  assert.equal(sqlite.prepare("SELECT count(*) AS n FROM tags WHERE name='Rollback'").get().n, 0);
});

test('a Transfer stores the paid and received amounts independently, and stale received amounts cannot overwrite edits', async () => {
  await addTransfer({
    amountMinor: 1220000,
    receivedAmountMinor: 10000,
    fromAccountId: 1,
    toAccountId: 3,
    note: 'FX',
  });
  const id = sqlite.prepare('SELECT MAX(id) AS id FROM transactions').get().id;
  const original = await loadTransfer(id);
  assert.equal(original.receivedAmountMinor, 10000);
  assert.equal(original.destinationCurrencyCode, 'USD');
  await saveTransferEdit(original, {
    amountMinor: 1240000,
    receivedAmountMinor: 10500,
    fromAccountId: 1,
    toAccountId: 3,
    date: original.date,
    note: 'FX',
  });
  assert.equal((await loadTransfer(id)).receivedAmountMinor, 10500);
  await assert.rejects(
    () =>
      saveTransferEdit(original, {
        amountMinor: 1240000,
        receivedAmountMinor: 10600,
        fromAccountId: 1,
        toAccountId: 3,
        date: original.date,
        note: 'FX',
      }),
    /changed or removed/,
  );
  await saveTransferEdit(await loadTransfer(id), {
    amountMinor: 100,
    receivedAmountMinor: 200,
    fromAccountId: 1,
    toAccountId: 2,
    date: original.date,
    note: null,
  });
  assert.equal((await loadTransfer(id)).receivedAmountMinor, null);
  for (const receivedAmountMinor of [undefined, 0, -1, 1.5, Number.MAX_SAFE_INTEGER + 1])
    await assert.rejects(() =>
      addTransfer({
        amountMinor: 100,
        receivedAmountMinor,
        fromAccountId: 1,
        toAccountId: 3,
        note: null,
      }),
    );
});

test('loads Transfer tags, saves changes to them and rejects a stale tag edit', async () => {
  await addTransfer({
    amountMinor: 200,
    fromAccountId: 1,
    toAccountId: 2,
    note: null,
    tagText: 'Shared',
  });
  const { id } = sqlite.prepare('SELECT MAX(id) AS id FROM transactions').get();
  try {
    const original = await loadTransfer(id);
    assert.deepEqual(
      original.tags.map((tag) => tag.name),
      ['Shared'],
    );
    await saveTransferEdit(original, { ...original, tagText: 'Trip' });
    const edited = await loadTransfer(id);
    assert.deepEqual(
      edited.tags.map((tag) => tag.name),
      ['Trip'],
    );
    await assert.rejects(saveTransferEdit(original, { ...original, tagText: '' }), /changed/);
  } finally {
    sqlite.prepare('DELETE FROM transactions WHERE id = ?').run(id);
  }
});
