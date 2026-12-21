import assert from 'node:assert/strict';
import { test } from 'node:test';
import { accountFixtureDb } from '../test/account-kind-fixtures.ts';
import { expoQueries } from '../test/expo-queries.ts';
import { clearLedger } from './backup-restore.ts';
import { readRepeatChoices, removeRepeatChoice, saveRepeatChoice } from './repeat-store.ts';
import type { Repeat } from './repeats.ts';

function store() {
  const db = accountFixtureDb();
  db.exec("INSERT INTO categories (id, name, type) VALUES (1, 'Bills', 'EXPENSE')");
  return { db, tx: expoQueries(db) };
}

const internet: Repeat = {
  categoryId: 1,
  noteKey: 'link',
  currencyCode: 'BDT',
  name: 'Link3',
  categoryName: 'Bills',
  usualMinor: 200_000,
  usualOffset: 4,
};
const coffee: Repeat = {
  ...internet,
  categoryId: null,
  noteKey: '',
  name: 'Coffee',
  usualOffset: 9,
};

test('a confirmed and a dismissed repeat persist, and a new choice replaces the old one', async () => {
  const { tx } = store();
  await saveRepeatChoice(tx, internet, 'CONFIRMED');
  await saveRepeatChoice(tx, coffee, 'DISMISSED');
  assert.deepEqual(await readRepeatChoices(tx), [
    { ...internet, choice: 'CONFIRMED' },
    { ...coffee, categoryName: null, choice: 'DISMISSED' },
  ]);

  await saveRepeatChoice(tx, { ...internet, usualMinor: 210_000 }, 'DISMISSED');
  await saveRepeatChoice(tx, coffee, 'CONFIRMED');
  assert.deepEqual(await readRepeatChoices(tx), [
    { ...internet, usualMinor: 210_000, choice: 'DISMISSED' },
    { ...coffee, categoryName: null, choice: 'CONFIRMED' },
  ]);
});

test('a removed repeat and the repeats of a deleted Category are gone', async () => {
  const { db, tx } = store();
  const water = { ...coffee, noteKey: 'water', name: 'Water', usualOffset: 14 };
  await saveRepeatChoice(tx, internet, 'CONFIRMED');
  await saveRepeatChoice(tx, coffee, 'CONFIRMED');
  await saveRepeatChoice(tx, water, 'DISMISSED');

  await removeRepeatChoice(tx, coffee);
  assert.deepEqual(
    (await readRepeatChoices(tx)).map((row) => row.name),
    ['Link3', 'Water'],
  );
  db.exec('DELETE FROM categories WHERE id = 1');
  assert.deepEqual(await readRepeatChoices(tx), [
    { ...water, categoryName: null, choice: 'DISMISSED' },
  ]);
});

test('a restore deletes all choices, also those with no Category', async () => {
  const { db, tx } = store();
  await saveRepeatChoice(tx, internet, 'CONFIRMED');
  await saveRepeatChoice(tx, coffee, 'DISMISSED');

  db.exec(clearLedger);
  assert.deepEqual(await readRepeatChoices(tx), []);
});
