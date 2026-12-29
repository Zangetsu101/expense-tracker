// The statement dates and due dates of a Credit Card (ADR 0016). A card has one statement for
// each calendar month. Its dates come from the usual days, unless the user changed that month.
import { monthEndDay, monthIndex, type MonthIndex } from './periods.ts';

type UsualDays = { statementDay: number | null; dueDay: number | null };
/** The usual days that a card had in the months before `beforeMonth`. */
export type EarlierDays = UsualDays & { beforeMonth: MonthIndex };
/** The dates that the user changed for the statement of one month. Null means the usual date. */
export type ChangedStatement = {
  month: MonthIndex;
  statementDate: number | null;
  dueDate: number | null;
};
export type CardDates = UsualDays & {
  /** In order of month. */
  earlierDays: EarlierDays[];
  changedStatements: ChangedStatement[];
};
export type CardStatement = {
  month: MonthIndex;
  statementDate: number;
  dueDate: number | null;
  usualStatementDate: number;
  /** The first due day after the statement date, or null without a due day. */
  usualDueDate: number | null;
};

/** The date of a day of the month. In a short month, a later day becomes the last date. */
export const usualDateInMonth = (month: MonthIndex, day: number) =>
  Math.min(monthEndDay(month - 1) + day, monthEndDay(month));

const daysOf = (dates: CardDates, month: MonthIndex): UsualDays =>
  dates.earlierDays.find(({ beforeMonth }) => month < beforeMonth) ?? dates;

/** The first due day after `date`. */
function dueDateAfter(date: number, dueDay: number): number {
  const month = monthIndex(date);
  const sameMonth = usualDateInMonth(month, dueDay);
  return sameMonth > date ? sameMonth : usualDateInMonth(month + 1, dueDay);
}

/** The usual due date of a month when its statement closes on `statementDate`. */
export function usualDueDateFor(dates: CardDates, month: MonthIndex, statementDate: number) {
  const { dueDay } = daysOf(dates, month);
  return dueDay === null ? null : dueDateAfter(statementDate, dueDay);
}

/** The statement of one month, or null when the card has no statement day. */
function statementOf(dates: CardDates, month: MonthIndex): CardStatement | null {
  const { statementDay } = daysOf(dates, month);
  if (statementDay === null) return null;
  const changed = dates.changedStatements.find((row) => row.month === month);
  const usualStatementDate = usualDateInMonth(month, statementDay);
  const statementDate = changed?.statementDate ?? usualStatementDate;
  const usualDueDate = usualDueDateFor(dates, month, statementDate);
  // A later change of the usual statement day can move the statement past a changed due date.
  const changedDueDate =
    changed?.dueDate != null && changed.dueDate > statementDate ? changed.dueDate : null;
  return {
    month,
    statementDate,
    dueDate: usualDueDate === null ? null : (changedDueDate ?? usualDueDate),
    usualStatementDate,
    usualDueDate,
  };
}

export type RecentStatements = {
  /** The statement before the last one. */
  previous: CardStatement;
  /** The last statement that closed on or before today. */
  last: CardStatement;
  next: CardStatement;
  following: CardStatement;
};

/** The statements around today, or null when the card has no statement day. */
export function recentStatements(dates: CardDates, today: number): RecentStatements | null {
  if (dates.statementDay === null) return null;
  const at = (month: MonthIndex) => statementOf(dates, month)!;
  let month = Math.max(
    monthIndex(today) + 1,
    ...dates.changedStatements.map((changed) => changed.month + 1),
  );
  while (at(month).statementDate > today) month--;
  return {
    previous: at(month - 1),
    last: at(month),
    next: at(month + 1),
    following: at(month + 2),
  };
}

const inOrder = (dates: CardDates, from: MonthIndex, to: MonthIndex) => {
  for (let month = from; month < to; month++)
    if (statementOf(dates, month)!.statementDate >= statementOf(dates, month + 1)!.statementDate)
      return false;
  return true;
};

/** Sets the usual days that `change` has, from `from` on. The months before it keep their days. */
function changeDaysFrom(dates: CardDates, from: MonthIndex, change: Partial<UsualDays>): CardDates {
  const { statementDay, dueDay } = { ...dates, ...change };
  const periods = [
    ...dates.earlierDays.filter(({ beforeMonth }) => beforeMonth < from),
    { ...daysOf(dates, from - 1), beforeMonth: from },
    ...dates.earlierDays
      .filter(({ beforeMonth }) => beforeMonth > from)
      .map((days) => ({ ...days, ...change })),
  ].map((days) => ({
    beforeMonth: days.beforeMonth,
    statementDay: days.statementDay,
    dueDay: days.dueDay,
  }));
  // Days that are equal to the days after them add nothing.
  const earlierDays = periods.filter((days, index) => {
    const after = periods[index + 1] ?? { statementDay, dueDay };
    return days.statementDay !== after.statementDay || days.dueDay !== after.dueDay;
  });
  return { ...dates, statementDay, dueDay, earlierDays };
}

/**
 * Changes the usual days. A closed statement keeps its dates, so a new day starts from the
 * next statement. A first statement day or due day applies to all months.
 */
export function changeUsualDays(dates: CardDates, days: UsualDays, today: number): CardDates {
  const { statementDay, dueDay } = days;
  if (statementDay === null || dates.statementDay === null)
    return { statementDay, dueDay, earlierDays: [], changedStatements: [] };
  let changed = dates;
  const nextMonth = recentStatements(dates, today)!.next.month;
  if (statementDay !== dates.statementDay) {
    const lastChange = Math.max(nextMonth, ...dates.changedStatements.map(({ month }) => month));
    let from = nextMonth;
    const startsAt = (month: MonthIndex) => changeDaysFrom(dates, month, { statementDay });
    while (
      usualDateInMonth(from, statementDay) <= today ||
      (from <= lastChange + 1 && !inOrder(startsAt(from), nextMonth - 1, lastChange + 2))
    )
      from++;
    changed = startsAt(from);
  }
  if (dueDay === dates.dueDay) return changed;
  if (dueDay !== null && dates.dueDay !== null)
    return changeDaysFrom(changed, nextMonth, { dueDay });
  // The card gets its first due day, or has no due day from now on.
  return {
    ...changed,
    dueDay,
    earlierDays: changed.earlierDays
      .map((earlier) => ({ ...earlier, dueDay }))
      .filter(
        (earlier, index, all) =>
          earlier.statementDay !== (all[index + 1]?.statementDay ?? changed.statementDay),
      ),
    changedStatements: changed.changedStatements
      .map((statement) => ({ ...statement, dueDate: null }))
      .filter((statement) => statement.statementDate !== null),
  };
}

const orderError = 'A statement must close after the one before it and before the next one.';

/** Changes the dates of one statement. A usual date is not stored as a change. */
export function changeStatement(
  dates: CardDates,
  month: MonthIndex,
  { statementDate, dueDate }: Pick<CardStatement, 'statementDate' | 'dueDate'>,
): CardDates {
  const others = dates.changedStatements.filter((row) => row.month !== month);
  const moved = {
    ...dates,
    changedStatements: [...others, { month, statementDate, dueDate: null }],
  };
  const usual = statementOf(moved, month);
  if (!usual) throw new Error('Set a statement day first.');
  if (!inOrder(moved, month - 1, month + 1)) throw new Error(orderError);
  if (dueDate !== null && dueDate <= statementDate)
    throw new Error('The due date must be after the statement date.');
  const change = {
    month,
    statementDate: statementDate === usual.usualStatementDate ? null : statementDate,
    dueDate: dueDate === usual.usualDueDate ? null : dueDate,
  };
  const isChanged = change.statementDate !== null || change.dueDate !== null;
  return {
    ...dates,
    changedStatements: (isChanged ? [...others, change] : others).sort((a, b) => a.month - b.month),
  };
}

/** Puts the usual statement date and due date of one month back. */
export function resetStatement(dates: CardDates, month: MonthIndex): CardDates {
  const changedStatements = dates.changedStatements.filter((row) => row.month !== month);
  const reset = { ...dates, changedStatements };
  if (!inOrder(reset, month - 1, month + 1)) throw new Error(orderError);
  return reset;
}
