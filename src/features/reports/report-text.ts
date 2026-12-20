import { formatBalance } from '@/lib/transaction-format';
import type { DayRange } from '@/lib/periods';
import type { PeriodKind, ReadyPace } from '@/lib/usual-spending';
import { rangeTitle } from './range.ts';

/** The return as a percent of the money put in, such as "+17.9%". With nothing put in, null. */
function returnPercent(returnMinor: number, putInMinor: number) {
  if (putInMinor <= 0) return null;
  const percent = ((returnMinor / putInMinor) * 100).toFixed(1);
  return `${returnMinor > 0 ? '+' : ''}${percent.replace('-', '−')}%`;
}

/**
 * A return with its percent of the money put in, such as "+$40.00 · +20.0%". Without
 * `putInMinor`, only the return.
 */
export function returnText(returnMinor: number, putInMinor: number | null, currency: string) {
  const percent = putInMinor === null ? null : returnPercent(returnMinor, putInMinor);
  return `${signed(returnMinor, currency)}${percent ? ` · ${percent}` : ''}`;
}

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

export function aboveText(nowMinor: number, usualMinor: number, currency: string) {
  const difference = nowMinor - usualMinor;
  return difference === 0
    ? 'Same as usual'
    : `${formatBalance(Math.abs(difference), currency)} ${difference > 0 ? 'above' : 'below'} usual`;
}

const lowerFirst = (text: string) => text.charAt(0).toLowerCase() + text.slice(1);

/** The spending so far against usual by the same day, for example "৳4,200 below usual by day 19". */
export function byDayText(pace: ReadyPace, currency: string) {
  return `${lowerFirst(aboveText(pace.spentMinor, pace.usualMinor, currency))} by day ${pace.dayOfPeriod}`;
}

/** The headline of a past period, for example "৳3,000 below usual" · "Spent ৳79,200 · usual month ৳82,200". */
export function pastPaceText(pace: ReadyPace, kind: PeriodKind, currency: string) {
  const money = (minor: number) => formatBalance(minor, currency);
  return {
    head: aboveText(pace.spentMinor, pace.usualFullMinor, currency),
    note: `Spent ${money(pace.spentMinor)} · usual ${kind} ${money(pace.usualFullMinor)}`,
  };
}
