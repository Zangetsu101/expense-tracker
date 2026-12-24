import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';

test('a test must leave valid data, or call skipLedgerCheck() and leave invalid data', () => {
  const suite = fileURLToPath(new URL('./fresh-database-failing-suite.ts', import.meta.url));
  const { stdout } = spawnSync(process.execPath, ['--test-reporter=tap', suite], {
    // With this variable, the suite would report to this test run and not to its own output.
    env: { ...process.env, NODE_TEST_CONTEXT: undefined },
    encoding: 'utf8',
  });
  assert.deepEqual(stdout.match(/^(not )?ok .*/gm), [
    'ok 1 - valid data',
    'ok 2 - invalid data with skipLedgerCheck()',
    'ok 3 - valid data with a read fault',
    'ok 4 - valid data with a write that stops before its Leg',
    'ok 5 - valid data with a write that did not start',
    'ok 6 - no write from the test before',
    'not ok 7 - invalid data',
    'not ok 8 - valid data with skipLedgerCheck()',
  ]);
  assert.match(stdout, /The data has a Credit Card with an invalid payer: 2/);
});
