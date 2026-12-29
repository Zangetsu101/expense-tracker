import assert from 'node:assert/strict';
import { test } from 'node:test';
import { registerSqliteStandIn } from '../../test/node-sqlite-stand-in.ts';

registerSqliteStandIn();
const { cardDayNotes } = await import('./card-day-notes.ts');

const day = (text: string) => Date.parse(text) / 86400000;
const today = day('2026-12-29');
const text = {
  statement: 'The 20 Dec statement stays. Next statements: 28 Jan, then 28 Feb.',
  dueStays: 'The 20 Dec Bill stays due 5 Jan. The next Bill is due 12 Feb.',
  dueNow: 'The 20 Dec Bill is now due 12 Jan. The next Bill is due 12 Feb.',
  dueNext: 'The next Bill is due 12 Feb.',
};
type Days = [statementDay: number | null, dueDay: number | null];

/** The notes for a card that owes 70.00 since `owedSince`. */
function notes(from: Days, to: Days, owedSince = '2026-12-01') {
  const history = {
    card: {
      accountId: 1,
      parentAccountId: null,
      statementDay: from[0],
      dueDay: from[1],
      earlierDays: [],
      changedStatements: [],
    },
    openingBalanceMinor: 0,
    movements: [{ date: day(owedSince), changeMinor: -7000 }],
  };
  const settings = { parentAccountId: null, statementDay: to[0], dueDay: to[1] };
  const { statement, due } = cardDayNotes(history, settings, today);
  return [statement, due];
}

test('the notes say what new days do to the closed and the next statements', () => {
  const cases: [string, Days, Days, [string?, string?]][] = [
    ['no change', [20, 5], [20, 5], [undefined, undefined]],
    ['statement day', [20, 5], [28, 5], [text.statement, undefined]],
    ['due day', [20, 5], [20, 12], [undefined, text.dueStays]],
    ['both days', [20, 5], [28, 12], [text.statement, text.dueStays]],
    ['first due day', [20, null], [20, 12], [undefined, text.dueNow]],
    ['first two days', [null, null], [20, 12], [undefined, text.dueNow]],
    ['first statement day', [null, 5], [20, 5], [undefined, undefined]],
    ['no due day', [20, 5], [20, null], [undefined, undefined]],
    ['no statement day', [20, 5], [null, 12], [undefined, undefined]],
    ['invalid due day', [20, 5], [28, 32], [text.statement, undefined]],
    ['invalid statement day', [20, 5], [0, 12], [undefined, undefined]],
  ];
  for (const [name, from, to, expected] of cases) assert.deepEqual(notes(from, to), expected, name);
});

test('the due note names no open Bill when nothing is billed after the change', () => {
  assert.deepEqual(notes([20, 5], [20, 12], '2026-12-26'), [undefined, text.dueNext]);
  assert.deepEqual(notes([null, null], [20, 12], '2026-12-26'), [undefined, text.dueNext]);
});
