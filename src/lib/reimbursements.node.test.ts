import assert from 'node:assert/strict';
import { test } from 'node:test';
import { evenSplitShares } from './reimbursements.ts';

test('splits evenly in minor units among the selected people and the user', () => {
  assert.deepEqual(evenSplitShares(100, [1, 2]), [
    { personId: 1, amountMinor: 34 },
    { personId: 2, amountMinor: 33 },
  ]);
  assert.deepEqual(evenSplitShares(2, [1, 2, 3]), [
    { personId: 1, amountMinor: 1 },
    { personId: 2, amountMinor: 1 },
    { personId: 3, amountMinor: 0 },
  ]);
});
