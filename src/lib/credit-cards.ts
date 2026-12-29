import type { CreditCardSettings } from './account-kind.ts';
import {
  changeStatement,
  recentStatements,
  resetStatement,
  usualDateInMonth,
  type CardDates,
  type CardStatement,
  type RecentStatements,
} from './card-dates.ts';
import { readCardDates, saveCardDates } from './card-dates-store.ts';
import { notifyDataChanged } from './data-changes.ts';
import { database, epochDay } from './database.ts';
import { monthIndex, type MonthIndex } from './periods.ts';

/** The settings and dates of one Credit Card, with the id of its Account. */
export type CreditCardRow = CreditCardSettings & CardDates & { accountId: number };
type CardMovement = { date: number; changeMinor: number };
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
  /** The statements around today, or null when the card has no statement day. */
  statements: RecentStatements | null;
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

export function calculateCardBill(
  settings: CreditCardRow,
  openingBalanceMinor: number,
  movements: CardMovement[],
  today: number,
): CardBill {
  const statements = recentStatements(settings, today);
  const statementDate = statements?.last.statementDate ?? null;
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
  const owedMinor = Math.max(0, -balance);
  const billMinor =
    statementDate === null
      ? owedMinor
      : Math.min(owedMinor, Math.max(0, -statementBalance - payments));
  // Without a statement day, the Bill is due on the due day of this month.
  const dueThisMonth =
    settings.dueDay === null ? null : usualDateInMonth(monthIndex(today), settings.dueDay);
  const dueDate = statements ? statements.last.dueDate : dueThisMonth;
  return {
    ...settings,
    billMinor,
    owedMinor,
    unbilledMinor: owedMinor - billMinor,
    creditMinor: Math.max(0, balance),
    statementMinor: statementDate === null ? 0 : Math.max(0, -statementBalance),
    beforeFirstStatement,
    statementDate,
    nextStatementDate: statements?.next.statementDate ?? null,
    dueDate,
    statements,
    overdue: billMinor > 0 && dueDate !== null && today > dueDate,
  };
}

type Queries = Pick<Awaited<ReturnType<typeof database>>, 'getAllAsync'>;

/** What the Bills of Credit Cards come from: the settings, the dates and the Transactions. */
export type CardHistory = {
  card: CreditCardRow;
  openingBalanceMinor: number;
  movements: CardMovement[];
};

async function readCardHistories(db: Queries, today: number): Promise<CardHistory[]> {
  const settings = await db.getAllAsync<
    CreditCardSettings & { accountId: number; openingBalanceMinor: number }
  >('SELECT c.*, a.openingBalanceMinor FROM credit_cards c JOIN accounts a ON a.id = c.accountId');
  if (!settings.length) return [];
  const [movements, datesOf] = await Promise.all([
    db.getAllAsync<CardMovement & { accountId: number }>(
      `SELECT l.accountId, t.date, l.amountMinor AS changeMinor
      FROM credit_cards c JOIN legs l ON l.accountId = c.accountId
      JOIN transactions t ON t.id = l.transactionId
      WHERE t.date <= ?`,
      [today],
    ),
    readCardDates(db),
  ]);
  return settings.map(({ openingBalanceMinor, ...card }) => ({
    card: { ...card, ...datesOf(card) },
    openingBalanceMinor,
    movements: movements.filter((row) => row.accountId === card.accountId),
  }));
}

export async function creditCardBills(today = epochDay(new Date())): Promise<CardBill[]> {
  const histories = await readCardHistories(await database(), today);
  return histories.map(({ card, openingBalanceMinor, movements }) =>
    calculateCardBill(card, openingBalanceMinor, movements, today),
  );
}

/** Reads one Credit Card, so that a screen can calculate its Bill for other statement dates. */
export async function cardHistory(accountId: number, today: number): Promise<CardHistory> {
  const histories = await readCardHistories(await database(), today);
  const history = histories.find(({ card }) => card.accountId === accountId);
  if (!history) throw new Error('Credit Card not found.');
  return history;
}

/** The Bill as it is after a change of the dates of one statement. */
export function billWithStatement(
  { card, openingBalanceMinor, movements }: CardHistory,
  { month, ...changed }: Pick<CardStatement, 'month' | 'statementDate' | 'dueDate'>,
  today: number,
): CardBill {
  const dates = changeStatement(card, month, changed);
  return calculateCardBill({ ...card, ...dates }, openingBalanceMinor, movements, today);
}

async function updateDates(accountId: number, change: (dates: CardDates) => CardDates) {
  const db = await database();
  await db.withExclusiveTransactionAsync(async (tx) => {
    const card = await tx.getFirstAsync<CreditCardSettings & { accountId: number }>(
      'SELECT * FROM credit_cards WHERE accountId = ?',
      [accountId],
    );
    if (!card) throw new Error('Credit Card not found.');
    await saveCardDates(tx, accountId, change((await readCardDates(tx))(card)));
  });
  notifyDataChanged();
}

/** Changes the statement date and the due date of one month. */
export const saveStatement = (
  accountId: number,
  { month, ...changed }: Pick<CardStatement, 'month' | 'statementDate' | 'dueDate'>,
) => updateDates(accountId, (dates) => changeStatement(dates, month, changed));

/** Puts the usual statement date and due date of one month back. */
export const saveUsualStatement = (accountId: number, month: MonthIndex) =>
  updateDates(accountId, (dates) => resetStatement(dates, month));
