import type { ReactNode } from 'react';
import { useSuspenseQuery } from '@tanstack/react-query';
import { router } from 'expo-router';
import { Pressable, Text, View } from 'react-native';
import { Skeleton } from '@/components/loading';
import { byMainCurrency, currencySymbol } from '@/lib/currency';
import { convertTo, rateFor, rowsInCurrency, type DisplayRate } from '@/lib/display-rate';
import { formatTransferRate } from '@/lib/transfer-amounts';
import { useScreenFocused } from '@/lib/screen-focus';
import { monthCycle, shortDay, shortMonthName, type DayRange } from '@/lib/periods';
import { currencyTotals, savingsRate } from '@/lib/report-presentation';
import { summaryHref, trendHref } from '@/lib/report-links';
import type { MonthlySummary } from '@/lib/reports';
import { investmentSplit, type InvestmentSplit, type MonthSplit } from '@/lib/investment-split';
import type { CurrencyTotal } from '@/lib/investments';
import { formatBalance } from '@/lib/transaction-format';
import {
  minimumPeriods,
  paceResult,
  againstUsualUpTo,
  type MoverRow,
  type ReadyPace,
} from '@/lib/usual-spending';
import { theme } from '@/theme';
import { ChangeBars, LineChart, ProgressMarks } from './charts.tsx';
import {
  investmentQuery,
  rangeReportQuery,
  regularQuery,
  trendQuery,
  worthQuery,
} from './queries.ts';
import type { WorthAtDay } from './read-reports.ts';
import { regularMonth, type RegularMonth } from './regular.ts';
import {
  aboveText,
  byDayText,
  pastPaceText,
  noRepeatsText,
  paidText,
  returnText,
  signed,
  suggestionsStartText,
} from './report-text.ts';
import { c, categoryName, Note, RefreshAlert } from './view.tsx';

const pictureSize = { width: 96, height: 44 };
/** The Net worth card draws this number of month ends. */
const worthPoints = 12;

/** The month that the overview shows, and how the cards combine Currencies. */
export type MonthScope = {
  period: DayRange;
  /** Today in the current month, or else the last day of the month. */
  anchor: number;
  current: boolean;
  monthStart: number;
  mainCurrency: string;
  rate: DisplayRate | null;
  hasInvestments: boolean;
};

export const cardSpendingQuery = ({ monthStart, anchor }: MonthScope) =>
  trendQuery(null, 'month', monthStart, anchor);
export const cardSummaryQuery = ({ period }: MonthScope) => rangeReportQuery(period, undefined);

/** The anchor day, and before it the last day of each of the months before it. */
function worthDays({ anchor, monthStart }: MonthScope) {
  const days = [anchor];
  while (days.length < worthPoints) days.unshift(monthCycle(days[0], monthStart).start - 1);
  return days;
}

export const cardWorthQuery = (scope: MonthScope) => worthQuery(worthDays(scope));
export const cardRegularQuery = ({ monthStart, anchor }: MonthScope) =>
  regularQuery(null, monthStart, anchor);
export const cardInvestmentQuery = ({ anchor, monthStart }: MonthScope) =>
  investmentQuery(anchor, monthStart);

type Amount = CurrencyTotal;

/**
 * One total in the main Currency. When the Display Rate converts an amount, `parts` gives the
 * amount in each Currency. When no rate converts the amounts, the total counts the main
 * Currency only. Then `leftOut` holds the amounts in the other Currencies.
 */
type MainTotal = { totalMinor: number; parts: string | null; leftOut: Amount[] };

const formatAmount = (row: Amount) => formatBalance(row.amountMinor, row.currencyCode);

function inMainCurrency(rows: Amount[], scope: MonthScope): MainTotal {
  const sums = new Map<string, number>();
  for (const row of rows)
    sums.set(row.currencyCode, (sums.get(row.currencyCode) ?? 0) + row.amountMinor);
  const amounts = [...sums]
    .filter(([, amountMinor]) => amountMinor !== 0)
    .sort(([a], [b]) => byMainCurrency(scope.mainCurrency)(a, b))
    .map(([currencyCode, amountMinor]) => ({ currencyCode, amountMinor }));
  const others = amounts.filter((row) => row.currencyCode !== scope.mainCurrency);
  const converted = rowsInCurrency(amounts, scope.rate, scope.mainCurrency);
  const totalMinor = converted.rows.reduce((sum, row) => sum + row.amountMinor, 0);
  if (converted.leftOutOthers) return { totalMinor, parts: null, leftOut: others };
  if (!others.length || !scope.rate) return { totalMinor, parts: null, leftOut: [] };
  const rate = `${currencySymbol(scope.mainCurrency)}${formatTransferRate(rateFor(scope.rate, others[0].currencyCode))}`;
  return { totalMinor, parts: `${amounts.map(formatAmount).join(' + ')} at ${rate}`, leftOut: [] };
}

const approx = (total: MainTotal) => (total.parts ? '≈ ' : '');
const leftOutText = (items: string[]) => `${items.join(' · ')} left out`;

/** The note, and then the amounts in other Currencies that a total leaves out. */
function withLeftOut(note: string, { leftOut }: MainTotal) {
  if (!leftOut.length) return note;
  return `${note} · ${leftOutText(leftOut.map((row) => `${formatAmount(row)} in ${row.currencyCode}`))}`;
}

const cardSurface = {
  minHeight: 64,
  backgroundColor: c.surface,
  padding: theme.spacing.lg,
  borderRadius: theme.radius.group,
  borderCurve: 'continuous',
} as const;

function OverviewCard({
  title,
  head,
  headColor = c.text,
  note,
  parts,
  picture,
  quiet = false,
  onPress,
}: {
  title: string;
  head: string;
  headColor?: string;
  note: string;
  /** The amount in each Currency of a converted total. */
  parts?: string | null;
  picture: ReactNode;
  quiet?: boolean;
  onPress: () => void;
}) {
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={[title, head, note, parts].filter(Boolean).join(', ')}
      onPress={onPress}
      style={({ pressed }) => ({
        flexDirection: 'row',
        alignItems: 'center',
        gap: theme.spacing.md,
        ...cardSurface,
        opacity: pressed ? 0.65 : 1,
      })}
    >
      <View style={{ flex: 1, gap: 2 }}>
        <Text style={{ color: quiet ? c.muted : c.text, fontWeight: '700' }}>{title}</Text>
        <Text
          style={{
            color: quiet ? c.muted : headColor,
            fontSize: theme.type.heading,
            fontWeight: '700',
            fontVariant: ['tabular-nums'],
          }}
        >
          {head}
        </Text>
        <Note>{note}</Note>
        {parts && <Text style={{ color: c.muted, fontSize: 11.5 }}>{parts}</Text>}
      </View>
      {picture}
    </Pressable>
  );
}

/** A grey card that waits for more full months of history. */
function NotEnoughCard({
  title,
  head,
  note,
  needed,
  onPress,
}: {
  title: string;
  head: string;
  note: string;
  needed: number;
  onPress: () => void;
}) {
  return (
    <OverviewCard
      title={title}
      head={head}
      note={note}
      picture={<ProgressMarks done={minimumPeriods - needed} total={minimumPeriods} />}
      quiet
      onPress={onPress}
    />
  );
}

const moreMonths = (needed: number) =>
  `Needs ${needed} more full ${needed === 1 ? 'month' : 'months'}`;

export function CardSkeleton({ title }: { title: string }) {
  return (
    <View
      accessibilityRole="progressbar"
      accessibilityLabel={`Loading ${title}`}
      style={{ gap: theme.spacing.xs, ...cardSurface }}
    >
      <Text style={{ color: c.text, fontWeight: '700' }}>{title}</Text>
      <Skeleton width="50%" height={20} />
      <Skeleton width="60%" height={12} />
    </View>
  );
}

type QueryState = { error: Error | null; isFetching: boolean; refetch: () => Promise<unknown> };

/**
 * A card with a line under it when a refresh of its reads failed. The line has a Retry button.
 * The card keeps its data.
 */
function WithRefresh({
  title,
  reads,
  children,
}: {
  title: string;
  reads: QueryState[];
  children: ReactNode;
}) {
  const failed = reads.filter((read) => read.error && !read.isFetching);
  return (
    <View style={{ gap: theme.spacing.sm }}>
      {children}
      {failed.length > 0 && (
        <RefreshAlert
          message="Could not refresh this card."
          retryLabel={`Retry ${title}`}
          retry={() => failed.forEach((read) => void read.refetch())}
        />
      )}
    </View>
  );
}

/** The spending of the month and the months before it, in the main Currency. */
function useSpending(scope: MonthScope) {
  const focused = useScreenFocused();
  const read = useSuspenseQuery({ ...cardSpendingQuery(scope), subscribed: focused });
  const { rows } = rowsInCurrency(read.data.rows, scope.rate, scope.mainCurrency);
  const month = inMainCurrency(
    read.data.rows.filter((row) => row.date >= scope.period.start && row.date <= scope.anchor),
    scope,
  );
  return { read, rows, periods: read.data.periods, month };
}

/** The texts of the Pace card when usual is known. `above` is true when spending is above usual. */
function paceTexts(pace: ReadyPace, scope: MonthScope) {
  const money = (minor: number) => formatBalance(minor, scope.mainCurrency);
  if (!scope.current)
    return {
      ...pastPaceText(pace, 'month', scope.mainCurrency),
      above: pace.spentMinor > pace.usualFullMinor,
    };
  if (pace.allowanceMinor < 0)
    return {
      head: aboveText(pace.spentMinor, pace.usualFullMinor, scope.mainCurrency),
      note: `Spent ${money(pace.spentMinor)} by day ${pace.dayOfPeriod} · usual month ${money(pace.usualFullMinor)}`,
      above: true,
    };
  return {
    head: `${money(pace.allowanceMinor)} left`,
    note: `to stay at a usual month · ${byDayText(pace, scope.mainCurrency)}`,
    above: pace.spentMinor > pace.usualMinor,
  };
}

export function PaceCard({ scope }: { scope: MonthScope }) {
  const { read, rows, periods, month } = useSpending(scope);
  const pace = paceResult(rows, periods, scope.anchor, scope.mainCurrency);
  const open = () =>
    router.push(trendHref('pace', undefined, scope.mainCurrency, { start: scope.period.start }));
  let card: ReactNode;
  if (pace.status === 'notEnough') {
    const spent = formatBalance(pace.spentMinor, scope.mainCurrency);
    card = (
      <NotEnoughCard
        title="Pace"
        head={`${approx(month)}${spent} ${scope.current ? 'so far' : 'spent'}`}
        note={withLeftOut(`${moreMonths(pace.needed)} to know your usual`, month)}
        needed={pace.needed}
        onPress={open}
      />
    );
  } else {
    const { head, note, above } = paceTexts(pace, scope);
    card = (
      <OverviewCard
        title="Pace"
        head={`${approx(month)}${head}`}
        headColor={above ? c.warning : c.accent}
        note={withLeftOut(note, month)}
        picture={
          <LineChart
            {...pictureSize}
            slots={pace.length}
            zeroBased
            band={{ low: pace.low, high: pace.high }}
            lines={[{ values: pace.spent, color: above ? c.warning : c.accent }]}
            accessibilityLabel="Spending against the usual range"
          />
        }
        onPress={open}
      />
    );
  }
  return (
    <WithRefresh title="Pace" reads={[read]}>
      {card}
    </WithRefresh>
  );
}

/** The 3 Categories that changed most against usual, and a note for the card. */
function moverTexts(rows: MoverRow[], scope: MonthScope) {
  const changed = rows
    .map((row) => ({ name: row.name, change: row.nowMinor - row.usualMinor }))
    .filter((row) => row.change !== 0)
    .sort((a, b) => Math.abs(b.change) - Math.abs(a.change));
  const label = ({ name, change }: (typeof changed)[number]) =>
    `${categoryName(name)} ${signed(change, scope.mainCurrency)}`;
  const month = shortMonthName(scope.period);
  return {
    head: changed.length ? label(changed[0]) : 'No change against usual',
    headColor: changed[0]?.change < 0 ? c.accent : c.warning,
    note:
      changed.slice(1, 3).map(label).join(' · ') ||
      (scope.current ? `${month} so far` : `In ${month}`),
    changes: changed.slice(0, 3).map((row) => row.change),
  };
}

export function MoversCard({ scope }: { scope: MonthScope }) {
  const { read, rows, periods } = useSpending(scope);
  const movers = againstUsualUpTo(rows, periods, scope.anchor, scope.mainCurrency);
  const open = () =>
    router.push(trendHref('movers', undefined, scope.mainCurrency, { start: scope.period.start }));
  let card: ReactNode;
  if (movers.status === 'notEnough')
    card = (
      <NotEnoughCard
        title="Movers"
        head="Not enough history"
        note={moreMonths(movers.needed)}
        needed={movers.needed}
        onPress={open}
      />
    );
  else {
    const { head, headColor, note, changes } = moverTexts(movers.rows, scope);
    card = (
      <OverviewCard
        title="Movers"
        head={head}
        headColor={headColor}
        note={note}
        picture={<ChangeBars {...pictureSize} changes={changes} />}
        onPress={open}
      />
    );
  }
  return (
    <WithRefresh title="Movers" reads={[read]}>
      {card}
    </WithRefresh>
  );
}

/** Income and Expense of the month in the main Currency. */
function monthTotals(summaries: MonthlySummary[], scope: MonthScope) {
  const total = (pick: (row: MonthlySummary) => number) =>
    inMainCurrency(
      summaries.map((row) => ({ currencyCode: row.currencyCode, amountMinor: pick(row) })),
      scope,
    );
  return { income: total((row) => row.incomeMinor), expense: total((row) => row.expenseMinor) };
}

/** A bar with the 3 largest Categories and then the rest. */
function SpendingBar({ largest, restMinor }: { largest: number[]; restMinor: number }) {
  const colors = [c.accent, '#8cc8ef', c.warning];
  return (
    <View
      style={{
        width: pictureSize.width,
        height: 12,
        flexDirection: 'row',
        borderRadius: 4,
        overflow: 'hidden',
        backgroundColor: c.raised,
        gap: 2,
      }}
    >
      {largest.map((amountMinor, index) =>
        amountMinor > 0 ? (
          <View key={index} style={{ flex: amountMinor, backgroundColor: colors[index] }} />
        ) : null,
      )}
      {restMinor > 0 && <View style={{ flex: restMinor, backgroundColor: c.raised }} />}
    </View>
  );
}

/** The Income and the Expense in each other Currency that the Month summary leaves out. */
function summaryLeftOut(
  summaries: MonthlySummary[],
  { income, expense }: ReturnType<typeof monthTotals>,
  mainCurrency: string,
) {
  if (!income.leftOut.length && !expense.leftOut.length) return null;
  const others = summaries.filter(
    (row) => row.currencyCode !== mainCurrency && (row.incomeMinor !== 0 || row.expenseMinor !== 0),
  );
  return leftOutText(
    others.map((row) => {
      const amounts = [
        row.expenseMinor !== 0 && `${formatBalance(row.expenseMinor, row.currencyCode)} spent`,
        row.incomeMinor !== 0 && `${formatBalance(row.incomeMinor, row.currencyCode)} Income`,
      ].filter(Boolean);
      return `${amounts.join(' and ')} in ${row.currencyCode}`;
    }),
  );
}

export function SummaryCard({ scope }: { scope: MonthScope }) {
  const focused = useScreenFocused();
  const read = useSuspenseQuery({ ...cardSummaryQuery(scope), subscribed: focused });
  const currency = scope.mainCurrency;
  const money = (minor: number) => formatBalance(minor, currency);
  const { summaries } = read.data;
  const totals = monthTotals(summaries, scope);
  const { income, expense } = totals;
  const spending = rowsInCurrency(read.data.spending, scope.rate, currency).rows;
  const categories = currencyTotals({ summaries: [], spending }, currency).categories;
  let incomeNote = 'No Income';
  const percent = savingsRate(income.totalMinor, expense.totalMinor);
  if (percent !== null) {
    const share = percent >= 0 ? `${percent}% kept` : `${-percent}% over`;
    incomeNote = `Income ${approx(income)}${money(income.totalMinor)} · ${share}`;
  }
  const leftOut = summaryLeftOut(summaries, totals, currency);
  return (
    <WithRefresh title="Month summary" reads={[read]}>
      <OverviewCard
        title="Month summary"
        head={`${approx(expense)}${money(expense.totalMinor)} spent`}
        note={leftOut ? `${incomeNote} · ${leftOut}` : incomeNote}
        parts={expense.parts}
        picture={
          <SpendingBar
            largest={categories.slice(0, 3).map((row) => row.amountMinor)}
            restMinor={categories.slice(3).reduce((sum, row) => sum + row.amountMinor, 0)}
          />
        }
        onPress={() => router.push(summaryHref(scope.period.start))}
      />
    </WithRefresh>
  );
}

/** The texts of the Regular payments card with confirmed repeats. */
function regularTexts(month: RegularMonth, scope: MonthScope) {
  const money = (minor: number) => formatBalance(minor, scope.mainCurrency);
  if (!scope.current)
    return { head: `${money(month.paidMinor)} paid`, note: paidText(month, { late: 'none' }) };
  return { head: `${money(month.usualMinor)} a month`, note: paidText(month, { late: 'name' }) };
}

export function RegularCard({ scope }: { scope: MonthScope }) {
  const focused = useScreenFocused();
  const read = useSuspenseQuery({ ...cardRegularQuery(scope), subscribed: focused });
  const month = regularMonth(read.data, scope.mainCurrency, scope.anchor);
  const open = () =>
    router.push(trendHref('regular', undefined, scope.mainCurrency, { start: scope.period.start }));
  const title = 'Regular payments';
  let card: ReactNode;
  if (month.regular.length > 0) {
    const { head, note } = regularTexts(month, scope);
    card = (
      <OverviewCard
        title={title}
        head={head}
        note={note}
        picture={<ProgressMarks done={month.paidCount} total={month.regular.length} />}
        onPress={open}
      />
    );
  } else if (month.suggested.length > 0) {
    const count = month.suggested.length;
    card = (
      <OverviewCard
        title={title}
        head={`${count} ${count === 1 ? 'repeat' : 'repeats'} to check`}
        note={month.suggested.map((repeat) => repeat.name).join(', ')}
        picture={<ProgressMarks done={0} total={count} />}
        quiet
        onPress={open}
      />
    );
  } else if (month.needed > 0)
    card = (
      <NotEnoughCard
        title={title}
        head="Nothing yet"
        note={suggestionsStartText(month.needed)}
        needed={month.needed}
        onPress={open}
      />
    );
  else
    card = (
      <OverviewCard
        title={title}
        head="Nothing to check"
        note={noRepeatsText}
        picture={null}
        quiet
        onPress={open}
      />
    );
  return (
    <WithRefresh title={title} reads={[read]}>
      {card}
    </WithRefresh>
  );
}

const onDay = (rows: WorthAtDay[], day: number) => rows.filter((row) => row.day === day);

/** One series in the main Currency when the rate converts every total, or else one for each Currency. */
function worthSeries(rows: WorthAtDay[], days: number[], scope: MonthScope) {
  const combined = days.map((day) => convertTo(onDay(rows, day), scope.rate, scope.mainCurrency));
  if (combined.every((value): value is number => value !== null))
    return [{ currencyCode: scope.mainCurrency, values: combined }];
  const currencies = [...new Set(rows.map((row) => row.currencyCode))].sort(
    byMainCurrency(scope.mainCurrency),
  );
  return currencies.map((currencyCode) => ({
    currencyCode,
    values: days.map(
      (day) => onDay(rows, day).find((row) => row.currencyCode === currencyCode)?.amountMinor ?? 0,
    ),
  }));
}

export function NetWorthCard({ scope }: { scope: MonthScope }) {
  const focused = useScreenFocused();
  // The overview prefetches both reads, so they start together.
  const worth = useSuspenseQuery({ ...cardWorthQuery(scope), subscribed: focused });
  const summary = useSuspenseQuery({ ...cardSummaryQuery(scope), subscribed: focused });
  const days = worthDays(scope);
  const series = worthSeries(worth.data, days, scope);
  const amounts = series
    .map(({ values, currencyCode }) => formatBalance(values.at(-1)!, currencyCode))
    .join(' · ');
  let head = amounts;
  let note = 'One total for each Currency';
  let parts: string | null = null;
  if (series.length === 1) {
    const [{ values, currencyCode }] = series;
    const end = inMainCurrency(onDay(worth.data, scope.anchor), scope);
    const { income, expense } = monthTotals(summary.data.summaries, scope);
    const savedMinor = income.totalMinor - expense.totalMinor;
    const changeMinor = values.at(-1)! - values.at(-2)!;
    const when = scope.current ? 'this month' : `in ${shortMonthName(scope.period)}`;
    // With no Investments, no market moves the total. Then the change can be all from saving.
    const source =
      !scope.hasInvestments && changeMinor === savedMinor
        ? 'all from saving'
        : `saved ${formatBalance(savedMinor, currencyCode)}`;
    head = `${approx(end)}${amounts}`;
    note = `${signed(changeMinor, currencyCode)} ${when} · ${source}`;
    parts = end.parts;
  }
  return (
    <WithRefresh title="Net worth" reads={[worth, summary]}>
      <OverviewCard
        title="Net worth"
        head={scope.current ? head : `${head} on ${shortDay(scope.anchor)}`}
        headColor={c.accent}
        note={note}
        parts={parts}
        picture={
          <View style={{ gap: 4 }}>
            {series.map((item) => (
              <LineChart
                key={item.currencyCode}
                width={pictureSize.width}
                height={series.length > 1 ? (pictureSize.height - 4) / 2 : pictureSize.height}
                slots={item.values.length}
                lines={[{ values: item.values, color: c.accent }]}
                accessibilityLabel={`Total at each month end in ${item.currencyCode}`}
              />
            ))}
          </View>
        }
        onPress={() =>
          router.push(
            trendHref('net-worth', undefined, scope.mainCurrency, { start: scope.period.start }),
          )
        }
      />
    </WithRefresh>
  );
}

/** The value and the money put in at each month end in one Currency. */
const oneCurrencyLines = ({ months }: InvestmentSplit) => ({
  value: months.map((month) => month.valueMinor),
  putIn: months.map((month) => month.putInTotalMinor),
});

const known = (minor: number | null): minor is number => minor !== null;

/** One amount for each split, in the Currency of the split. */
const amountsOf = (splits: InvestmentSplit[], pick: (split: InvestmentSplit) => number) =>
  splits.map((split) => ({ currencyCode: split.currencyCode, amountMinor: pick(split) }));

/** The value and the money put in at each month end, in the main Currency. */
function investmentLines(splits: InvestmentSplit[], scope: MonthScope) {
  const converted = (pick: (month: MonthSplit) => number) =>
    (splits[0]?.months ?? []).map((_, monthIndex) =>
      convertTo(
        amountsOf(splits, (split) => pick(split.months[monthIndex])),
        scope.rate,
        scope.mainCurrency,
      ),
    );
  const value = converted((month) => month.valueMinor);
  const putIn = converted((month) => month.putInTotalMinor);
  if (value.every(known) && putIn.every(known)) return { value, putIn };
  return oneCurrencyLines(
    splits.find((split) => split.currencyCode === scope.mainCurrency) ?? splits[0],
  );
}

export function InvestmentsCard({ scope }: { scope: MonthScope }) {
  const focused = useScreenFocused();
  const read = useSuspenseQuery({ ...cardInvestmentQuery(scope), subscribed: focused });
  const splits = [...new Set(read.data.balances.map((balance) => balance.currencyCode))]
    .sort(byMainCurrency(scope.mainCurrency))
    .map((currencyCode) => investmentSplit(read.data, currencyCode));
  const total = (pick: (split: InvestmentSplit) => number) =>
    inMainCurrency(amountsOf(splits, pick), scope);
  const value = total((split) => split.valueMinor);
  const putIn = total((split) => split.putInMinor);
  const ownReturns = total((split) => split.returnMinor);
  const otherDividends = inMainCurrency(
    splits.flatMap((split) => split.otherDividends),
    scope,
  );
  const returnMinor = ownReturns.totalMinor + otherDividends.totalMinor;
  const coversEveryCurrency = !value.leftOut.length && !otherDividends.leftOut.length;
  const note = `Total return ${returnText(returnMinor, scope.current && coversEveryCurrency ? putIn.totalMinor : null, scope.mainCurrency)}`;
  const leftOut = [
    ...value.leftOut.map((row) => `${formatAmount(row)} in ${row.currencyCode}`),
    ...otherDividends.leftOut.map(
      (row) => `${formatAmount(row)} of Dividends in ${row.currencyCode}`,
    ),
  ];
  const money = (minor: number) => formatBalance(minor, scope.mainCurrency);
  const head = `${approx(value)}${money(value.totalMinor)}`;
  const lines = investmentLines(splits, scope);
  return (
    <WithRefresh title="Investments" reads={[read]}>
      <OverviewCard
        title="Investments"
        head={scope.current ? head : `${head} on ${shortDay(scope.anchor)}`}
        headColor={c.accent}
        note={leftOut.length ? `${note} · ${leftOutText(leftOut)}` : note}
        parts={value.parts}
        picture={
          <LineChart
            width={pictureSize.width}
            height={pictureSize.height}
            slots={lines.value.length}
            lines={[
              { values: lines.putIn, color: c.liquid, dashed: true },
              { values: lines.value, color: c.accent },
            ]}
            accessibilityLabel="Value and money put in at each month end"
          />
        }
        onPress={() =>
          router.push(
            trendHref('investments', undefined, scope.mainCurrency, { start: scope.period.start }),
          )
        }
      />
    </WithRefresh>
  );
}
