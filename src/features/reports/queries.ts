import { queryOptions } from '@tanstack/react-query';
import { listManagedAccounts } from '@/lib/accounts';
import { rangeReport, spendHistory } from '@/lib/reports';
import { getDisplayRate } from '@/lib/display-rate-store';
import { firstTransactionDay, netWorthData, reportSettings, worthAtDays } from './read-reports.ts';
import type { ReportRange } from './range.ts';
import { historyPeriods, type PeriodKind } from '@/lib/usual-spending';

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

/** The total of the Accounts at the end of each day in `days`. */
export function worthQuery(days: number[]) {
  return queryOptions({
    queryKey: [...reportsKey, 'worth', ...days],
    queryFn: () => worthAtDays(days),
  });
}
