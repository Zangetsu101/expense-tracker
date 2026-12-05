import assert from 'node:assert/strict';
import { test } from 'node:test';
import { activeCurrencySummary, byMainCurrency, currencySymbol } from './currency.ts';

test('currencySymbol keeps each Currency apart', () => {
  assert.equal(currencySymbol('BDT'), '৳');
  assert.equal(currencySymbol('USD'), '$');
  assert.equal(currencySymbol('CAD'), 'CAD ', 'CAD does not share the $ of USD');
  assert.equal(currencySymbol('XYZ'), 'XYZ ');
});

test('byMainCurrency puts the main Currency first and the others in code order', () => {
  assert.deepEqual(['USD', 'EUR', 'BDT'].sort(byMainCurrency('USD')), ['USD', 'BDT', 'EUR']);
});

test('activeCurrencySummary leaves out the Currencies of archived Accounts', () => {
  const summary = activeCurrencySummary([
    { currencyCode: 'BDT', isFavorite: 1, archived: false },
    { currencyCode: 'USD', isFavorite: 0, archived: true },
  ]);
  assert.deepEqual(summary.currencies, ['BDT']);
  assert.deepEqual(summary.active, [{ currencyCode: 'BDT', isFavorite: 1, archived: false }]);
});
