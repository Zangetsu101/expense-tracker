import assert from 'node:assert/strict';
import { test } from 'node:test';
import { registerHooks } from 'node:module';
import { required } from '../test/required.ts';

// The app_settings rows, by key.
const settings = new Map<string, string>();
/** Reads the setting key from the SQL text. */
const settingKey = (pattern: RegExp, sql: string) => {
  const match = pattern.exec(sql);
  assert.ok(match, `no setting key in ${sql}`);
  return match[1];
};
Object.assign(globalThis, {
  __displayRateDb: {
    getFirstAsync: async (sql: string) => {
      const value = settings.get(settingKey(/key = '(\w+)'/, sql));
      return value === undefined ? null : { value };
    },
    runAsync: async (sql: string, values: string[]) => {
      if (sql.startsWith('DELETE')) settings.delete(settingKey(/key = '(\w+)'/, sql));
      else settings.set(settingKey(/VALUES \('(\w+)'/, sql), values[0]);
    },
  },
});

registerHooks({
  resolve(specifier, context, next) {
    if (specifier === './database.ts') return { url: 'test:database', shortCircuit: true };
    return next(specifier, context);
  },
  load(url, context, next) {
    if (url === 'test:database')
      return {
        format: 'module',
        source: 'export const database = async () => globalThis.__displayRateDb;',
        shortCircuit: true,
      };
    return next(url, context);
  },
});
const {
  combinedMinor,
  combinedCategorySpending,
  displayRateSetting,
  formatDisplayRate,
  invertRate,
  needsDisplayRate,
  parseRate,
  rateFor,
  rowsInCurrency,
  usableRate,
} = await import('./display-rate.ts');
const { saveDisplayRate, getDisplayRate } = await import('./display-rate-store.ts');
const { subscribeDataChanges } = await import('./data-changes.ts');

const rate = { base: 'USD', quote: 'BDT', rate: 100 };
test('combined totals require an exact pair and explicit rate', () => {
  const rows = [
    { currencyCode: 'USD', amountMinor: 100 },
    { currencyCode: 'BDT', amountMinor: 10000 },
  ];
  assert.equal(combinedMinor(rows, null), null);
  assert.equal(combinedMinor(rows, rate), 200);
  assert.equal(combinedMinor([...rows, { currencyCode: 'EUR', amountMinor: 100 }], rate), null);
  assert.equal(combinedMinor(rows, { ...rate, quote: 'EUR' }), null);
  assert.equal(combinedMinor(rows, { ...rate, rate: 0 }), null);
  assert.equal(combinedMinor([rows[0]], null), 100);
  assert.equal(combinedMinor(rows, { ...rate, rate: Number.MIN_VALUE }), null);
});

test('category totals convert quote-only and shared categories into base currency', () => {
  const spending = [
    { categoryId: 1, categoryName: 'Food', currencyCode: 'BDT', amountMinor: 10000 },
    { categoryId: 1, categoryName: 'Food', currencyCode: 'USD', amountMinor: 100 },
    { categoryId: 2, categoryName: 'Rent', currencyCode: 'BDT', amountMinor: 5000 },
  ];
  assert.deepEqual(
    combinedCategorySpending(spending, rate).map(({ categoryId, amountMinor }) => [
      categoryId,
      amountMinor,
    ]),
    [
      [1, 200],
      [2, 50],
    ],
  );
  assert.deepEqual(combinedCategorySpending(spending, null), []);
  assert.deepEqual(
    combinedCategorySpending(
      [...spending, { categoryId: 3, categoryName: 'Other', currencyCode: 'EUR', amountMinor: 10 }],
      rate,
    ),
    [],
  );
});

test('save writes only the displayRate row and can clear the rate', async () => {
  settings.set('favoriteAccountId', '7');
  let changes = 0;
  const unsubscribe = subscribeDataChanges(() => changes++);
  await saveDisplayRate(rate);
  assert.equal(changes, 1);
  assert.deepEqual(JSON.parse(required(settings.get('displayRate'))), rate);
  assert.deepEqual(await getDisplayRate(), rate);
  await saveDisplayRate(null);
  assert.equal(settings.has('displayRate'), false);
  assert.equal(await getDisplayRate(), null);
  assert.equal(changes, 2);
  assert.equal(settings.get('favoriteAccountId'), '7');
  await assert.rejects(saveDisplayRate({ ...rate, rate: Infinity }));
  assert.equal(changes, 2);
  unsubscribe();
});

test('usableRate keeps a valid Display Rate only', () => {
  const rate = { base: 'USD', quote: 'BDT', rate: 120 };
  assert.equal(usableRate(rate), rate);
  assert.equal(usableRate({ ...rate, rate: 0 }), null);
  assert.equal(usableRate(null), null);
});

test('rowsInCurrency converts each row at the Display Rate, or leaves out the other Currencies', () => {
  const rate = { base: 'USD', quote: 'BDT', rate: 120 };
  const rows = [
    { currencyCode: 'BDT', amountMinor: 1_000, date: 1 },
    { currencyCode: 'USD', amountMinor: 10, date: 2 },
  ];
  assert.deepEqual(rowsInCurrency(rows, rate, 'BDT'), {
    rows: [
      { currencyCode: 'BDT', amountMinor: 1_000, date: 1 },
      { currencyCode: 'BDT', amountMinor: 1_200, date: 2 },
    ],
    leftOutOthers: false,
  });
  assert.deepEqual(rowsInCurrency(rows, null, 'BDT'), {
    rows: [{ currencyCode: 'BDT', amountMinor: 1_000, date: 1 }],
    leftOutOthers: true,
  });
  assert.equal(rowsInCurrency(rows.slice(0, 1), null, 'BDT').leftOutOthers, false);
});

test('a link to set a Display Rate helps only with two Currencies and no rate for them', () => {
  assert.equal(needsDisplayRate(['BDT', 'USD', 'BDT'], null), true);
  assert.equal(needsDisplayRate(['BDT', 'USD'], rate), false);
  assert.equal(needsDisplayRate(['BDT', 'USD'], { ...rate, base: 'EUR' }), true);
  assert.equal(needsDisplayRate(['BDT', 'USD'], { ...rate, rate: 0 }), true);
  assert.equal(needsDisplayRate(['BDT'], null), false);
  assert.equal(needsDisplayRate(['BDT', 'USD', 'EUR'], null), false);
});

test('the setting starts on the saved rate when it converts the two Currencies', () => {
  assert.deepEqual(displayRateSetting(['BDT', 'USD'], 'BDT', null), {
    kind: 'active',
    start: { base: 'USD', quote: 'BDT', rate: null },
    unused: [],
  });
  assert.deepEqual(displayRateSetting(['USD', 'BDT'], 'USD', null), {
    kind: 'active',
    start: { base: 'BDT', quote: 'USD', rate: null },
    unused: [],
  });
  const flipped = { base: 'BDT', quote: 'USD', rate: 0.0082 };
  assert.deepEqual(displayRateSetting(['BDT', 'USD'], 'BDT', flipped), {
    kind: 'active',
    start: flipped,
    unused: [],
  });
});

test('the setting names the Currencies of a saved rate that no account uses', () => {
  const euro = { base: 'EUR', quote: 'BDT', rate: 140 };
  assert.deepEqual(displayRateSetting(['BDT', 'USD'], 'BDT', euro), {
    kind: 'active',
    start: { base: 'USD', quote: 'BDT', rate: null },
    unused: ['EUR'],
  });
  assert.deepEqual(displayRateSetting(['BDT'], 'BDT', euro), {
    kind: 'active',
    start: euro,
    unused: ['EUR'],
  });
  assert.deepEqual(displayRateSetting(['BDT'], 'BDT', rate), {
    kind: 'active',
    start: rate,
    unused: ['USD'],
  });
});

test('the setting hides with one Currency and no rate, and is disabled with three', () => {
  assert.deepEqual(displayRateSetting(['BDT'], 'BDT', null), { kind: 'hidden' });
  assert.deepEqual(displayRateSetting([], 'BDT', null), { kind: 'hidden' });
  assert.deepEqual(displayRateSetting(['BDT', 'USD', 'EUR'], 'BDT', rate), { kind: 'disabled' });
});

test('a main Currency that no account uses gives the first Currency as the quote', () => {
  assert.deepEqual(displayRateSetting(['USD', 'EUR'], 'BDT', null), {
    kind: 'active',
    start: { base: 'USD', quote: 'EUR', rate: null },
    unused: [],
  });
});

test('rates read in one direction, invert without drift, and format like Transfer rates', () => {
  assert.equal(rateFor(rate, 'USD'), 100);
  assert.equal(rateFor(rate, 'BDT'), 0.01);
  assert.equal(invertRate(122.5), 0.00816327);
  assert.equal(invertRate(invertRate(122.5)), 122.5);
  assert.equal(formatDisplayRate({ base: 'USD', quote: 'BDT', rate: 122.5 }), '1 USD = 122.50 BDT');
  assert.equal(
    formatDisplayRate({ base: 'BDT', quote: 'USD', rate: 0.00816327 }),
    '1 BDT = 0.0082 USD',
  );
});

test('a typed rate must be a plain number above zero', () => {
  assert.equal(parseRate('122.5'), 122.5);
  assert.equal(parseRate('.5'), 0.5);
  assert.equal(parseRate(''), null);
  assert.equal(parseRate('0'), null);
  assert.equal(parseRate('1.2.3'), null);
  assert.equal(parseRate('-3'), null);
  assert.equal(parseRate('1e3'), null);
  assert.equal(parseRate('.'), null);
});
