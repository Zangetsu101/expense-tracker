import assert from 'node:assert/strict';
import { test } from 'node:test';
import { fitChips } from './chip-order.ts';

// Each row is 100 wide with a gap of 10. Two chips of 40 fill a row, so `e` starts row 3.
const area = { rowWidth: 100, gap: 10, rows: 2 };
const ids = ['a', 'b', 'c', 'd', 'e'];
const widths = (extra: Record<string, number> = {}) =>
  new Map(ids.map((id) => [id, extra[id] ?? 40]));

test('fitChips returns only the chips that fit without requiring widths beyond the overflow point', () => {
  const partial = new Map([
    ['a', 40],
    ['b', 40],
    ['c', 40],
    ['d', 40],
    ['e', 40],
  ]);
  assert.deepEqual(fitChips(['a', 'b', 'c', 'd', 'e', 'f', 'g'], undefined, partial, area), {
    visible: ['a', 'b', 'c', 'd'],
    missing: [],
  });
});

test('fitChips keeps a visible selected chip in place and promotes a clipped selected chip', () => {
  assert.deepEqual(fitChips(ids, 'b', widths(), area), {
    visible: ['a', 'b', 'c', 'd'],
    missing: [],
  });
  assert.deepEqual(fitChips(ids, 'd', widths(), area), {
    visible: ['a', 'b', 'c', 'd'],
    missing: [],
  });
  assert.deepEqual(fitChips(ids, 'e', widths(), area), {
    visible: ['a', 'b', 'c', 'e'],
    missing: [],
  });
  assert.deepEqual(fitChips(ids, 'e', widths({ e: 60 }), area), {
    visible: ['a', 'b', 'e'],
    missing: [],
  });
  assert.deepEqual(fitChips(ids, 'e', widths({ d: 60, e: 20 }), area), {
    visible: ['a', 'b', 'c', 'e'],
    missing: [],
  });
});

test('fitChips respects row count and ignores absent or undefined selection', () => {
  assert.deepEqual(fitChips(ids, 'c', widths(), { ...area, rows: 1 }), {
    visible: ['a', 'c'],
    missing: [],
  });
  assert.deepEqual(fitChips(ids, 'e', widths(), { ...area, rows: 3 }), {
    visible: ['a', 'b', 'c', 'd', 'e'],
    missing: [],
  });
  assert.deepEqual(fitChips(ids, 'z', widths(), area), {
    visible: ['a', 'b', 'c', 'd'],
    missing: [],
  });
});

test('fitChips reports missing widths when packing stops early or selected chip is unmeasured', () => {
  const partial = new Map([
    ['a', 40],
    ['b', 40],
  ]);
  assert.deepEqual(fitChips(ids, 'e', partial, area), {
    visible: ['a', 'b'],
    missing: ['c', 'd', 'e'],
  });

  const withoutSelected = new Map([
    ['a', 40],
    ['b', 40],
    ['c', 40],
    ['d', 40],
    ['e', 40],
  ]);
  assert.deepEqual(fitChips([...ids, 'f'], 'f', withoutSelected, area), {
    visible: ['a', 'b', 'c', 'd'],
    missing: ['f'],
  });

  const nonContiguous = new Map([
    ['a', 40],
    ['b', 40],
    ['d', 40],
  ]);
  assert.deepEqual(fitChips(ids, 'e', nonContiguous, area), {
    visible: ['a', 'b'],
    missing: ['c', 'e'],
  });
});

test('fitChips evicts all prior chips when a wide selected chip needs the whole row', () => {
  assert.deepEqual(fitChips(ids, 'e', widths({ e: 90 }), { ...area, rows: 1 }), {
    visible: ['e'],
    missing: [],
  });
});

test('fitChips clamps wide chips to rowWidth and honors the 1pt rounding slack', () => {
  assert.deepEqual(
    fitChips(
      ['a', 'b'],
      undefined,
      new Map([
        ['a', 200],
        ['b', 40],
      ]),
      area,
    ),
    {
      visible: ['a', 'b'],
      missing: [],
    },
  );
  // `a` and `b` leave 1 point of free space in row 1, so they share the row.
  assert.deepEqual(fitChips(ids, 'e', widths(), { ...area, rowWidth: 91 }), {
    visible: ['a', 'b', 'c', 'e'],
    missing: [],
  });
  // `a` and `b` fill row 1 exactly. The rule treats `b` as the start of row 2.
  assert.deepEqual(fitChips(ids, 'e', widths(), { ...area, rowWidth: 90 }), {
    visible: ['a', 'e'],
    missing: [],
  });
});
