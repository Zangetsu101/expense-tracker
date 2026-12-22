import { formatBalance } from '@/lib/transaction-format';
import type { DayRange } from '@/lib/periods';
import { minRepeatMonths, repeatWindow } from '@/lib/repeats';
import type { PeriodKind, ReadyPace } from '@/lib/usual-spending';
import type { WaterfallStep } from './net-worth.ts';
import { rangeTitle } from './range.ts';
import type { RegularMonth } from './regular.ts';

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

/**
 * A short amount without a Currency, such as "640", "4.8k" or "58k". An amount under 10k has one
 * decimal. With `tenths`, a larger amount has one too.
 */
function shortAmount(minor: number, plus: '+' | '', tenths = false) {
  const units = Math.round(Math.abs(minor) / 100);
  if (units === 0) return '0';
  const sign = minor > 0 ? plus : '−';
  if (units < 1000) return `${sign}${units}`;
  const decimals = tenths || units < 10_000 ? 1 : 0;
  // Number() removes a decimal of zero.
  return `${sign}${Number((units / 1000).toFixed(decimals))}k`;
}

/**
 * The short amount of each step of a waterfall. When the total moved by less than 10k, the start
 * and the end have one decimal, so that they do not look the same.
 */
export function waterfallAmounts(steps: WaterfallStep[]) {
  const change = steps.at(-1)!.toMinor - steps[0].toMinor;
  const smallChange = Math.abs(change) < 1_000_000;
  return steps.map(({ kind, fromMinor, toMinor }) =>
    kind === 'start' || kind === 'end'
      ? shortAmount(toMinor, '', smallChange)
      : shortAmount(toMinor - fromMinor, '+'),
  );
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

/** The rule of the repeats, such as "3 of the last 4 months". */
export const repeatRuleText = `${minRepeatMonths} of the last ${repeatWindow} months`;

/** "Suggestions start after 2 more full months", for Regular payments with little history. */
export const suggestionsStartText = (needed: number) =>
  `Suggestions start after ${needed} more full ${needed === 1 ? 'month' : 'months'}`;

/** The note when no repeat waits for a choice. Dismissed repeats are not new. */
export const noRepeatsText = `No new repeats in ${repeatRuleText}`;

/**
 * "1 of 3 paid in March · 1 not seen yet". Without `monthName`, the text has no month. With
 * `late: 'name'`, one late repeat shows its name. With `late: 'none'`, the late repeats do not
 * show.
 */
export function paidText(
  month: RegularMonth,
  { monthName, late = 'count' }: { monthName?: string; late?: 'count' | 'name' | 'none' } = {},
) {
  const paid = `${month.paidCount} of ${month.regular.length} paid`;
  const text = monthName ? `${paid} in ${monthName}` : paid;
  if (late === 'none' || month.lateCount === 0) return text;
  const lateRepeat = month.regular.find(({ status }) => status.kind === 'late')!;
  const what = late === 'name' && month.lateCount === 1 ? lateRepeat.repeat.name : month.lateCount;
  return `${text} · ${what} not seen yet`;
}
