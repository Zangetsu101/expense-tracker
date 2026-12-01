import assert from 'node:assert/strict';
import { test } from 'node:test';
import { keepSelectedVisible } from './chip-order.ts';

// Each row is 100 wide with a gap of 10. Two chips of 40 fill a row, so `e` starts row 3.
const area = { rowWidth: 100, gap: 10, rows: 2 };
const ids = ['a', 'b', 'c', 'd', 'e'];
const widths = (extra: Record<string, number> = {}) =>
  new Map(ids.map((id) => [id, extra[id] ?? 40]));

test('a selected chip that shows keeps its place, also in the last row that shows', () => {
  assert.deepEqual(keepSelectedVisible(ids, 'b', widths(), area), ids);
  assert.deepEqual(keepSelectedVisible(ids, 'd', widths(), area), ids);
});

test('a hidden selected chip takes the last spot that shows', () => {
  assert.deepEqual(keepSelectedVisible(ids, 'e', widths(), area), ['a', 'b', 'c', 'e', 'd']);
});

test('the number of rows that show sets the last spot', () => {
  const oneRow = { ...area, rows: 1 };
  assert.deepEqual(keepSelectedVisible(ids, 'c', widths(), oneRow), ['a', 'c', 'b', 'd', 'e']);
  assert.deepEqual(keepSelectedVisible(ids, 'e', widths(), { ...area, rows: 3 }), ids);
});

test('a hidden selected chip that does not fit in the last spot takes an earlier spot', () => {
  assert.deepEqual(keepSelectedVisible(ids, 'e', widths({ e: 60 }), area), [
    'a',
    'b',
    'e',
    'c',
    'd',
  ]);
});

test('a hidden selected chip uses free space in the last row before it moves a chip', () => {
  // `d` is too wide for row 2, so row 2 holds only `c` and has free space.
  const order = keepSelectedVisible(ids, 'e', widths({ d: 60, e: 20 }), area);
  assert.deepEqual(order, ['a', 'b', 'c', 'e', 'd']);
});

test('the order does not change until every chip and the row width are measured', () => {
  const partial = widths();
  partial.delete('c');
  assert.deepEqual(keepSelectedVisible(ids, 'e', partial, area), ids);
  assert.deepEqual(keepSelectedVisible(ids, 'e', widths(), undefined), ids);
});

test('the order does not change without a selected chip in the list', () => {
  assert.deepEqual(keepSelectedVisible(ids, undefined, widths(), area), ids);
  assert.deepEqual(keepSelectedVisible(ids, 'z', widths(), area), ids);
});

test('a chip must leave 1 point of free space in a row, so a rounding error cannot hide it', () => {
  // `a` and `b` leave 1 point of free space in row 1, so they share the row.
  assert.deepEqual(keepSelectedVisible(ids, 'e', widths(), { ...area, rowWidth: 91 }), [
    'a',
    'b',
    'c',
    'e',
    'd',
  ]);
  // `a` and `b` fill row 1 exactly. The rule treats `b` as the start of row 2.
  const exact = { ...area, rowWidth: 90 };
  assert.deepEqual(keepSelectedVisible(ids, 'e', widths(), exact), ['a', 'e', 'b', 'c', 'd']);
});
