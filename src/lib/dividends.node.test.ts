import assert from 'node:assert/strict';
import { test } from 'node:test';
import { assertGuardMatchesSql } from '../test/account-kind-fixtures.ts';
import { dividendDestinationSql, isDividendDestination } from './dividends.ts';

test('the Dividend destination guard and SQL accept the same Accounts', async () => {
  assert.deepEqual(
    await assertGuardMatchesSql(isDividendDestination, dividendDestinationSql),
    [1, 2],
  );
});
