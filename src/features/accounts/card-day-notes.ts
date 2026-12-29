import type { CreditCardSettings } from '@/lib/account-kind';
import { changeUsualDays, recentStatements } from '@/lib/card-dates';
import type { CardBill } from '@/lib/credit-cards';
import { shortDay } from '@/lib/periods';

const isDay = (day: number | null) =>
  day === null || (Number.isInteger(day) && day >= 1 && day <= 31);

/** What a new statement day or due day does to a card that has a statement day. */
export function cardDayNotes(
  bill: CardBill,
  { statementDay, dueDay }: CreditCardSettings,
  today: number,
): { statement?: string; due?: string } {
  if (!isDay(statementDay) || !isDay(dueDay) || !bill.statements) return {};
  const changed = recentStatements(changeUsualDays(bill, { statementDay, dueDay }, today), today);
  if (!changed) return {};
  const { last, next, following } = changed;
  const statement =
    statementDay === bill.statementDay
      ? undefined
      : `The ${shortDay(last.statementDate)} statement stays. Next statements: ${shortDay(next.statementDate)}, then ${shortDay(following.statementDate)}.`;
  if (dueDay === bill.dueDay || last.dueDate === null || next.dueDate === null)
    return { statement };
  const nextBill = `The next Bill is due ${shortDay(next.dueDate)}.`;
  if (bill.billMinor === 0) return { statement, due: nextBill };
  const verb = last.dueDate === bill.dueDate ? 'stays' : 'is now';
  const openBill = `The ${shortDay(last.statementDate)} Bill ${verb} due ${shortDay(last.dueDate)}.`;
  return { statement, due: `${openBill} ${nextBill}` };
}
