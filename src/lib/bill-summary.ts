import type { ArchivableAccount } from './account-archive.ts';
import { isCardPayer } from './card-payer.ts';
import type { CardBill } from './credit-cards.ts';
import { shortDay } from './periods.ts';

export type LabelledDate = {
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

type BillSummary = BillPhase & {
  label: 'Bill' | 'Credit';
  amountMinor: number;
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

export const billSummary = (bill: CardBill): BillSummary => ({
  ...billPhase(bill),
  label: bill.creditMinor > 0 ? 'Credit' : 'Bill',
  amountMinor: bill.creditMinor || bill.billMinor,
});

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
