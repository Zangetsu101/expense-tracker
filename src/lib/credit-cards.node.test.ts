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
const { billSummary, calculateCardBill, firstBillDate, settlementLink } =
  await import('./credit-cards.ts');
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

const unscheduledCard = { ...card, statementDay: null, dueDay: null };
const today = day('2026-11-01');
const oldPurchase = movement('2026-10-19', -800);
const newPurchase = movement('2026-10-29', -300);

test('an open Bill shows its amount and its due date, and is overdue the day after that date', () => {
  const movements = [oldPurchase, newPurchase];
  const summary = {
    phase: 'open',
    label: 'Bill',
    amountMinor: 800,
    status: null,
    statementDate: day('2026-10-20'),
  };
  assert.deepEqual(billSummary(calculateCardBill(card, 0, movements, day('2026-11-05'))), {
    ...summary,
    date: { day: day('2026-11-05'), overdue: false, label: 'Due', longLabel: 'Due' },
    tone: 'due',
  });
  assert.deepEqual(billSummary(calculateCardBill(card, 0, movements, day('2026-11-06'))), {
    ...summary,
    date: { day: day('2026-11-05'), overdue: true, label: 'Overdue', longLabel: 'Overdue since' },
    tone: 'overdue',
  });
});

test('an open Bill without a due day has no date', () => {
  const bill = calculateCardBill({ ...card, dueDay: null }, 0, [oldPurchase], today);
  const { phase, amountMinor, date, tone } = billSummary(bill);
  assert.deepEqual(
    { phase, amountMinor, date, tone },
    { phase: 'open', amountMinor: 800, date: null, tone: 'due' },
  );
});

test('before the first statement there is no Bill yet, and the date is that of the first statement', () => {
  assert.deepEqual(billSummary(calculateCardBill(card, 0, [newPurchase], today)), {
    phase: 'none-yet',
    label: 'Bill',
    amountMinor: 0,
    status: 'None yet',
    statementDate: null,
    date: {
      day: day('2026-11-20'),
      overdue: false,
      label: 'First statement',
      longLabel: 'First statement',
    },
    tone: 'quiet',
  });
});

test('a paid Bill and a statement with nothing to pay are settled, with no date', () => {
  const settled = {
    phase: 'settled',
    label: 'Bill',
    amountMinor: 0,
    status: 'Settled',
    statementDate: day('2026-10-20'),
    date: null,
    tone: 'quiet',
  };
  const paid = [oldPurchase, movement('2026-10-25', 800), newPurchase];
  assert.deepEqual(billSummary(calculateCardBill(card, 0, paid, today)), settled);
  const nothingOnStatement = [movement('2026-10-01', 800), newPurchase];
  assert.deepEqual(billSummary(calculateCardBill(card, -800, nothingOnStatement, today)), settled);
});

test('without a statement day, all that is owed is an open Bill, which is settled when nothing is owed', () => {
  const withDueDay = { ...unscheduledCard, dueDay: 5 };
  assert.deepEqual(billSummary(calculateCardBill(withDueDay, -800, [], today)), {
    phase: 'open',
    label: 'Bill',
    amountMinor: 800,
    status: null,
    statementDate: null,
    date: { day: day('2026-11-05'), overdue: false, label: 'Due', longLabel: 'Due' },
    tone: 'due',
  });
  assert.deepEqual(billSummary(calculateCardBill(withDueDay, 0, [], today)), {
    phase: 'open',
    label: 'Bill',
    amountMinor: 0,
    status: 'Settled',
    statementDate: null,
    date: null,
    tone: 'quiet',
  });
});

test('a card with too much paid shows its credit in place of the Bill', () => {
  const bill = calculateCardBill(card, 0, [oldPurchase, movement('2026-10-25', 1000)], today);
  const { label, amountMinor, tone } = billSummary(bill);
  assert.deepEqual(
    { label, amountMinor, tone },
    { label: 'Credit', amountMinor: 200, tone: 'quiet' },
  );
});

test('the date of more than one Bill is the first overdue date, or else the first due date', () => {
  const billDue = (dueDay: number | null, movements = [oldPurchase]) =>
    calculateCardBill({ ...card, dueDay }, 0, movements, day('2026-11-06'));
  const firstDate = (...bills: ReturnType<typeof billDue>[]) => {
    const date = firstBillDate(bills);
    return date && `${date.longLabel} ${new Date(date.day * 86400000).toISOString().slice(0, 10)}`;
  };
  assert.equal(firstDate(billDue(9), billDue(8), billDue(null)), 'Due 2026-11-08');
  assert.equal(firstDate(billDue(8), billDue(5), billDue(3)), 'Overdue since 2026-11-03');
  // A card with no Bill to pay does not give a date.
  assert.equal(firstDate(billDue(7, [newPurchase]), billDue(8)), 'Due 2026-11-08');
  assert.equal(firstDate(billDue(null)), null);
  assert.equal(firstDate(), null);
});

const account = (id: number, name: string, kind: 'LIQUID' | 'INVESTMENT' = 'LIQUID') => ({
  id,
  name,
  kind,
  archived: false,
});

test('Settle pays the Bill from the saved payer, or all that is owed when there is no Bill', () => {
  const accounts = [account(3, 'Cash'), account(1, 'Savings')];
  const link = (movements: ReturnType<typeof movement>[]) =>
    settlementLink(calculateCardBill(card, 0, movements, today), accounts);
  assert.deepEqual(link([oldPurchase, newPurchase]), {
    pathname: '/quick-add',
    params: { mode: 'TRANSFER', accountId: '1', toId: '2', amountMinor: '800' },
  });
  assert.equal(link([newPurchase]).params.amountMinor, '300');
  assert.equal(link([]).params.amountMinor, '');
});

test('without a saved payer, Settle pays from the first Account by name that can pay a card', () => {
  const bill = calculateCardBill({ ...card, parentAccountId: null }, 0, [oldPurchase], today);
  const payer = (...accounts: Parameters<typeof settlementLink>[1]) =>
    settlementLink(bill, accounts).params.accountId;
  const creditCard = { ...account(2, 'Amex'), kind: 'CREDIT_CARD' as const, card };
  const archived = { ...account(4, 'Bank'), archived: true };
  const fund = account(5, 'Fund', 'INVESTMENT');
  assert.equal(
    payer(
      creditCard,
      archived,
      fund,
      account(8, 'Wallet'),
      account(7, 'Savings'),
      account(6, 'Savings'),
    ),
    '6',
  );
  assert.equal(payer(creditCard, archived, fund), '');
});
