import assert from 'node:assert/strict';
import { beforeEach, test } from 'node:test';
import {
  failCommits,
  failQueries,
  failReadsAfterNextCommit,
  holdQueries,
  holdQueriesAfterNextCommit,
  openDatabaseAsync,
  resetQueryFaults,
  sqlite,
} from './expo-sqlite-stand-in.ts';

// These tests check the parts of the expo-sqlite contract that the app uses.
const db = await openDatabaseAsync('test.db');

beforeEach(() => {
  resetQueryFaults();
  sqlite.exec(`DROP TABLE IF EXISTS items; DROP TABLE IF EXISTS other;
    CREATE TABLE items (id INTEGER PRIMARY KEY, name TEXT)`);
});

test('statements take an array, a list, or named values', async () => {
  await db.runAsync('INSERT INTO items (name) VALUES (?)', ['a']);
  await db.runAsync('INSERT INTO items (name) VALUES (?)', 'b');
  const result = await db.runAsync('INSERT INTO items (name) VALUES ($name)', { $name: 'c' });
  assert.deepEqual(result, { lastInsertRowId: 3, changes: 1 });
  assert.deepEqual(await db.getAllAsync('SELECT name FROM items ORDER BY id'), [
    { name: 'a' },
    { name: 'b' },
    { name: 'c' },
  ]);
  assert.deepEqual(await db.getFirstAsync('SELECT name FROM items WHERE id = ?', [2]), {
    name: 'b',
  });
  assert.equal(await db.getFirstAsync('SELECT name FROM items WHERE id = ?', [9]), null);
});

test('a whole number binds as a 64-bit INTEGER, and another number as a REAL', async () => {
  const cases: [number, { type: string; text: string }][] = [
    [1, { type: 'integer', text: '1' }],
    [9007199254740992, { type: 'integer', text: '9007199254740992' }],
    [1e20, { type: 'integer', text: '9223372036854775807' }],
    [-1e20, { type: 'integer', text: '-9223372036854775808' }],
    [1.5, { type: 'real', text: '1.5' }],
  ];
  for (const [value, expected] of cases) {
    const named = 'SELECT typeof($value) AS type, json($value) AS text';
    assert.deepEqual(await db.getFirstAsync(named, { $value: value }), expected);
    const listed = 'SELECT typeof(?) AS type, json(?) AS text';
    assert.deepEqual(await db.getFirstAsync(listed, [value, value]), expected);
  }
});

test('transactions run one at a time and roll back on an error or a failed commit', async () => {
  await Promise.all([
    db.withExclusiveTransactionAsync(async (tx) => {
      await tx.runAsync('INSERT INTO items (name) VALUES (?)', ['first']);
      await new Promise((resolve) => setTimeout(resolve, 5));
      assert.equal(sqlite.isTransaction, true);
    }),
    db.withExclusiveTransactionAsync((tx) =>
      tx.runAsync('INSERT INTO items (name) VALUES (?)', ['second']),
    ),
  ]);
  await assert.rejects(
    db.withExclusiveTransactionAsync(async (tx) => {
      await tx.runAsync('INSERT INTO items (name) VALUES (?)', ['thrown']);
      throw new Error('task failed');
    }),
    /task failed/,
  );
  failCommits(new Error('Disk full'));
  await assert.rejects(
    db.withExclusiveTransactionAsync((tx) =>
      tx.runAsync('INSERT INTO items (name) VALUES (?)', ['uncommitted']),
    ),
    /Disk full/,
  );
  assert.equal(db.isInTransactionSync(), false);
  assert.deepEqual(await db.getAllAsync('SELECT name FROM items ORDER BY id'), [
    { name: 'first' },
    { name: 'second' },
  ]);
});

test('a fault on a table fails only the reads or writes that use the table', async () => {
  sqlite.exec('CREATE TABLE IF NOT EXISTS other (id INTEGER)');
  const recover = failQueries(new Error('read failed'), { table: 'items' });
  await assert.rejects(db.getAllAsync('SELECT * FROM items'), /read failed/);
  await assert.rejects(db.getAllAsync('SELECT * FROM other JOIN items ON 1'), /read failed/);
  await db.getAllAsync('SELECT * FROM other');
  await db.runAsync('INSERT INTO items (name) VALUES (?)', ['written']);
  recover();
  failQueries(new Error('write failed'), { table: 'items', writes: true });
  await assert.rejects(db.runAsync('UPDATE items SET name = ?', ['x']), /write failed/);
  await assert.rejects(db.runAsync('INSERT INTO items (name) VALUES (?)', ['y']), /write failed/);
  assert.deepEqual(await db.getAllAsync('SELECT name FROM items'), [{ name: 'written' }]);
});

test('a hold keeps statements pending until it is released or failed', async () => {
  const first = holdQueries();
  let done = false;
  const read = db.getAllAsync('SELECT * FROM items').then(() => (done = true));
  await new Promise((resolve) => setTimeout(resolve, 5));
  assert.equal(done, false);
  first.release();
  await read;
  const second = holdQueries();
  const write = db.runAsync('INSERT INTO items (name) VALUES (?)', ['held']);
  second.fail(new Error('held write failed'));
  await assert.rejects(write, /held write failed/);
  assert.deepEqual(await db.getAllAsync('SELECT * FROM items'), []);
});

test('a hold on a table keeps only the statements that use that table pending', async () => {
  sqlite.exec('CREATE TABLE IF NOT EXISTS other (id INTEGER)');
  const hold = holdQueries({ table: 'items' });
  let done = false;
  const read = db.getAllAsync('SELECT * FROM other JOIN items ON 1').then(() => (done = true));
  const write = db.runAsync('INSERT INTO items (name) VALUES (?)', ['held']);
  assert.deepEqual(await db.getAllAsync('SELECT * FROM other'), []);
  assert.equal(done, false);
  hold.release();
  await Promise.all([read, write]);
  assert.deepEqual(await db.getAllAsync('SELECT name FROM items'), [{ name: 'held' }]);
});

test('a read fault after a commit lets the write succeed and fails the next read', async () => {
  failReadsAfterNextCommit(new Error('refresh failed'));
  await db.getAllAsync('SELECT * FROM items');
  await db.withExclusiveTransactionAsync(async (tx) => {
    await tx.getAllAsync('SELECT * FROM items');
    await tx.runAsync('INSERT INTO items (name) VALUES (?)', ['saved']);
  });
  await assert.rejects(db.getAllAsync('SELECT * FROM items'), /refresh failed/);
  resetQueryFaults();
  assert.deepEqual(await db.getAllAsync('SELECT name FROM items'), [{ name: 'saved' }]);
});

test('a hold after a commit lets the write succeed and keeps the next read pending', async () => {
  const hold = holdQueriesAfterNextCommit();
  await db.withExclusiveTransactionAsync((tx) =>
    tx.runAsync('INSERT INTO items (name) VALUES (?)', ['saved']),
  );
  let rows: unknown;
  const read = db.getAllAsync('SELECT name FROM items').then((result) => (rows = result));
  await new Promise((resolve) => setTimeout(resolve, 5));
  assert.equal(rows, undefined);
  hold.release();
  await read;
  assert.deepEqual(rows, [{ name: 'saved' }]);
});
