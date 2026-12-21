import { inRange, type DayRange } from './periods.ts';

/** An Expense that the repeat rule looks at. */
export type RepeatExpense = {
  date: number;
  categoryId: number | null;
  categoryName: string | null;
  note: string | null;
  currencyCode: string;
  amountMinor: number;
};

/** What makes two Expenses the same payment: the Category, the note and the Currency. */
export type RepeatKey = { categoryId: number | null; noteKey: string; currencyCode: string };

/** A payment that repeats each month. */
export type Repeat = RepeatKey & {
  name: string;
  categoryName: string | null;
  usualMinor: number;
  /** The usual day in the month, as days after the first day of the month. */
  usualOffset: number;
};

/** A month and the full months before it, in order from the latest. */
export type MonthAndBefore = { month: DayRange; before: DayRange[] };

/** The days from the first of the months `before` to the end of the `month`. */
export const reportRange = ({ month, before }: MonthAndBefore): DayRange => ({
  start: before.at(-1)!.start,
  end: month.end,
});

/** The number of full months before a month in which the rule looks for repeats. */
export const repeatWindow = 4;
/** The number of months, of the `repeatWindow` months, that must have the payment. */
export const minRepeatMonths = 3;
const amountTolerance = 0.2;
/** The most Expenses of a repeat in a month, such as rent in two parts. */
const maxParts = 3;

/**
 * The note without case, digits and punctuation, so that "Link3" and "link 3" match. An
 * Expense with no note has the empty key.
 */
export function noteKey(note: string | null) {
  return (note ?? '')
    .toLowerCase()
    .replace(/[^\p{L}\s]/gu, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

export const sameRepeat = (a: RepeatKey, b: RepeatKey) =>
  a.categoryId === b.categoryId && a.noteKey === b.noteKey && a.currencyCode === b.currencyCode;

/** A text that is different for each repeat key, for a React key. */
export const repeatId = (key: RepeatKey) =>
  `${key.categoryId ?? ''}/${key.noteKey}/${key.currencyCode}`;

export const repeatKeyOf = (expense: RepeatExpense): RepeatKey => ({
  categoryId: expense.categoryId,
  noteKey: noteKey(expense.note),
  currencyCode: expense.currencyCode,
});

const sorted = (values: number[]) => [...values].sort((a, b) => a - b);
/** The middle value. Of two middle values, the lower one. */
const middle = (values: number[]) => sorted(values)[Math.floor((values.length - 1) / 2)];
/** The middle value. Of two middle values, the higher one. */
const higherMiddle = (values: number[]) => sorted(values)[Math.ceil((values.length - 1) / 2)];

/** Whether an amount is within `amountTolerance` of the usual amount. */
const aboutUsual = (amountMinor: number, usualMinor: number) =>
  Math.abs(amountMinor - usualMinor) <= amountTolerance * usualMinor;
const aboutUsualOrMore = (amountMinor: number, usualMinor: number) =>
  aboutUsual(amountMinor, usualMinor) || amountMinor > usualMinor;

/** The most days by which the own months of a repeat can move from the months of the report. */
export const ownMonthShift = 20;

const length = (range: DayRange) => range.end - range.start;
const total = (items: RepeatExpense[]) => items.reduce((sum, item) => sum + item.amountMinor, 0);
/** Whether a month has 1 to `maxParts` Expenses of a repeat. */
const hasRepeatParts = (parts: RepeatExpense[]) => parts.length >= 1 && parts.length <= maxParts;
/** Whether the Expenses of a repeat in a month have about the usual total. */
const isUsualMonth = (parts: RepeatExpense[], usualMinor: number) =>
  hasRepeatParts(parts) && aboutUsual(total(parts), usualMinor);

/**
 * The mean day of the `items`, as days after the first day of their month. Day 31 and day 1 are
 * next to each other, so the mean of the 31st and the 1st is near the 1st. With no `items` in the
 * `months`, it is `null`.
 */
function circularMeanOffset(items: RepeatExpense[], months: DayRange[], monthDays: number) {
  let x = 0;
  let y = 0;
  for (const item of items) {
    const month = months.find((range) => inRange(item.date, range));
    if (!month) continue;
    const angle = (2 * Math.PI * (item.date - month.start)) / length(month);
    x += Math.cos(angle);
    y += Math.sin(angle);
  }
  if (x === 0 && y === 0) return null;
  return ((Math.atan2(y, x) / (2 * Math.PI) + 1) % 1) * monthDays;
}

const moveMonths = (months: DayRange[], days: number) =>
  months.map((month) => ({ start: month.start + days, end: month.end + days }));

const averageLength = (months: DayRange[]) =>
  months.reduce((sum, month) => sum + length(month), 0) / months.length;

/** The Expenses of the `group` in each of the `ranges`, in order of day. */
const split = (group: RepeatExpense[], ranges: DayRange[]) =>
  ranges.map((range) =>
    group.filter((item) => inRange(item.date, range)).sort((a, b) => a.date - b.date),
  );

/**
 * The days by which the months of a repeat move, so that its usual day is in the middle of each
 * month. So a payment on the 31st or on the 1st counts for the month that it is nearest to.
 */
const ownShift = (months: DayRange[], usualOffset: number) => {
  const days = Math.round(usualOffset - averageLength(months) / 2);
  return Math.max(-ownMonthShift, Math.min(ownMonthShift, days));
};

/**
 * A repeat in the `month`: the Expenses of the `group` in its own month, their total, whether
 * they are complete, and the usual day. A month is complete with about the usual amount or
 * more, or with as many Expenses as the usual month with the most Expenses before it.
 */
export function repeatInMonth(
  group: RepeatExpense[],
  { month, before }: MonthAndBefore,
  { usualOffset, usualMinor }: Pick<Repeat, 'usualOffset' | 'usualMinor'>,
) {
  const months = [month, ...before];
  const [parts, ...partsBefore] = split(group, moveMonths(months, ownShift(months, usualOffset)));
  const paidMinor = total(parts);
  const mostParts = Math.max(
    1,
    ...partsBefore.flatMap((earlier) =>
      isUsualMonth(earlier, usualMinor) ? [earlier.length] : [],
    ),
  );
  return {
    parts,
    paidMinor,
    complete:
      parts.length > 0 && (parts.length >= mostParts || aboutUsualOrMore(paidMinor, usualMinor)),
    usualDay: month.start + Math.min(usualOffset, length(month) - 1),
  };
}

/**
 * The months in which the `group` has a total of about the usual amount, when the `months` move
 * by `days`, and the usual day of the last part, as days after the first day of the month. Of
 * two middle days, the usual day is the later one, so that a month is not late before the rest
 * is usually paid.
 */
function usualMonths(group: RepeatExpense[], months: DayRange[], days: number) {
  const counted = split(group, moveMonths(months, days)).flatMap((parts, index) =>
    hasRepeatParts(parts) ? [{ parts, totalMinor: total(parts), month: months[index] }] : [],
  );
  const middleMinor = middle(counted.map((paid) => paid.totalMinor));
  const usual = counted.filter((paid) => aboutUsual(paid.totalMinor, middleMinor));
  if (usual.length === 0) return { usual, usualOffset: 0 };
  const lastDays = usual.map(({ parts, month }) => parts.at(-1)!.date - month.start);
  const index = lastDays.indexOf(higherMiddle(lastDays));
  const monthDays = length(usual[index].month);
  return { usual, usualOffset: ((lastDays[index] % monthDays) + monthDays) % monthDays };
}

/**
 * The usual months of a repeat. The first guess moves the months so that the mean day of the
 * `group` is in the middle. A mean day near the first day of a month can belong to that month or
 * to the month before, so the guess tries both and keeps the one with more usual months.
 */
function findUsualMonths(group: RepeatExpense[], months: DayRange[]) {
  const monthDays = averageLength(months);
  const mean = circularMeanOffset(group, months, monthDays) ?? 0;
  const shift = ownShift(months, mean);
  const guess = [shift - Math.round(monthDays), shift + Math.round(monthDays)]
    .filter((days) => Math.abs(days) <= ownMonthShift)
    .map((days) => usualMonths(group, months, days))
    .reduce((a, b) => (b.usual.length > a.usual.length ? b : a), usualMonths(group, months, shift));
  return usualMonths(group, months, ownShift(months, guess.usualOffset));
}

/**
 * The payments that repeat: the Expenses with the same Category, a similar note and the same
 * Currency, with a total of about the same amount (`amountTolerance`) in at least
 * `minRepeatMonths` of the `months`. A month counts only when it has 1 to `maxParts` such
 * Expenses. So a payment in two parts, such as rent, is one repeat, and frequent spending, such
 * as coffee, is not a repeat.
 * Each repeat uses its own months (see `ownShift`). The usual day is the day of the last part.
 * The repeats come in order of their usual day.
 */
export function findRepeats(expenses: RepeatExpense[], months: DayRange[]): Repeat[] {
  const groups = new Map<string, RepeatExpense[]>();
  for (const expense of expenses) {
    const key = JSON.stringify(repeatKeyOf(expense));
    groups.set(key, [...(groups.get(key) ?? []), expense]);
  }
  const repeats: Repeat[] = [];
  for (const [key, group] of groups) {
    const { usual, usualOffset } = findUsualMonths(group, months);
    if (usual.length < minRepeatMonths) continue;
    const latest = usual
      .map(({ parts }) => parts.at(-1)!)
      .reduce((a, b) => (b.date > a.date ? b : a));
    repeats.push({
      ...(JSON.parse(key) as RepeatKey),
      name: latest.note?.trim() || latest.categoryName || 'Uncategorized',
      categoryName: latest.categoryName,
      usualMinor: middle(usual.map((paid) => paid.totalMinor)),
      usualOffset,
    });
  }
  return repeats.sort((a, b) => a.usualOffset - b.usualOffset);
}
