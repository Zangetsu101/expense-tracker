// The statement dates and due dates of a Credit Card (ADR 0016). A card has one statement for
// each calendar month. Its dates come from the usual days, unless the user changed that month.
import { monthEndDay, monthIndex, type DayRange, type MonthIndex } from './periods.ts';

type UsualDays = { statementDay: number | null; dueDay: number | null };
/** The usual days that a card had in the months before `beforeMonth`. */
export type EarlierDays = {
  beforeMonth: MonthIndex;
  statementDay: number;
  dueDay: number | null;
};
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
type ScheduledDates = CardDates & { statementDay: number };
const hasStatementDay = (dates: CardDates): dates is ScheduledDates => dates.statementDay !== null;

export type CardStatement = {
  month: MonthIndex;
  statementDate: number;
  dueDate: number | null;
  usualStatementDate: number;
  /** The first due day after the statement date, or null without a due day. */
  usualDueDate: number | null;
};
/** The dates that the user can change for one month. */
export type StatementDates = Pick<CardStatement, 'month' | 'statementDate' | 'dueDate'>;

/** The date of a day of the month. In a short month, a later day becomes the last date. */
export const usualDateInMonth = (month: MonthIndex, day: number) =>
  Math.min(monthEndDay(month - 1) + day, monthEndDay(month));

const daysOf = <Dates extends CardDates>(dates: Dates, month: MonthIndex): EarlierDays | Dates =>
  dates.earlierDays.find(({ beforeMonth }) => month < beforeMonth) ?? dates;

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

const dueDateIfAfter = (statementDate: number, dueDate: number | null | undefined) =>
  dueDate != null && dueDate > statementDate ? dueDate : null;

function statementOf(dates: ScheduledDates, month: MonthIndex): CardStatement {
  const { statementDay } = daysOf(dates, month);
  const changed = dates.changedStatements.find((row) => row.month === month);
  const usualStatementDate = usualDateInMonth(month, statementDay);
  const statementDate = changed?.statementDate ?? usualStatementDate;
  const usualDueDate = usualDueDateFor(dates, month, statementDate);
  const changedDueDate = dueDateIfAfter(statementDate, changed?.dueDate);
  return {
    month,
    statementDate,
    dueDate: usualDueDate === null ? null : (changedDueDate ?? usualDueDate),
    usualStatementDate,
    usualDueDate,
  };
}

export type RecentStatements = {
  previous: CardStatement;
  /** The last statement that closed on or before today. */
  last: CardStatement;
  next: CardStatement;
  following: CardStatement;
};

/** The statements around today, or null when the card has no statement day. */
export function recentStatements(dates: CardDates, today: number): RecentStatements | null {
  return hasStatementDay(dates) ? statementsAround(dates, today) : null;
}

function statementsAround(dates: ScheduledDates, today: number): RecentStatements {
  const at = (month: MonthIndex) => statementOf(dates, month);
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

const inOrder = (dates: ScheduledDates, from: MonthIndex, to: MonthIndex) => {
  for (let month = from; month < to; month++)
    if (statementOf(dates, month).statementDate >= statementOf(dates, month + 1).statementDate)
      return false;
  return true;
};

const withoutRepeats = (periods: EarlierDays[], current: UsualDays) =>
  periods.filter((days, index) => {
    const after = periods[index + 1] ?? current;
    return days.statementDay !== after.statementDay || days.dueDay !== after.dueDay;
  });

/** Sets the usual days that `change` has, from `from` on. The months before it keep their days. */
function changeDaysFrom(
  dates: ScheduledDates,
  from: MonthIndex,
  change: Partial<EarlierDays>,
): ScheduledDates {
  const { statementDay, dueDay } = { ...dates, ...change };
  const before = daysOf(dates, from - 1);
  const periods = [
    ...dates.earlierDays.filter(({ beforeMonth }) => beforeMonth < from),
    { beforeMonth: from, statementDay: before.statementDay, dueDay: before.dueDay },
    ...dates.earlierDays
      .filter(({ beforeMonth }) => beforeMonth > from)
      .map((days) => ({ ...days, ...change })),
  ];
  const earlierDays = withoutRepeats(periods, { statementDay, dueDay });
  return { ...dates, statementDay, dueDay, earlierDays };
}

function setDueDayOfAllMonths(dates: ScheduledDates, dueDay: number | null): ScheduledDates {
  const { statementDay } = dates;
  const periods = dates.earlierDays.map((days) => ({ ...days, dueDay }));
  return { ...dates, dueDay, earlierDays: withoutRepeats(periods, { statementDay, dueDay }) };
}

/** The changed dates of a statement. Null means the usual date, as in storage. */
export const changedDates = ({
  statementDate,
  usualStatementDate,
  dueDate,
  usualDueDate,
}: CardStatement) => ({
  statementDate: statementDate === usualStatementDate ? null : statementDate,
  dueDate: dueDate === usualDueDate ? null : dueDate,
});

export const isChanged = (statement: CardStatement) => {
  const { statementDate, dueDate } = changedDates(statement);
  return statementDate !== null || dueDate !== null;
};

const changesOf = (statements: CardStatement[]): ChangedStatement[] =>
  statements
    .filter(isChanged)
    .map((statement) => ({ month: statement.month, ...changedDates(statement) }));

/**
 * Changes the usual days. A closed statement keeps its dates, so a new day starts from the
 * next statement. A first statement day or due day applies to all months.
 */
export function changeUsualDays(dates: CardDates, days: UsualDays, today: number): CardDates {
  const { statementDay, dueDay } = days;
  if (statementDay === null || !hasStatementDay(dates))
    return { statementDay, dueDay, earlierDays: [], changedStatements: [] };
  let changed: ScheduledDates = dates;
  const nextMonth = statementsAround(dates, today).next.month;
  if (statementDay !== dates.statementDay) {
    const lastChange = Math.max(nextMonth, ...dates.changedStatements.map(({ month }) => month));
    let from = nextMonth;
    const withNewDayFrom = (month: MonthIndex) => changeDaysFrom(dates, month, { statementDay });
    while (
      usualDateInMonth(from, statementDay) <= today ||
      (from <= lastChange + 1 && !inOrder(withNewDayFrom(from), nextMonth - 1, lastChange + 2))
    )
      from++;
    changed = withNewDayFrom(from);
  }
  if (dueDay !== dates.dueDay)
    changed =
      dueDay === null || dates.dueDay === null
        ? setDueDayOfAllMonths(changed, dueDay)
        : changeDaysFrom(changed, nextMonth, { dueDay });
  const statements = changed.changedStatements.map(({ month }) => statementOf(changed, month));
  return { ...changed, changedStatements: changesOf(statements) };
}

const noStatementDay = 'Set a statement day first.';
const orderError = 'A statement must close after the one before it and before the next one.';

export function changeStatement(
  dates: CardDates,
  { month, statementDate, dueDate }: StatementDates,
): CardDates {
  if (!hasStatementDay(dates)) throw new Error(noStatementDay);
  const others = dates.changedStatements.filter((row) => row.month !== month);
  const moved = {
    ...dates,
    changedStatements: [...others, { month, statementDate, dueDate: null }],
  };
  const statement = statementOf(moved, month);
  if (!inOrder(moved, month - 1, month + 1)) throw new Error(orderError);
  if (dueDate !== null && dueDate <= statementDate)
    throw new Error('The due date must be after the statement date.');
  const changedStatements = [...others, ...changesOf([{ ...statement, dueDate }])];
  return { ...dates, changedStatements: changedStatements.sort((a, b) => a.month - b.month) };
}

export function resetStatement(dates: CardDates, month: MonthIndex): CardDates {
  if (!hasStatementDay(dates)) throw new Error(noStatementDay);
  const changedStatements = dates.changedStatements.filter((row) => row.month !== month);
  const reset = { ...dates, changedStatements };
  if (!inOrder(reset, month - 1, month + 1)) throw new Error(orderError);
  return reset;
}

export const editableStatements = ['last', 'next'] as const;
export type EditableStatement = (typeof editableStatements)[number];

/** The statement dates that keep a statement between the ones around it. */
export const statementDateRange = (
  { previous, last, next, following }: RecentStatements,
  which: EditableStatement,
): DayRange =>
  which === 'last'
    ? { start: previous.statementDate + 1, end: next.statementDate }
    : { start: last.statementDate + 1, end: following.statementDate };
