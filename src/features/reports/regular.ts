import type { RepeatChoice } from '@/lib/repeat-store';
import { inRange, type DayRange } from '@/lib/periods';
import {
  findRepeats,
  minRepeatMonths,
  repeatKeyOf,
  sameRepeat,
  type Repeat,
  type RepeatExpense,
} from '@/lib/repeats';
import type { RegularReport } from './read-reports.ts';

/** Where a confirmed repeat stands in a month. `day` is the day of the payment, or its usual day. */
export type PaymentStatus =
  | { kind: 'paid'; day: number; amountMinor: number }
  | { kind: 'due'; day: number }
  | { kind: 'late'; day: number };

export type RegularPayment = { repeat: RepeatChoice; status: PaymentStatus };

export type RegularMonth = {
  regular: RegularPayment[];
  suggested: Repeat[];
  /** The sum of the usual amounts of the confirmed repeats. */
  usualMinor: number;
  paidMinor: number;
  paidCount: number;
  lateCount: number;
  /** The full months with Expenses that the suggestions still need. */
  needed: number;
};

const closestTo = (usualMinor: number) => (a: RepeatExpense, b: RepeatExpense) =>
  Math.abs(a.amountMinor - usualMinor) <= Math.abs(b.amountMinor - usualMinor) ? a : b;

function paymentStatus(
  repeat: Repeat,
  monthExpenses: RepeatExpense[],
  period: DayRange,
  today: number,
): PaymentStatus {
  const payments = monthExpenses.filter((expense) => sameRepeat(repeatKeyOf(expense), repeat));
  if (payments.length) {
    const payment = payments.reduce(closestTo(repeat.usualMinor));
    return { kind: 'paid', day: payment.date, amountMinor: payment.amountMinor };
  }
  const day = Math.min(period.start + repeat.usualOffset, period.end - 1);
  return { kind: day >= today ? 'due' : 'late', day };
}

/**
 * The Regular payments of the `month` of the report in `currency`: the confirmed repeats
 * with their status, and the repeats that the rule suggests and the user has not chosen yet.
 * With an Account, the page shows only the choices that the Account paid in the report.
 */
export function regularMonth(
  { month: period, before, expenses, choices, accountId }: RegularReport,
  currency: string,
  today: number,
): RegularMonth {
  const inCurrency = expenses.filter((expense) => expense.currencyCode === currency);
  const inPeriod = inCurrency.filter((expense) => inRange(expense.date, period));
  const ownChoices = choices.filter(
    (choice) =>
      choice.currencyCode === currency &&
      (accountId === null ||
        inCurrency.some((expense) => sameRepeat(repeatKeyOf(expense), choice))),
  );
  const regular = ownChoices
    .filter((choice) => choice.choice === 'CONFIRMED')
    .map((repeat) => ({ repeat, status: paymentStatus(repeat, inPeriod, period, today) }));
  const suggested = findRepeats(inCurrency, before).filter(
    (repeat) => !ownChoices.some((choice) => sameRepeat(choice, repeat)),
  );
  const monthsWithExpenses = before.filter((month) =>
    inCurrency.some((expense) => inRange(expense.date, month)),
  ).length;
  const paid = regular.flatMap(({ status }) => (status.kind === 'paid' ? [status] : []));
  return {
    regular,
    suggested,
    usualMinor: regular.reduce((sum, { repeat }) => sum + repeat.usualMinor, 0),
    paidMinor: paid.reduce((sum, status) => sum + status.amountMinor, 0),
    paidCount: paid.length,
    lateCount: regular.filter(({ status }) => status.kind === 'late').length,
    needed: Math.max(0, minRepeatMonths - monthsWithExpenses),
  };
}
