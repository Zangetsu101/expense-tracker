import type { ArchivableAccount } from './account-archive.ts';
import type { CreditCardSettings } from './account-kind.ts';
import {
  changeStatement,
  recentStatements,
  resetStatement,
  usualDateInMonth,
  type CardDates,
  type RecentStatements,
  type StatementDates,
} from './card-dates.ts';
import { readCardDatesLookup, updateCardDates } from './card-dates-store.ts';
import { isCardPayer } from './card-payer.ts';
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
  dueDate: number | null;
  /** The statements around today, or null when the card has no statement day. */
  statements: RecentStatements | null;
  overdue: boolean;
};

/** A date of a Bill, with the words that go before it. */
export type BillDate = {
  day: number;
  overdue: boolean;
  label: 'Due' | 'Overdue' | 'First statement';
  /** The same as `label`, but "Overdue since" for an overdue Bill. */
  longLabel: 'Due' | 'Overdue since' | 'First statement';
};

/**
 * - `open`: a Bill is left to settle, or the card has no statement day, so all that is owed is the Bill.
 * - `none-yet`: the first statement of the card is still to come.
 * - `settled`: the user paid the Bill of the last statement, or that statement had nothing to pay.
 *
 * `status` has the words for a Bill with nothing to pay. It is null when the user has a Bill to pay.
 * `statementDate` is the Statement date of the Bill, if it has one.
 * `date` is the date that matters now: when to pay the Bill, or when the first statement closes.
 */
type BillPhase =
  | {
      phase: 'open';
      status: 'Settled' | null;
      statementDate: number | null;
      date: BillDate | null;
    }
  | { phase: 'none-yet'; status: 'None yet'; statementDate: null; date: BillDate }
  | { phase: 'settled'; status: 'Settled'; statementDate: number; date: null };

/** What a screen says about a Bill. Each screen formats the amounts and the dates. */
export type BillSummary = BillPhase & {
  /** What `amountMinor` is. It is "Credit" when the user paid more than all that was owed. */
  label: 'Bill' | 'Credit';
  amountMinor: number;
  /** `quiet` when the user has no Bill to pay. */
  tone: 'quiet' | 'due' | 'overdue';
};

export const dueDateWords = (day: number, overdue: boolean): BillDate =>
  overdue
    ? { day, overdue, label: 'Overdue', longLabel: 'Overdue since' }
    : { day, overdue, label: 'Due', longLabel: 'Due' };

function billPhase(bill: CardBill): BillPhase {
  const { billMinor, dueDate, overdue, statements } = bill;
  if (billMinor > 0) {
    const statementDate = statements?.last.statementDate ?? null;
    const date = dueDate === null ? null : dueDateWords(dueDate, overdue);
    return { phase: 'open', status: null, statementDate, date };
  }
  if (!statements) return { phase: 'open', status: 'Settled', statementDate: null, date: null };
  const { statementDate } = statements.last;
  if (!bill.beforeFirstStatement)
    return { phase: 'settled', status: 'Settled', statementDate, date: null };
  const label = 'First statement';
  const day = statements.next.statementDate;
  const date: BillDate = { day, overdue: false, label, longLabel: label };
  return { phase: 'none-yet', status: 'None yet', statementDate: null, date };
}

export function billSummary(bill: CardBill): BillSummary {
  const { billMinor, creditMinor, overdue } = bill;
  let tone: BillSummary['tone'] = 'quiet';
  if (billMinor > 0) tone = overdue ? 'overdue' : 'due';
  return {
    ...billPhase(bill),
    label: creditMinor > 0 ? 'Credit' : 'Bill',
    amountMinor: creditMinor || billMinor,
    tone,
  };
}

/** The first overdue date of the Bills to pay. When none is overdue, it is the first due date. */
export function firstBillDate(bills: CardBill[]): BillDate | null {
  const dates = bills
    .filter((bill) => bill.billMinor > 0)
    .flatMap((bill) => billSummary(bill).date ?? [])
    .sort((a, b) => Number(b.overdue) - Number(a.overdue) || a.day - b.day);
  return dates[0] ?? null;
}

/**
 * Quick Add with the Settlement of a card. The saved payer of the card pays, or else the first
 * Account by name that can pay a card. The amount is the Bill, or all that is owed when there is no Bill.
 */
export function settlementLink(
  bill: CardBill,
  accounts: (ArchivableAccount & { id: number; name: string })[],
) {
  // The screens list Accounts in different orders. The sort gives each screen the same payer.
  const [firstPayer] = accounts
    .filter(isCardPayer)
    .sort((a, b) => Number(a.name > b.name) - Number(a.name < b.name) || a.id - b.id);
  const payerId = bill.parentAccountId ?? firstPayer?.id;
  return {
    pathname: '/quick-add' as const,
    params: {
      mode: 'TRANSFER',
      accountId: String(payerId ?? ''),
      toId: String(bill.accountId),
      amountMinor: String(bill.billMinor || bill.owedMinor || ''),
    },
  };
}

const dueDateThisMonth = ({ dueDay }: CreditCardSettings, today: number) =>
  dueDay === null ? null : usualDateInMonth(monthIndex(today), dueDay);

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
  const dueDate = statements ? statements.last.dueDate : dueDateThisMonth(settings, today);
  return {
    ...settings,
    billMinor,
    owedMinor,
    unbilledMinor: owedMinor - billMinor,
    creditMinor: Math.max(0, balance),
    statementMinor: statementDate === null ? 0 : Math.max(0, -statementBalance),
    beforeFirstStatement,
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
    readCardDatesLookup(db),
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

export const billWithDates = (
  { card, openingBalanceMinor, movements }: CardHistory,
  dates: CardDates,
  today: number,
) => calculateCardBill({ ...card, ...dates }, openingBalanceMinor, movements, today);

async function updateDates(accountId: number, change: (dates: CardDates) => CardDates) {
  const db = await database();
  await db.withExclusiveTransactionAsync((tx) => updateCardDates(tx, accountId, change));
  notifyDataChanged();
}

export const saveStatement = (accountId: number, statement: StatementDates) =>
  updateDates(accountId, (dates) => changeStatement(dates, statement));

export const saveStatementReset = (accountId: number, month: MonthIndex) =>
  updateDates(accountId, (dates) => resetStatement(dates, month));
