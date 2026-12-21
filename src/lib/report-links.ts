import { isoDay, type DayRange } from './periods.ts';
import type { PeriodKind } from './usual-spending.ts';

export type TrendPage = 'pace' | 'movers' | 'investments' | 'net-worth' | 'regular';
/** The route params of a Trend page. */
export type TrendParams = { accountId?: string; currency?: string; kind?: string; start?: string };

/** A Trend page. With `start`, the page opens on the period that has that day. */
export function trendHref(
  page: TrendPage,
  accountId: number | undefined | null,
  currency: string,
  { kind = 'month', start }: { kind?: PeriodKind; start?: number } = {},
) {
  return {
    pathname: `/reports/${page}` as const,
    params: {
      currency,
      ...(accountId == null ? {} : { accountId: String(accountId) }),
      ...(kind === 'month' ? {} : { kind }),
      ...(start === undefined ? {} : { start: String(start) }),
    },
  };
}

export function parseKind(value: string | undefined): PeriodKind {
  return value === 'week' ? 'week' : 'month';
}

/** The Month summary page on the month that starts on `start`. */
export function summaryHref(start: number) {
  return { pathname: '/reports/summary' as const, params: { start: String(start) } };
}

/** The Transaction search with the filters of a report row: the Category, the dates, the Account and Expense. */
export function transactionsHref(
  categoryId: number,
  range: DayRange,
  accountId: number | undefined | null,
) {
  return {
    pathname: '/transactions' as const,
    params: {
      categoryId: String(categoryId),
      startDate: isoDay(range.start),
      endDate: isoDay(range.end - 1),
      type: 'EXPENSE',
      reportSpending: '1',
      ...(accountId == null ? {} : { accountId: String(accountId) }),
    },
  };
}
