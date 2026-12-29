import assert from 'node:assert/strict';
import { test } from 'node:test';
import { registerHooks } from 'node:module';
registerHooks({
  resolve(specifier, context, next) {
    if (specifier === './database.ts') return { url: 'test:dates', shortCircuit: true };
    return next(specifier, context);
  },
  load(url, context, next) {
    if (url === 'test:dates')
      return {
        format: 'module',
        source: `export const database = () => {}; export const epochDay = (d) => Math.floor(Date.UTC(d.getFullYear(),d.getMonth(),d.getDate())/86400000);`,
        shortCircuit: true,
      };
    return next(url, context);
  },
});
const { billPhase, calculateCardBill } = await import('./credit-cards.ts');
const day = (text: string) => Date.parse(text) / 86400000;
const card = {
  accountId: 2,
  parentAccountId: 1,
  statementDay: 20,
  dueDay: 5,
  earlierDays: [],
  changedStatements: [],
};
const movement = (date: string, changeMinor: number) => ({ date: day(date), changeMinor });
test('statement-day purchases are billed; newer spending is separate and partial settlement pays the bill', () => {
  const bill = calculateCardBill(
    card,
    -10000,
    [
      movement('2026-10-20', -2000),
      movement('2026-10-21', -4000),
      movement('2026-10-25', 5000),
      movement('2026-11-10', -9000),
    ],
    day('2026-11-06'),
  );
  assert.equal(bill.statementMinor, 12000);
  assert.equal(bill.beforeFirstStatement, false);
  assert.equal(bill.billMinor, 7000);
  assert.equal(bill.owedMinor, 11000);
  assert.equal(bill.unbilledMinor, 4000);
  assert.equal(bill.statements?.last.statementDate, day('2026-10-20'));
  assert.equal(bill.dueDate, day('2026-11-05'));
  assert.equal(bill.overdue, true);
});
test('statement and due days clamp in short months, and due date itself is not overdue', () => {
  const bill = calculateCardBill(
    { ...card, statementDay: 31, dueDay: 31 },
    -500,
    [],
    day('2026-03-15'),
  );
  assert.equal(bill.statements?.last.statementDate, day('2026-02-28'));
  assert.equal(bill.statements?.next.statementDate, day('2026-03-31'));
  assert.equal(bill.beforeFirstStatement, false);
  assert.equal(bill.dueDate, day('2026-03-31'));
  assert.equal(bill.overdue, false);
  assert.equal(calculateCardBill(card, -500, [], day('2026-11-05')).overdue, false);
});
test('unscheduled cards bill all owed and overpayments remain credit', () => {
  const settings = { ...card, statementDay: null, dueDay: null };
  const unscheduled = calculateCardBill(settings, -1500, [], day('2026-11-01'));
  assert.equal(unscheduled.billMinor, 1500);
  assert.equal(unscheduled.statementMinor, 0);
  assert.equal(unscheduled.statements, null);
  const paid = calculateCardBill(card, -1000, [movement('2026-10-25', 1500)], day('2026-11-01'));
  assert.equal(paid.creditMinor, 500);
  assert.equal(paid.billMinor, 0);
  assert.equal(paid.owedMinor, 0);
  assert.equal(paid.overdue, false);
});
test('refunds pay down a bill, and changes to historical purchases recalculate it', () => {
  const now = day('2026-11-01');
  assert.equal(
    calculateCardBill(card, 0, [movement('2026-10-19', -4000), movement('2026-10-22', 1000)], now)
      .billMinor,
    3000,
  );
  assert.equal(
    calculateCardBill(card, 0, [movement('2026-10-19', -2500), movement('2026-10-22', 1000)], now)
      .billMinor,
    1500,
  );
});

test('the statement closes on the statement day itself', () => {
  const bill = calculateCardBill(card, 0, [movement('2026-10-20', -2000)], day('2026-10-20'));
  assert.equal(bill.billMinor, 2000);
  assert.equal(bill.statements?.last.statementDate, day('2026-10-20'));
});

test('a due day later than the statement day stays in the statement month', () => {
  const sameMonth = { ...card, statementDay: 5, dueDay: 25 };
  const beforeDue = calculateCardBill(sameMonth, -1000, [], day('2026-10-10'));
  assert.equal(beforeDue.dueDate, day('2026-10-25'));
  assert.equal(beforeDue.overdue, false);
  const afterDue = calculateCardBill(sameMonth, -1000, [], day('2026-11-03'));
  assert.equal(afterDue.dueDate, day('2026-10-25'));
  assert.equal(afterDue.overdue, true);
});

test('without a statement day, the Bill is due on the due day of this month', () => {
  const settings = { ...card, statementDay: null, dueDay: 31 };
  const bill = calculateCardBill(settings, -1000, [], day('2026-11-10'));
  assert.equal(bill.dueDate, day('2026-11-30'));
  assert.equal(bill.overdue, false);
});

test('settling the statement leaves newer purchases unbilled and is not overdue', () => {
  const bill = calculateCardBill(
    card,
    -1000,
    [movement('2026-10-21', -500), movement('2026-10-25', 1000)],
    day('2026-11-06'),
  );
  assert.equal(bill.billMinor, 0);
  assert.equal(bill.owedMinor, 500);
  assert.equal(bill.unbilledMinor, 500);
  assert.equal(bill.overdue, false);
});

test('a new card with spending only after the last statement has no Bill yet and names its first statement', () => {
  const bill = calculateCardBill(
    { ...card, statementDay: 28, dueDay: 12 },
    0,
    [movement('2026-11-29', -120000)],
    day('2026-11-29'),
  );
  assert.equal(bill.beforeFirstStatement, true);
  assert.equal(bill.statementMinor, 0);
  assert.equal(bill.owedMinor, 120000);
  assert.equal(bill.unbilledMinor, 120000);
  assert.equal(bill.statements?.next.statementDate, day('2026-12-28'));
});

test('a card with no opening amount has a statement once it has spending on or before the statement date', () => {
  const bill = calculateCardBill(card, 0, [movement('2026-10-19', -800)], day('2026-11-01'));
  assert.equal(bill.beforeFirstStatement, false);
  assert.equal(bill.statementMinor, 800);
});

test('the phase of the Bill is open while a Bill is left or without a statement day, none-yet before the first statement, and settled otherwise', () => {
  const open = calculateCardBill(card, 0, [movement('2026-10-19', -800)], day('2026-11-01'));
  const unscheduled = calculateCardBill(
    { ...card, statementDay: null },
    0,
    [movement('2026-10-19', -800)],
    day('2026-11-01'),
  );
  const noBillYet = calculateCardBill(card, 0, [movement('2026-10-29', -800)], day('2026-11-01'));
  const nothingOwedOnStatement = calculateCardBill(
    card,
    -800,
    [movement('2026-10-01', 800)],
    day('2026-11-01'),
  );
  const openedWithCredit = calculateCardBill(
    card,
    500,
    [movement('2026-10-25', -800)],
    day('2026-11-01'),
  );
  assert.deepEqual(billPhase(open), { phase: 'open' });
  assert.deepEqual(billPhase(unscheduled), { phase: 'open' });
  assert.deepEqual(billPhase({ ...unscheduled, billMinor: 0, owedMinor: 0 }), { phase: 'open' });
  assert.deepEqual(billPhase(noBillYet), {
    phase: 'none-yet',
    firstStatementDate: day('2026-11-20'),
  });
  assert.deepEqual(billPhase(nothingOwedOnStatement), {
    phase: 'settled',
    statementDate: day('2026-10-20'),
  });
  assert.deepEqual(billPhase(openedWithCredit), {
    phase: 'settled',
    statementDate: day('2026-10-20'),
  });
});
