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

/** The number of full months before a month in which the rule looks for repeats. */
export const repeatWindow = 4;
/** The number of months, of the `repeatWindow` months, that must have the payment. */
export const minRepeatMonths = 3;
const amountTolerance = 0.2;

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

/** The middle value. Of two middle values, the lower one. */
function middle(values: number[]) {
  const sorted = [...values].sort((a, b) => a - b);
  return sorted[Math.floor((sorted.length - 1) / 2)];
}

const aboutUsual = (amountMinor: number, usualMinor: number) =>
  Math.abs(amountMinor - usualMinor) <= amountTolerance * usualMinor;

/** The one Expense of each month that is about the middle amount of the group. */
function oneUsualPaymentEachMonth(group: RepeatExpense[], months: DayRange[]) {
  const inMonths = group.filter((item) => months.some((month) => inRange(item.date, month)));
  if (inMonths.length === 0) return [];
  const middleMinor = middle(inMonths.map((item) => item.amountMinor));
  return months.flatMap((month) => {
    const usual = inMonths.filter(
      (item) => inRange(item.date, month) && aboutUsual(item.amountMinor, middleMinor),
    );
    return usual.length === 1 ? [{ ...usual[0], offset: usual[0].date - month.start }] : [];
  });
}

/**
 * The payments that repeat: an Expense with the same Category and a similar note, at about the
 * same amount (±20%), in at least `minRepeatMonths` of the `months`. A month counts only when
 * exactly one such Expense is about the usual amount. So frequent spending, such as coffee, is
 * not a repeat. The repeats come in order of their usual day.
 */
export function findRepeats(expenses: RepeatExpense[], months: DayRange[]): Repeat[] {
  const groups = new Map<string, RepeatExpense[]>();
  for (const expense of expenses) {
    const key = JSON.stringify(repeatKeyOf(expense));
    groups.set(key, [...(groups.get(key) ?? []), expense]);
  }
  const repeats: Repeat[] = [];
  for (const [key, group] of groups) {
    const usual = oneUsualPaymentEachMonth(group, months);
    if (usual.length < minRepeatMonths) continue;
    const latest = usual.reduce((a, b) => (b.date > a.date ? b : a));
    repeats.push({
      ...(JSON.parse(key) as RepeatKey),
      name: latest.note?.trim() || latest.categoryName || 'Uncategorized',
      categoryName: latest.categoryName,
      usualMinor: middle(usual.map((item) => item.amountMinor)),
      usualOffset: middle(usual.map((item) => item.offset)),
    });
  }
  return repeats.sort((a, b) => a.usualOffset - b.usualOffset);
}
