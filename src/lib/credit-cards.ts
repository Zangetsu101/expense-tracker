import type { CreditCardSettings } from './account-kind.ts';
import { database, epochDay } from './database.ts';

/** The settings of one Credit Card, with the id of its Account. */
export type CreditCardRow = CreditCardSettings & { accountId: number };
export type CardMovement = { date: number; changeMinor: number };
export type CardBill = CreditCardRow & {
  billMinor: number;
  owedMinor: number;
  unbilledMinor: number;
  creditMinor: number;
  /** What was owed on the statement date, before later payments and refunds. */
  statementMinor: number;
  /** True when no opening amount and no Transaction falls on or before the statement date. */
  beforeFirstStatement: boolean;
  statementDate: number | null;
  nextStatementDate: number | null;
  dueDate: number | null;
  overdue: boolean;
};

/**
 * - `open`: a Bill is left to settle, or the card has no statement day, so all that is owed is the Bill.
 * - `none-yet`: the first statement of the card is still to come.
 * - `settled`: the user paid the Bill of the last statement, or that statement had nothing to pay.
 */
export type BillPhase =
  | { phase: 'open' }
  | { phase: 'none-yet'; firstStatementDate: number }
  | { phase: 'settled'; statementDate: number };

export function billPhase(bill: CardBill): BillPhase {
  const { statementDate, nextStatementDate } = bill;
  if (statementDate === null || nextStatementDate === null || bill.billMinor > 0)
    return { phase: 'open' };
  return bill.beforeFirstStatement
    ? { phase: 'none-yet', firstStatementDate: nextStatementDate }
    : { phase: 'settled', statementDate };
}

function monthDay(year: number, month: number, day: number) {
  const last = new Date(year, month + 1, 0).getDate();
  return epochDay(new Date(year, month, Math.min(day, last)));
}

export function calculateCardBill(
  settings: CreditCardRow,
  openingBalanceMinor: number,
  movements: CardMovement[],
  today: number,
): CardBill {
  const now = new Date(today * 86400000);
  const year = now.getUTCFullYear();
  const month = now.getUTCMonth();
  let statementDate = settings.statementDay ? monthDay(year, month, settings.statementDay) : null;
  if (statementDate !== null && statementDate > today)
    statementDate = monthDay(year, month - 1, settings.statementDay!);
  let balance = openingBalanceMinor;
  let statementBalance = openingBalanceMinor;
  let payments = 0;
  let beforeFirstStatement = statementDate !== null && openingBalanceMinor === 0;
  for (const movement of movements) {
    if (movement.date > today) continue;
    balance += movement.changeMinor;
    if (statementDate !== null && movement.date <= statementDate) {
      statementBalance += movement.changeMinor;
      beforeFirstStatement = false;
    } else if (movement.changeMinor > 0) payments += movement.changeMinor;
  }
  let nextStatementDate: number | null = null;
  if (statementDate !== null) {
    const anchor = new Date(statementDate * 86400000);
    nextStatementDate = monthDay(
      anchor.getUTCFullYear(),
      anchor.getUTCMonth() + 1,
      settings.statementDay!,
    );
  }
  const owedMinor = Math.max(0, -balance);
  const billMinor =
    statementDate === null
      ? owedMinor
      : Math.min(owedMinor, Math.max(0, -statementBalance - payments));
  let dueDate: number | null = null;
  if (settings.dueDay) {
    const anchor = new Date((statementDate ?? today) * 86400000);
    dueDate = monthDay(anchor.getUTCFullYear(), anchor.getUTCMonth(), settings.dueDay);
    if (statementDate !== null && dueDate <= statementDate)
      dueDate = monthDay(anchor.getUTCFullYear(), anchor.getUTCMonth() + 1, settings.dueDay);
  }
  return {
    ...settings,
    billMinor,
    owedMinor,
    unbilledMinor: owedMinor - billMinor,
    creditMinor: Math.max(0, balance),
    statementMinor: statementDate === null ? 0 : Math.max(0, -statementBalance),
    beforeFirstStatement,
    statementDate,
    nextStatementDate,
    dueDate,
    overdue: billMinor > 0 && dueDate !== null && today > dueDate,
  };
}

export async function creditCardBills(today = epochDay(new Date())): Promise<CardBill[]> {
  const db = await database();
  const settings = await db.getAllAsync<CreditCardRow & { openingBalanceMinor: number }>(
    'SELECT c.*, a.openingBalanceMinor FROM credit_cards c JOIN accounts a ON a.id = c.accountId',
  );
  if (!settings.length) return [];
  const movements = await db.getAllAsync<{ accountId: number; date: number; changeMinor: number }>(
    `SELECT l.accountId, t.date, l.amountMinor AS changeMinor
    FROM credit_cards c JOIN legs l ON l.accountId = c.accountId
    JOIN transactions t ON t.id = l.transactionId
    WHERE t.date <= ?`,
    [today],
  );
  return settings.map(({ openingBalanceMinor, ...card }) =>
    calculateCardBill(
      card,
      openingBalanceMinor,
      movements.filter((row) => row.accountId === card.accountId),
      today,
    ),
  );
}
