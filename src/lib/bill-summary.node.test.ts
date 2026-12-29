import assert from 'node:assert/strict';
import { test } from 'node:test';
import { registerSqliteStandIn } from '../test/node-sqlite-stand-in.ts';
import { billSummary, dateInSentence, mostUrgentDueDate, settlementLink } from './bill-summary.ts';

registerSqliteStandIn();
const { calculateCardBill } = await import('./credit-cards.ts');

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
  });
  assert.deepEqual(billSummary(calculateCardBill(card, 0, movements, day('2026-11-06'))), {
    ...summary,
    date: {
      day: day('2026-11-05'),
      overdue: true,
      label: 'Overdue',
      sentenceLabel: 'Overdue since',
    },
  });
});

test('an open Bill without a due day has no date', () => {
  const bill = calculateCardBill({ ...card, dueDay: null }, 0, [oldPurchase], today);
  const { phase, amountMinor, date } = billSummary(bill);
  assert.deepEqual({ phase, amountMinor, date }, { phase: 'open', amountMinor: 800, date: null });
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
  });
  assert.deepEqual(billSummary(calculateCardBill(withDueDay, 0, [], today)), {
    phase: 'nothing-owed-without-statement-day',
    label: 'Bill',
    amountMinor: 0,
    status: 'Settled',
    statementDate: null,
    date: { day: day('2026-11-05'), overdue: false, label: 'Due', sentenceLabel: 'Due' },
  });
});

test('a card with too much paid shows its credit in place of the Bill', () => {
  const bill = calculateCardBill(card, 0, [oldPurchase, movement('2026-10-25', 1000)], today);
  const { label, amountMinor } = billSummary(bill);
  assert.deepEqual({ label, amountMinor }, { label: 'Credit', amountMinor: 200 });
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
