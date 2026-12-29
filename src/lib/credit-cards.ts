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
import { monthIndex, shortDay, type MonthIndex } from './periods.ts';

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

type LabelledDate = {
  day: number;
  overdue: boolean;
  label: 'Due' | 'Overdue' | 'First statement';
  sentenceLabel: 'Due' | 'Overdue since' | 'First statement';
};

/**
 * - `open`: a Bill is left to settle. Without a statement day, all that is owed is the Bill.
 * - `nothing-owed-without-statement-day`: the card has no statement day, and nothing is owed.
 * - `none-yet`: the first statement of the card is still to come.
 * - `settled`: the user paid the Bill of the last statement, or that statement had nothing to pay.
 */
type BillPhase =
  | { phase: 'open'; status: null; statementDate: number | null; date: LabelledDate | null }
  | {
      phase: 'nothing-owed-without-statement-day';
      status: 'Settled';
      statementDate: null;
      date: LabelledDate | null;
    }
  | { phase: 'none-yet'; status: 'None yet'; statementDate: null; date: LabelledDate }
  | { phase: 'settled'; status: 'Settled'; statementDate: number; date: null };

export type BillSummary = BillPhase & {
  label: 'Bill' | 'Credit';
  amountMinor: number;
  tone: 'nothing-to-pay' | 'due' | 'overdue';
};

export const labelledDueDate = (day: number, overdue: boolean): LabelledDate =>
  overdue
    ? { day, overdue, label: 'Overdue', sentenceLabel: 'Overdue since' }
    : { day, overdue, label: 'Due', sentenceLabel: 'Due' };

export const dateAtSentenceStart = ({ sentenceLabel, day }: LabelledDate) =>
  `${sentenceLabel} ${shortDay(day)}`;

export const dateInSentence = ({ sentenceLabel, day }: LabelledDate) =>
  `${sentenceLabel.toLowerCase()} ${shortDay(day)}`;

function billPhase(bill: CardBill): BillPhase {
  const { billMinor, dueDate, overdue, statements } = bill;
  const date = dueDate === null ? null : labelledDueDate(dueDate, overdue);
  if (billMinor > 0)
    return {
      phase: 'open',
      status: null,
      statementDate: statements?.last.statementDate ?? null,
      date,
    };
  if (!statements)
    return {
      phase: 'nothing-owed-without-statement-day',
      status: 'Settled',
      statementDate: null,
      date,
    };
  const { last, next } = statements;
  if (!bill.beforeFirstStatement)
    return {
      phase: 'settled',
      status: 'Settled',
      statementDate: last.statementDate,
      date: null,
    };
  const label = 'First statement';
  return {
    phase: 'none-yet',
    status: 'None yet',
    statementDate: null,
    date: { day: next.statementDate, overdue: false, label, sentenceLabel: label },
  };
}

export function billSummary(bill: CardBill): BillSummary {
  const { billMinor, creditMinor, overdue } = bill;
  let tone: BillSummary['tone'] = 'nothing-to-pay';
  if (billMinor > 0) tone = overdue ? 'overdue' : 'due';
  return {
    ...billPhase(bill),
    label: creditMinor > 0 ? 'Credit' : 'Bill',
    amountMinor: creditMinor || billMinor,
    tone,
  };
}

export function mostUrgentDueDate(bills: CardBill[]): LabelledDate | null {
  const dates = bills
    .filter((bill) => bill.billMinor > 0)
    .flatMap((bill) => billSummary(bill).date ?? [])
    .sort((a, b) => Number(b.overdue) - Number(a.overdue) || a.day - b.day);
  return dates[0] ?? null;
}

type NamedAccount = ArchivableAccount & { id: number; name: string };

const byCaseSensitiveName = (a: NamedAccount, b: NamedAccount) =>
  Number(a.name > b.name) - Number(a.name < b.name) || a.id - b.id;

const firstPayerByName = (accounts: NamedAccount[]) =>
  accounts.filter(isCardPayer).sort(byCaseSensitiveName)[0];

export function settlementLink(bill: CardBill, accounts: NamedAccount[]) {
  const payerId = bill.parentAccountId ?? firstPayerByName(accounts)?.id;
  const amountToSettle = bill.billMinor || bill.owedMinor;
  return {
    pathname: '/quick-add' as const,
    params: {
      mode: 'TRANSFER',
      accountId: String(payerId ?? ''),
      toId: String(bill.accountId),
      amountMinor: String(amountToSettle || ''),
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
