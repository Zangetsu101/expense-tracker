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
const { billSummary, calculateCardBill, dateInSentence, mostUrgentDueDate, settlementLink } =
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
    date: { day: day('2026-11-05'), overdue: false, label: 'Due', sentenceLabel: 'Due' },
    tone: 'due',
  });
  assert.deepEqual(billSummary(calculateCardBill(card, 0, movements, day('2026-11-06'))), {
    ...summary,
    date: {
      day: day('2026-11-05'),
      overdue: true,
      label: 'Overdue',
      sentenceLabel: 'Overdue since',
    },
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
      sentenceLabel: 'First statement',
    },
    tone: 'nothing-to-pay',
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
    tone: 'nothing-to-pay',
  };
  const paid = [oldPurchase, movement('2026-10-25', 800), newPurchase];
  assert.deepEqual(billSummary(calculateCardBill(card, 0, paid, today)), settled);
  const nothingOnStatement = [movement('2026-10-01', 800), newPurchase];
  assert.deepEqual(billSummary(calculateCardBill(card, -800, nothingOnStatement, today)), settled);
});

test('without a statement day, all that is owed is an open Bill, and a card with nothing owed keeps its due date', () => {
  const withDueDay = { ...card, statementDay: null };
  assert.deepEqual(billSummary(calculateCardBill(withDueDay, -800, [], today)), {
    phase: 'open',
    label: 'Bill',
    amountMinor: 800,
    status: null,
    statementDate: null,
    date: { day: day('2026-11-05'), overdue: false, label: 'Due', sentenceLabel: 'Due' },
    tone: 'due',
  });
  assert.deepEqual(billSummary(calculateCardBill(withDueDay, 0, [], today)), {
    phase: 'nothing-owed-without-statement-day',
    label: 'Bill',
    amountMinor: 0,
    status: 'Settled',
    statementDate: null,
    date: { day: day('2026-11-05'), overdue: false, label: 'Due', sentenceLabel: 'Due' },
    tone: 'nothing-to-pay',
  });
});

test('a card with too much paid shows its credit in place of the Bill', () => {
  const bill = calculateCardBill(card, 0, [oldPurchase, movement('2026-10-25', 1000)], today);
  const { label, amountMinor, tone } = billSummary(bill);
  assert.deepEqual(
    { label, amountMinor, tone },
    { label: 'Credit', amountMinor: 200, tone: 'nothing-to-pay' },
  );
});

const mostUrgent = (...cards: Partial<typeof card>[]) => {
  const date = mostUrgentDueDate(
    cards.map((days) =>
      calculateCardBill({ ...card, ...days }, 0, [oldPurchase], day('2026-11-06')),
    ),
  );
  return date && dateInSentence(date);
};

test('the most urgent due date is the first overdue date, or else the first due date', () => {
  assert.equal(mostUrgent({ dueDay: 9 }, { dueDay: 8 }), 'due 8 Nov');
  assert.equal(mostUrgent({ dueDay: 8 }, { dueDay: 5 }, { dueDay: 3 }), 'overdue since 3 Nov');
  assert.equal(mostUrgent(), null);
});

test('a card with no Bill to pay or no due day does not give a due date', () => {
  const firstStatementOn10Nov = { statementDay: 10 };
  assert.equal(mostUrgent(firstStatementOn10Nov, { dueDay: 15 }), 'due 15 Nov');
  assert.equal(
    mostUrgentDueDate([calculateCardBill({ ...card, dueDay: null }, 0, [oldPurchase], today)]),
    null,
  );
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
      account(9, 'bank'),
    ),
    '6',
  );
  assert.equal(payer(creditCard, archived, fund), '');
});
