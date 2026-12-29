import assert from 'node:assert/strict';
import { afterEach, beforeEach, mock, test } from 'node:test';
import { registerSqliteStandIn } from '../test/node-sqlite-stand-in.ts';
import { required } from '../test/required.ts';
import {
  changeStatement,
  changeUsualDays,
  recentStatements,
  resetStatement,
  type CardDates,
} from './card-dates.ts';
import { isoDay, monthIndex } from './periods.ts';

registerSqliteStandIn();
const { addAccounts, addExpense, creditCard, replaceAccounts } =
  await import('../test/app-data.ts');
const { freshDatabase } = await import('../test/fresh-database.ts');
const { updateAccount } = await import('./accounts.ts');
const { billWithDates, cardHistory, creditCardBills, saveStatement, saveStatementReset } =
  await import('./credit-cards.ts');

const day = (text: string) => Date.parse(text) / 86400000;
const month = (text: string) => monthIndex(day(`${text}-01`));
const today = day('2026-12-29');
const usual: CardDates = { statementDay: 20, dueDay: 5, earlierDays: [], changedStatements: [] };

/** The dates of the last and the next two statements: "statement date, due date". */
function shown(dates: CardDates, on = today) {
  const statements = required(recentStatements(dates, on), 'statements');
  return [statements.last, statements.next, statements.following].map(
    ({ statementDate, dueDate }) =>
      `${isoDay(statementDate)}, ${dueDate === null ? 'none' : isoDay(dueDate)}`,
  );
}
const move = (dates: CardDates, name: string, statement: string, due: string | null) =>
  changeStatement(dates, {
    month: month(name),
    statementDate: day(statement),
    dueDate: due === null ? null : day(due),
  });
const setDays = (
  dates: CardDates,
  statementDay: number | null,
  dueDay: number | null,
  on = today,
) => changeUsualDays(dates, { statementDay, dueDay }, on);

test('a changed month keeps its own dates and the other months keep the usual ones', () => {
  const moved = move(usual, '2026-12', '2026-12-23', '2027-01-07');
  assert.deepEqual(shown(moved), [
    '2026-12-23, 2027-01-07',
    '2027-01-20, 2027-02-05',
    '2027-02-20, 2027-03-05',
  ]);
  assert.deepEqual(resetStatement(moved, month('2026-12')), usual);
});

test('a statement that moves into the future is the next one, and one that moves to the past is closed', () => {
  assert.deepEqual(shown(move(usual, '2026-12', '2026-12-30', '2027-01-05')), [
    '2026-11-20, 2026-12-05',
    '2026-12-30, 2027-01-05',
    '2027-01-20, 2027-02-05',
  ]);
  assert.deepEqual(shown(move(usual, '2027-01', '2026-12-29', '2027-01-05')), [
    '2026-12-29, 2027-01-05',
    '2027-02-20, 2027-03-05',
    '2027-03-20, 2027-04-05',
  ]);
});

test('the last statement can be one of a later month that already closed', () => {
  const january = move(usual, '2027-01', '2026-12-29', '2027-01-05');
  const february = move(january, '2027-02', '2026-12-30', '2027-01-05');
  assert.deepEqual(shown(february, day('2026-12-30')), [
    '2026-12-30, 2027-01-05',
    '2027-03-20, 2027-04-05',
    '2027-04-20, 2027-05-05',
  ]);
});

test('the usual dates of a month are not stored as a change', () => {
  const moved = move(usual, '2026-12', '2026-12-23', '2027-01-05');
  assert.deepEqual(moved.changedStatements, [
    { month: month('2026-12'), statementDate: day('2026-12-23'), dueDate: null },
  ]);
  assert.deepEqual(move(moved, '2026-12', '2026-12-20', '2027-01-05'), usual);
  assert.deepEqual(move(usual, '2026-12', '2026-12-20', '2027-01-07').changedStatements, [
    { month: month('2026-12'), statementDate: null, dueDate: day('2027-01-07') },
  ]);
});

test('a statement stays between the ones around it, and its due date comes after it', () => {
  assert.throws(() => move(usual, '2026-12', '2026-11-20', '2027-01-05'), /must close after/);
  assert.throws(() => move(usual, '2026-12', '2027-01-20', '2027-02-05'), /must close after/);
  assert.throws(() => move(usual, '2026-12', '2026-12-23', '2026-12-23'), /due date must be after/);
  const early = move(
    move(usual, '2026-12', '2026-12-10', '2027-01-05'),
    '2027-01',
    '2026-12-15',
    '2027-01-05',
  );
  assert.throws(() => resetStatement(early, month('2026-12')), /must close after/);
});

test('a new statement day starts from the next statement and closed statements keep their dates', () => {
  const cases: [string, number, string[]][] = [
    ['2026-12-29', 28, ['2026-12-20', '2027-01-28', '2027-02-28']],
    ['2026-12-29', 10, ['2026-12-20', '2027-01-10', '2027-02-10']],
    ['2026-12-18', 28, ['2026-11-20', '2026-12-28', '2027-01-28']],
    // 10 December is in the past and 18 December is today, so December keeps the old day.
    ['2026-12-18', 10, ['2026-11-20', '2026-12-20', '2027-01-10']],
    ['2026-12-18', 18, ['2026-11-20', '2026-12-20', '2027-01-18']],
  ];
  for (const [on, statementDay, dates] of cases)
    assert.deepEqual(
      shown(setDays(usual, statementDay, 5, day(on)), day(on)).map((text) => text.slice(0, 10)),
      dates,
      `${on} to day ${statementDay}`,
    );
});

test('a closed statement keeps the days that it had after more than one change', () => {
  const january = day('2027-01-29');
  const twice = setDays(setDays(usual, 28, 5), 15, 5, january);
  // The January statement moves into the future, so the December one is the last again.
  const moved = move(twice, '2027-01', '2027-01-30', '2027-02-05');
  assert.deepEqual(shown(moved, january), [
    '2026-12-20, 2027-01-05',
    '2027-01-30, 2027-02-05',
    '2027-02-15, 2027-03-05',
  ]);
});

test('a change back before the next statement restores the original dates', () => {
  assert.deepEqual(setDays(setDays(usual, 28, 12), 20, 5), usual);
});

test('a next statement that the user moved stays, and a new day keeps the statements in order', () => {
  const moved = move(usual, '2027-01', '2027-02-05', '2027-03-05');
  assert.deepEqual(shown(setDays(moved, 28, 5)), [
    '2026-12-20, 2027-01-05',
    '2027-02-05, 2027-03-05',
    '2027-02-28, 2027-03-05',
  ]);
  const early = setDays(moved, 3, 5);
  assert.deepEqual(shown(early, day('2027-02-10')), [
    '2027-02-05, 2027-03-05',
    '2027-02-20, 2027-03-05',
    '2027-03-03, 2027-03-05',
  ]);
  // Here the moved January statement comes after the next one, which is the December statement.
  const twoMoved = move(moved, '2026-12', '2026-12-30', '2027-01-05');
  assert.deepEqual(shown(setDays(twoMoved, 3, 5), day('2027-02-10')), [
    '2027-02-05, 2027-03-05',
    '2027-02-20, 2027-03-05',
    '2027-03-03, 2027-03-05',
  ]);
  // The new statement day waits for March, and the new due day starts from the next statement.
  assert.deepEqual(shown(setDays(early, 3, 12), day('2027-02-10')), [
    '2027-02-05, 2027-02-12',
    '2027-02-20, 2027-03-12',
    '2027-03-03, 2027-03-12',
  ]);
});

test('a new due day starts from the next statement', () => {
  assert.deepEqual(shown(setDays(usual, 20, 12)), [
    '2026-12-20, 2027-01-05',
    '2027-01-20, 2027-02-12',
    '2027-02-20, 2027-03-12',
  ]);
  assert.deepEqual(shown(setDays(usual, 28, 12)), [
    '2026-12-20, 2027-01-05',
    '2027-01-28, 2027-02-12',
    '2027-02-28, 2027-03-12',
  ]);
});

test('a first due day or statement day applies at once, also to the last statement', () => {
  const withoutDue = setDays(usual, 28, null);
  assert.deepEqual(shown(withoutDue), ['2026-12-20, none', '2027-01-28, none', '2027-02-28, none']);
  assert.deepEqual(shown(setDays(withoutDue, 28, 12)), [
    '2026-12-20, 2027-01-12',
    '2027-01-28, 2027-02-12',
    '2027-02-28, 2027-03-12',
  ]);
  const withoutStatement = setDays(move(usual, '2026-12', '2026-12-23', '2027-01-07'), null, 5);
  assert.equal(recentStatements(withoutStatement, today), null);
  assert.deepEqual(setDays(withoutStatement, 20, 5), usual);
});

test('without a due day, a card forgets the due dates that the user changed', () => {
  const moved = move(
    move(usual, '2026-12', '2026-12-20', '2027-01-07'),
    '2027-01',
    '2027-01-23',
    '2027-02-09',
  );
  assert.deepEqual(shown(setDays(setDays(moved, 20, null), 20, 5)), [
    '2026-12-20, 2027-01-05',
    '2027-01-23, 2027-02-05',
    '2027-02-20, 2027-03-05',
  ]);
});

test('the usual due date replaces a changed due date when a new statement day moves its statement to or past it', () => {
  const moved = move(usual, '2027-01', '2027-01-20', '2027-01-25');
  assert.equal(shown(setDays(moved, 25, 5))[1], '2027-01-25, 2027-02-05');
  const later = setDays(moved, 28, 5);
  assert.equal(shown(later)[1], '2027-01-28, 2027-02-05');
  // The change is gone, so an earlier statement day does not bring it back.
  assert.equal(shown(setDays(later, 22, 5))[1], '2027-01-22, 2027-02-05');
});

test('a changed statement date that is equal to a new usual date is not a change', () => {
  const moved = move(usual, '2027-01', '2027-01-28', '2027-02-05');
  assert.equal(shown(setDays(setDays(moved, 28, 5), 25, 5))[1], '2027-01-25, 2027-02-05');
});

const now = new Date(2026, 11, 29, 12);
beforeEach(async () => {
  mock.timers.enable({ apis: ['Date'], now });
  await freshDatabase();
});
afterEach(() => mock.timers.reset());

/** Adds a card that owes 73.50 on 15 December and 42.00 more from 21 December. */
async function addVisa() {
  const visa = creditCard('Visa', null, '0', { statementDay: 20, dueDay: 5 });
  const [id] = await replaceAccounts(visa);
  await addExpense(id, 7350, new Date(2026, 11, 15, 12));
  await addExpense(id, 4200, new Date(2026, 11, 21, 12));
  return { id, visa };
}
async function shownBill() {
  const [bill] = await creditCardBills(today);
  const { billMinor, unbilledMinor, dueDate } = bill;
  const { last, next } = required(bill.statements, 'statements');
  return {
    billMinor,
    unbilledMinor,
    dates: [last.statementDate, dueDate, next.statementDate].map((date) => isoDay(required(date))),
  };
}
const december = {
  month: month('2026-12'),
  statementDate: day('2026-12-23'),
  dueDate: day('2027-01-07'),
};
const usualBill = {
  billMinor: 7350,
  unbilledMinor: 4200,
  dates: ['2026-12-20', '2027-01-05', '2027-01-20'],
};

test('saved dates change the Bill, as the preview shows, and a reset puts the usual Bill back', async () => {
  const { id } = await addVisa();
  assert.deepEqual(await shownBill(), usualBill);
  const history = await cardHistory(id, today);
  const preview = billWithDates(history, changeStatement(history.card, december), today);
  assert.equal(preview.billMinor, 11550);
  assert.equal(preview.dueDate, day('2027-01-07'));
  await saveStatement(id, december);
  assert.deepEqual(await shownBill(), {
    billMinor: 11550,
    unbilledMinor: 0,
    dates: ['2026-12-23', '2027-01-07', '2027-01-20'],
  });
  await saveStatementReset(id, december.month);
  assert.deepEqual(await shownBill(), usualBill);
});

test('an edit of the Account keeps the open Bill and starts new days from the next statement', async () => {
  const { id, visa } = await addVisa();
  await saveStatement(id, december);
  const card = { parentAccountId: null, statementDay: 28, dueDay: 12 };
  await updateAccount(id, { ...visa, kind: 'CREDIT_CARD', card });
  assert.deepEqual(await shownBill(), {
    billMinor: 11550,
    unbilledMinor: 0,
    dates: ['2026-12-23', '2027-01-07', '2027-01-28'],
  });
});

test('new days of one card keep its closed statement and do not change another card', async () => {
  const { id, visa } = await addVisa();
  await addAccounts(creditCard('Mastercard', null, '0', { statementDay: 10, dueDay: 1 }));
  const card = { parentAccountId: null, statementDay: 28, dueDay: 12 };
  await updateAccount(id, { ...visa, kind: 'CREDIT_CARD', card });
  const bills = await creditCardBills(today);
  assert.deepEqual(
    bills.map((bill) => shown(bill)[0]),
    ['2026-12-20, 2027-01-05', '2026-12-10, 2027-01-01'],
  );
  assert.equal(shown(bills[0])[1], '2027-01-28, 2027-02-12');
  assert.equal(shown(bills[1])[1], '2027-01-10, 2027-02-01');
});

test('the user can clear the due day of a card with a changed due date', async () => {
  const { id, visa } = await addVisa();
  await saveStatement(id, { ...december, statementDate: day('2026-12-20') });
  const card = { parentAccountId: null, statementDay: 20, dueDay: null };
  await updateAccount(id, { ...visa, kind: 'CREDIT_CARD', card });
  const [bill] = await creditCardBills(today);
  assert.equal(bill.statements?.last.statementDate, day('2026-12-20'));
  assert.equal(bill.dueDate, null);
});

test('an Account that is no longer a card forgets its dates', async () => {
  const { id, visa } = await addVisa();
  await saveStatement(id, december);
  await updateAccount(id, { ...visa, kind: 'LIQUID' });
  await updateAccount(id, visa);
  assert.deepEqual(await shownBill(), usualBill);
});
