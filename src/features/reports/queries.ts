import { queryOptions } from '@tanstack/react-query';
import { listManagedAccounts } from '@/lib/accounts';
import { rangeReport, spendHistory, spendingEntries } from '@/lib/reports';
import { getDisplayRate } from '@/lib/display-rate-store';
import { investmentReport } from '@/lib/investments';
import type { DayRange } from '@/lib/periods';
import {
  firstTransactionDay,
  netWorthData,
  regularReport,
  reportSettings,
  savingsByRange,
  worthAtDays,
} from './read-reports.ts';
import type { ReportRange } from './range.ts';
import { repeatWindow } from '@/lib/repeats';
import { historyPeriods, periodsBack, type PeriodKind } from '@/lib/usual-spending';

const reportsKey = ['reports'] as const;

export function managedAccountsQuery() {
  return queryOptions({ queryKey: [...reportsKey, 'accounts'], queryFn: listManagedAccounts });
}

export function reportSettingsQuery() {
  return queryOptions({ queryKey: [...reportsKey, 'settings'], queryFn: reportSettings });
}

export function rangeReportQuery(range: ReportRange, accountId: number | undefined) {
  return queryOptions({
    queryKey: [...reportsKey, 'range', range.start, range.end, accountId ?? null],
    queryFn: () => rangeReport(range.start, range.end, accountId),
  });
}

/** Each Expense and reimbursement in the range, for the Tag and Size splits. */
export function spendingEntriesQuery(range: ReportRange, accountId: number | undefined) {
  return queryOptions({
    queryKey: [...reportsKey, 'entries', range.start, range.end, accountId ?? null],
    queryFn: () => spendingEntries(range.start, range.end, accountId),
  });
}

/** Daily spending for the current period and the periods before it that Pace and Movers use. */
export function trendQuery(
  accountId: number | null,
  kind: PeriodKind,
  monthStart: number,
  today: number,
) {
  return queryOptions({
    queryKey: [...reportsKey, 'trend', accountId, kind, monthStart, today],
    queryFn: () => spendHistory(accountId, kind, monthStart, today, historyPeriods),
  });
}

export function netWorthQuery(accountId: number | null, today: number) {
  return queryOptions({
    queryKey: [...reportsKey, 'netWorth', accountId, today],
    queryFn: () => netWorthData(accountId, today),
  });
}

export function displayRateQuery() {
  return queryOptions({ queryKey: [...reportsKey, 'displayRate'], queryFn: getDisplayRate });
}

export function firstTransactionQuery() {
  return queryOptions({
    queryKey: [...reportsKey, 'firstTransaction'],
    queryFn: firstTransactionDay,
  });
}

/** The number of months that the Investments page and card show. */
export const investmentMonthCount = 12;

/** The months that end with the month that has `day`, the oldest first. */
export const investmentMonths = (day: number, monthStart: number): DayRange[] =>
  periodsBack('month', day, monthStart, investmentMonthCount - 1).reverse();

/** The Investments at the end of the day `upTo`, and their changes in each month up to it. */
export function investmentQuery(upTo: number, monthStart: number) {
  return queryOptions({
    queryKey: [...reportsKey, 'investments', monthStart, upTo],
    queryFn: () => investmentReport(investmentMonths(upTo, monthStart), upTo),
  });
}

/** The key of all Regular payments reads, which change when the user chooses a repeat. */
export const regularReportsKey = [...reportsKey, 'regular'];

/** The Expenses and the repeats of the Regular payments in the month that has `upTo`. */
export function regularQuery(accountId: number | null, monthStart: number, upTo: number) {
  return queryOptions({
    queryKey: [...regularReportsKey, accountId, monthStart, upTo],
    queryFn: () => {
      const [month, ...before] = periodsBack('month', upTo, monthStart, repeatWindow);
      return regularReport(month, before, accountId);
    },
  });
}

/** The total of the Accounts at the end of each day in `days`. */
export function worthQuery(days: number[]) {
  return queryOptions({
    queryKey: [...reportsKey, 'worth', ...days],
    queryFn: () => worthAtDays(days),
  });
}

/** Income and spending in each of `ranges`, for the bars of the Savings rate. */
export function savingsQuery(ranges: ReportRange[], accountId: number | undefined) {
  return queryOptions({
    queryKey: [...reportsKey, 'savings', accountId ?? null, ...ranges.map(({ start }) => start)],
    queryFn: () => savingsByRange(ranges, accountId),
  });
}
