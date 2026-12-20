import { formatBalance } from '@/lib/transaction-format';
import type { DayRange } from '@/lib/periods';
import { rangeTitle } from './range.ts';

export function signed(minor: number, currency: string) {
  let sign = '';
  if (minor > 0) sign = '+';
  else if (minor < 0) sign = '−';
  return `${sign}${formatBalance(Math.abs(minor), currency)}`;
}
/** The name of a month period, for example "March 2026", and a line with its dates. */
export function monthTitle(period: DayRange, today: number, monthStart: number) {
  return rangeTitle(period, today, { monthStart, fiscalStart: 0 });
}

/** The name of a month period, for example "March 2026". */
export function monthPeriodName(period: DayRange, today: number, monthStart: number) {
  return monthTitle(period, today, monthStart).name;
}

export function aboveText(nowMinor: number, usualMinor: number, currency: string) {
  const difference = nowMinor - usualMinor;
  return difference === 0
    ? 'Same as usual'
    : `${formatBalance(Math.abs(difference), currency)} ${difference > 0 ? 'above' : 'below'} usual`;
}
