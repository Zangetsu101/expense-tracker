import assert from 'node:assert/strict';
import { test } from 'node:test';
import { DatabaseSync } from 'node:sqlite';
import { registerHooks } from 'node:module';
import { type ExpoQueries, expoQueries } from '../test/expo-queries.ts';
import { required } from '../test/required.ts';
import type { CreateCategoryInput } from './categories.ts';

const db = new DatabaseSync(':memory:');
db.exec(
  'CREATE TABLE categories (id INTEGER PRIMARY KEY, name TEXT NOT NULL, type TEXT NOT NULL, parentId INTEGER REFERENCES categories(id), iconKey TEXT)',
);
db.exec('CREATE TABLE app_settings (key TEXT PRIMARY KEY, value TEXT NOT NULL)');
const adapter = {
  ...expoQueries(db),
  async withExclusiveTransactionAsync<T>(callback: (tx: ExpoQueries) => Promise<T>) {
    db.exec('SAVEPOINT create_category');
    try {
      const result = await callback(adapter);
      db.exec('RELEASE create_category');
      return result;
    } catch (error) {
      db.exec('ROLLBACK TO create_category; RELEASE create_category');
      throw error;
    }
  },
};
Object.assign(globalThis, { __categoriesTestDb: adapter });
registerHooks({
  resolve(specifier, context, next) {
    if (specifier === './database') return { url: 'test:database', shortCircuit: true };
    return next(specifier, context);
  },
  load(url, context, next) {
    if (url === 'test:database')
      return {
        format: 'module',
        source: 'export const database = async () => globalThis.__categoriesTestDb;',
        shortCircuit: true,
      };
    return next(url, context);
  },
});
const {
  applyCategoryEmojiSuggestions,
  categoryEmojiSuggestions,
  createCategory,
  listCategoryEmojiDismissals,
  updateCategory,
  listManagedCategories,
  listCategoriesByRecentUse,
} = await import('./categories.ts');

test('creates typed categories with same-type parents and rejects duplicate names per type', async () => {
  await createCategory({ name: " O'Brien ", type: 'EXPENSE' });
  await createCategory({ name: 'Food', type: 'EXPENSE', parentId: 1 });
  await createCategory({ name: "o'brien", type: 'INCOME' });
  assert.deepEqual(
    (await listManagedCategories()).map(({ name, type, parentName }) => [name, type, parentName]),
    [
      ['Food', 'EXPENSE', "O'Brien"],
      ["O'Brien", 'EXPENSE', null],
      ["o'brien", 'INCOME', null],
    ],
  );
  for (const input of [
    { name: ' food ', type: 'EXPENSE' },
    { name: 'Invalid', type: 'INCOME', parentId: 1 },
    { name: 'Invalid', type: 'EXPENSE', parentId: 999 },
    { name: 'Invalid', type: 'EXPENSE', parentId: -1 },
    { name: ' ', type: 'EXPENSE' },
    // A caller without types can send a type that no Category has.
    { name: 'Invalid', type: 'TRANSFER' as CreateCategoryInput['type'] },
  ] satisfies CreateCategoryInput[])
    await assert.rejects(createCategory(input));
  assert.equal((await listManagedCategories()).length, 3);
});

test('creates descendants at any depth and validates failed writes without altering persistence', async () => {
  await createCategory({ name: 'Weekly groceries', type: 'EXPENSE', parentId: 2 });
  const child = required(
    (await listManagedCategories()).find((category) => category.name === 'Weekly groceries'),
  );
  await createCategory({ name: 'Vegetables', type: 'EXPENSE', parentId: child.id });
  const before = await listManagedCategories();
  assert.equal(
    required(before.find((category) => category.name === 'Vegetables')).parentId,
    child.id,
  );
  assert.equal(child.parentName, 'Food');
  for (const input of [
    { name: 'FOOD', type: 'EXPENSE', parentId: child.id },
    { name: 'x'.repeat(101), type: 'EXPENSE' },
    { name: 'Wrong type child', type: 'INCOME', parentId: child.id },
  ] satisfies CreateCategoryInput[])
    await assert.rejects(createCategory(input));
  assert.deepEqual(await listManagedCategories(), before);
});

test('update changes only the name and preserves descendants and type', async () => {
  const before = await listManagedCategories();
  const category = required(before.find((category) => category.name === 'Food'));
  await updateCategory(category.id, ' Dining ');
  const renamed = (await listManagedCategories()).find((item) => item.id === category.id);
  assert.deepEqual({ ...renamed }, { ...category, name: 'Dining' });
  const child = required(
    (await listManagedCategories()).find((item) => item.name === 'Weekly groceries'),
  );
  assert.equal(child.parentId, category.id);
  assert.equal(child.parentName, 'Dining');
  await updateCategory(category.id, 'DINING');
  assert.equal(
    required((await listManagedCategories()).find((item) => item.id === category.id)).name,
    'DINING',
  );
  await updateCategory(category.id, 'Food');
});

test('update validates names and IDs and rejects same-type duplicates without changing data', async () => {
  const before = await listManagedCategories();
  for (const [id, name] of [
    [2, ' '],
    [2, 'x'.repeat(101)],
    [2, " O'BRIEN "],
    [999, 'Missing'],
    [-1, 'Bad ID'],
    [1.5, 'Bad ID'],
    [NaN, 'Bad ID'],
  ] as const)
    await assert.rejects(updateCategory(id, name));
  assert.deepEqual(await listManagedCategories(), before);
  await updateCategory(3, 'Food');
  assert.equal(
    required((await listManagedCategories()).find((item) => item.id === 3)).type,
    'INCOME',
  );
  await updateCategory(3, "o'brien");
  await updateCategory(2, 'x'.repeat(100));
  assert.equal(
    required((await listManagedCategories()).find((item) => item.id === 2)).name.length,
    100,
  );
  await updateCategory(2, 'Food');
});

test('a Category keeps an emoji that create and update set, and an empty emoji is none', async () => {
  await createCategory({ name: 'Coffee', type: 'EXPENSE', emoji: ' ☕ ' });
  const coffee = required((await listManagedCategories()).find((item) => item.name === 'Coffee'));
  assert.equal(coffee.emoji, '☕');
  await updateCategory(coffee.id, 'Cafes');
  assert.equal(
    required((await listManagedCategories()).find((item) => item.id === coffee.id)).emoji,
    '☕',
    'an update without an emoji keeps the emoji',
  );
  await updateCategory(coffee.id, 'Cafes', '👨‍👩‍👧‍👦');
  assert.equal(
    required((await listManagedCategories()).find((item) => item.id === coffee.id)).emoji,
    '👨‍👩‍👧‍👦',
  );
  await updateCategory(coffee.id, 'Cafes', '  ');
  assert.equal(
    required((await listManagedCategories()).find((item) => item.id === coffee.id)).emoji,
    null,
  );
  await assert.rejects(
    updateCategory(coffee.id, 'Cafes', 'x'.repeat(17)),
    /characters or fewer for the emoji/,
  );
  await assert.rejects(createCategory({ name: 'Tea', type: 'EXPENSE', emoji: 'x'.repeat(17) }));
  db.prepare('DELETE FROM categories WHERE id = ?').run(coffee.id);
});

test('typed managed Categories retain metadata in recent-first order', async () => {
  db.exec(`CREATE TABLE transactions(id INTEGER PRIMARY KEY, categoryId INTEGER, kind TEXT, date INTEGER);
    INSERT INTO transactions VALUES(100, 1, 'EXPENSE', 1), (2, 2, 'EXPENSE', 2);`);
  const rows = await listCategoriesByRecentUse('EXPENSE');
  assert.deepEqual(
    rows.slice(0, 2).map((row) => row.id),
    [2, 1],
  );
  assert.ok(rows.every((row) => row.type === 'EXPENSE'));
  assert.equal(required(rows.find((row) => row.id === 2)).parentId, 1);
  assert.equal(
    required(rows.find((row) => row.id === 2)).parentName,
    required(rows.find((row) => row.id === 1)).name,
  );
});

test('applies selected icons and remembers skips without replacing existing or inherited icons', async () => {
  await createCategory({ name: 'Home', type: 'EXPENSE', emoji: '🏠' });
  const home = required((await listManagedCategories()).find(({ name }) => name === 'Home'));
  await createCategory({ name: 'Groceries', type: 'EXPENSE', parentId: home.id });
  await createCategory({ name: 'Deposit', type: 'INCOME' });
  await createCategory({ name: 'Supermarket', type: 'EXPENSE' });
  await createCategory({ name: 'Qurbani', type: 'EXPENSE' });

  const reviewed = categoryEmojiSuggestions(await listManagedCategories(), []);
  assert.deepEqual(
    reviewed.map(({ name, emoji }) => [name, emoji]),
    [
      ['Qurbani', '🐄'],
      ['Supermarket', '🛒'],
      ['Deposit', '➕'],
    ],
  );
  const [qurbani, supermarket, deposit] = reviewed;
  await updateCategory(qurbani.id, 'Qurbani', '🐐');
  assert.equal(await applyCategoryEmojiSuggestions(reviewed, [qurbani.id, deposit.id]), 1);

  await updateCategory(supermarket.id, 'Grocery');
  const categories = await listManagedCategories();
  assert.equal(required(categories.find(({ name }) => name === 'Qurbani')).emoji, '🐐');
  assert.equal(required(categories.find(({ name }) => name === 'Deposit')).emoji, '➕');
  assert.equal(required(categories.find(({ name }) => name === 'Grocery')).emoji, null);
  assert.deepEqual(categoryEmojiSuggestions(categories, await listCategoryEmojiDismissals()), []);
});

test('matches common names outside their exported paths while preserving contextual matches', async () => {
  const { suggestCategoryEmoji } = await import('./category-emoji-suggestions.ts');
  assert.deepEqual(suggestCategoryEmoji('EXPENSE', 'Transport / Parking', 'Parking'), ['🅿️', '🚗']);
  assert.deepEqual(
    suggestCategoryEmoji('EXPENSE', 'Subscriptions / Entertainment', 'Entertainment'),
    ['📺', '🎬', '🎵'],
  );
  assert.deepEqual(suggestCategoryEmoji('EXPENSE', 'Other / Entertainment', 'Entertainment'), []);
});
