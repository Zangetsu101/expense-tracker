import type { RepeatChoice } from '@/lib/repeat-store';
import { inRange } from '@/lib/periods';
import {
  findRepeats,
  minRepeatMonths,
  repeatInMonth,
  repeatKeyOf,
  reportRange,
  sameRepeat,
  type MonthAndBefore,
  type Repeat,
  type RepeatExpense,
} from '@/lib/repeats';
import type { RegularReport } from './read-reports.ts';

/** Where a confirmed repeat stands in a month. `day` is the day of the payment, or its usual day. */
export type PaymentStatus =
  | { kind: 'paid'; day: number; paidMinor: number }
  | { kind: 'part'; day: number; paidMinor: number; late: boolean }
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
  /** The repeats with no Expense after their usual day. A late part is not in this count. */
  lateCount: number;
  /** The full months with Expenses that the suggestions still need. */
  needed: number;
};

/** Where a repeat stands in the `month`. */
function paymentStatus(
  repeat: Repeat,
  expenses: RepeatExpense[],
  months: MonthAndBefore,
  today: number,
): PaymentStatus {
  const group = expenses.filter((expense) => sameRepeat(repeatKeyOf(expense), repeat));
  const { parts, paidMinor, complete, usualDay } = repeatInMonth(group, months, repeat);
  if (complete) return { kind: 'paid', day: parts.at(-1)!.date, paidMinor };
  if (parts.length) return { kind: 'part', day: usualDay, paidMinor, late: usualDay < today };
  return { kind: usualDay >= today ? 'due' : 'late', day: usualDay };
}

/**
 * Whether a repeat is not paid in full after its usual day: no Expense at all (late), or only a
 * part.
 */
export const isOverdue = (status: PaymentStatus) =>
  status.kind === 'late' || (status.kind === 'part' && status.late);

const paidAmount = (status: PaymentStatus) => ('paidMinor' in status ? status.paidMinor : 0);

/**
 * The Regular payments of the `month` of the report in `currency`: the confirmed repeats
 * with their status, and the repeats that the rule suggests and the user has not chosen yet.
 * A confirmed repeat takes the usual amount and the usual day that the rule finds now. When the
 * rule does not find the repeat, the repeat keeps its saved usual amount and usual day.
 * With an Account, the page shows only the choices that the Account paid in the report.
 */
export function regularMonth(
  { month, before, expenses, choices, accountId }: RegularReport,
  currency: string,
  today: number,
): RegularMonth {
  const inCurrency = expenses.filter((expense) => expense.currencyCode === currency);
  const range = reportRange({ month, before });
  const inReport = inCurrency.filter((expense) => inRange(expense.date, range));
  const ownChoices = choices.filter(
    (choice) =>
      choice.currencyCode === currency &&
      (accountId === null || inReport.some((expense) => sameRepeat(repeatKeyOf(expense), choice))),
  );
  const found = findRepeats(inCurrency, before);
  const regular = ownChoices
    .filter((choice) => choice.choice === 'CONFIRMED')
    .map((choice) => {
      const foundRepeat = found.find((candidate) => sameRepeat(candidate, choice));
      const repeat = foundRepeat
        ? { ...choice, usualMinor: foundRepeat.usualMinor, usualOffset: foundRepeat.usualOffset }
        : choice;
      return { repeat, status: paymentStatus(repeat, inCurrency, { month, before }, today) };
    });
  const suggested = found.filter(
    (repeat) => !ownChoices.some((choice) => sameRepeat(choice, repeat)),
  );
  const monthsWithExpenses = before.filter((range) =>
    inCurrency.some((expense) => inRange(expense.date, range)),
  ).length;
  const paid = regular.filter(({ status }) => status.kind === 'paid');
  return {
    regular,
    suggested,
    usualMinor: regular.reduce((sum, { repeat }) => sum + repeat.usualMinor, 0),
    paidMinor: regular.reduce((sum, { status }) => sum + paidAmount(status), 0),
    paidCount: paid.length,
    lateCount: regular.filter(({ status }) => status.kind === 'late').length,
    needed: Math.max(0, minRepeatMonths - monthsWithExpenses),
  };
}
