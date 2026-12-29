import { isValidOptionalCardDay, type CreditCardSettings } from '@/lib/account-kind';
import { changeUsualDays } from '@/lib/card-dates';
import { billWithDates, type CardHistory } from '@/lib/credit-cards';
import { shortDay } from '@/lib/periods';

/** What a new statement day and a new due day of a card do. */
export type CardDayNotes = { statement?: string; due?: string };

export function cardDayNotes(
  history: CardHistory,
  { statementDay, dueDay }: CreditCardSettings,
  today: number,
): CardDayNotes {
  const { card } = history;
  if (!isValidOptionalCardDay(statementDay)) return {};
  const days = { statementDay, dueDay: isValidOptionalCardDay(dueDay) ? dueDay : card.dueDay };
  const bill = billWithDates(history, changeUsualDays(card, days, today), today);
  if (!bill.statements) return {};
  const { last, next, following } = bill.statements;
  const statement =
    card.statementDay !== null && statementDay !== card.statementDay
      ? `The ${shortDay(last.statementDate)} statement stays. Next statements: ${shortDay(next.statementDate)}, then ${shortDay(following.statementDate)}.`
      : undefined;
  if (days.dueDay === card.dueDay || last.dueDate === null || next.dueDate === null)
    return { statement };
  const nextBill = `The next Bill is due ${shortDay(next.dueDate)}.`;
  if (bill.billMinor === 0) return { statement, due: nextBill };
  const verb = last.dueDate === billWithDates(history, card, today).dueDate ? 'stays' : 'is now';
  const openBill = `The ${shortDay(last.statementDate)} Bill ${verb} due ${shortDay(last.dueDate)}.`;
  return { statement, due: `${openBill} ${nextBill}` };
}
