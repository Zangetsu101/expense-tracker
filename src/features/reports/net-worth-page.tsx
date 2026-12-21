import { useDeferredValue, useState, type ComponentProps, type ReactNode } from 'react';
import { usePrefetchQuery, useSuspenseQueries, useSuspenseQuery } from '@tanstack/react-query';
import { router, useLocalSearchParams } from 'expo-router';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import { DisplayRateLink } from '@/components/display-rate-link';
import { DisplayRateSheet } from '@/components/display-rate-sheet';
import type { AccountKindName } from '@/lib/account-kind';
import { parseRouteId } from '@/lib/account-selection';
import type { ManagedAccount } from '@/lib/accounts';
import type { DisplayRate } from '@/lib/display-rate';
import {
  investmentReturnTotals,
  type CurrencyTotal,
  type InvestmentBalance,
} from '@/lib/investments';
import {
  dayParts,
  monthCycle,
  monthIndex,
  monthNames,
  shortMonthName,
  type DayRange,
} from '@/lib/periods';
import { trendHref, type TrendParams } from '@/lib/report-links';
import { formatBalance } from '@/lib/transaction-format';
import { theme } from '@/theme';
import {
  changeColor,
  LineChart,
  useCardChartWidth,
  WaterfallBars,
  type ChartLine,
  type WaterfallBar,
} from './charts.tsx';
import {
  breakdownOrder,
  combinedCurrency,
  compositionBar,
  monthParts,
  netWorth,
  runwayMonths,
  totalInCurrency,
  worthGroups,
  worthWaterfall,
  type BalanceRow,
  type Composition,
  type NetWorth,
  type NetWorthSeries,
  type MonthParts,
  type NetWorthSpan,
  type WaterfallStep,
  type WorthGroup,
} from './net-worth.ts';
import { Headline, Line, PageSkeleton, thousands } from './page-parts.tsx';
import { periodAnchor, PeriodBoundary, PeriodScreen, PeriodStepper } from './period-page.tsx';
import {
  firstTransactionQuery,
  investmentQuery,
  managedAccountsQuery,
  netWorthQuery,
  reportSettingsQuery,
  savingsQuery,
  trendQuery,
  worthQuery,
} from './queries.ts';
import { monthTitle, signed } from './report-text.ts';
import { useToday } from './today.ts';
import {
  c,
  Card,
  Chip,
  Heading,
  Note,
  ReadsRefreshAlert,
  ReportPage,
  scopeLabel,
} from './view.tsx';

const spans: { label: string; value: NetWorthSpan }[] = [
  { label: '6M', value: 6 },
  { label: '1Y', value: 12 },
  { label: 'All', value: 'all' },
];

function LendingCard({ series }: { series: NetWorthSeries }) {
  return (
    <Card>
      <Line
        label="People owe you"
        value={signed(series.lending.oweYouMinor, series.currencyCode)}
        color={c.accent}
      />
      <Line
        label="You owe people"
        value={signed(-series.lending.youOweMinor, series.currencyCode)}
        color={c.warning}
      />
      <View style={{ borderTopWidth: 1, borderColor: c.line, paddingTop: theme.spacing.md }}>
        <Line
          label="With lending"
          value={formatBalance(series.withLending.at(-1)!, series.currencyCode)}
          strong
          color={c.accent}
        />
      </View>
    </Card>
  );
}

const groupDisplay: Record<AccountKindName, { label: string; color: string }> = {
  LIQUID: { label: 'Liquid', color: c.liquid },
  CREDIT_CARD: { label: 'Credit cards', color: c.warning },
  INVESTMENT: { label: 'Investments', color: c.accent },
};
const minCardPartWidth = 5;
const hairline = { borderTopWidth: StyleSheet.hairlineWidth, borderColor: c.line };

function formatGroupTotal(minor: number, currency: string) {
  const rounded = Math.round(minor);
  const amount = formatBalance(rounded, currency);
  return rounded === minor ? amount : `≈ ${amount}`;
}

/** A word joiner after the minus sign stops a line break inside the amount. */
const keepSignWithAmount = (amount: string) => amount.replace('−', '−\u2060');

function shareText(share: number) {
  const percent = Math.abs(share * 100);
  const digits = percent < 1 ? percent.toFixed(1) : String(Math.round(percent));
  return `${share < 0 ? '−' : ''}${digits}% of net worth`;
}

function CompositionBar({ parts }: { parts: Composition }) {
  return (
    <View style={{ gap: theme.spacing.sm, padding: theme.spacing.lg }}>
      <View style={{ flexDirection: 'row', justifyContent: 'space-between' }}>
        <Note>Composition</Note>
        <Note>Tap a group for Accounts</Note>
      </View>
      <View
        accessibilityElementsHidden
        importantForAccessibility="no-hide-descendants"
        style={{
          height: 8,
          flexDirection: 'row',
          borderRadius: 4,
          overflow: 'hidden',
          backgroundColor: c.raised,
        }}
      >
        {breakdownOrder.map(
          (kind) =>
            parts[kind] > 0 && (
              <View
                key={kind}
                style={{
                  flex: parts[kind],
                  minWidth: kind === 'CREDIT_CARD' ? minCardPartWidth : 0,
                  backgroundColor: groupDisplay[kind].color,
                }}
              />
            ),
        )}
      </View>
    </View>
  );
}

function returnText(investment: InvestmentBalance, rate: DisplayRate | null) {
  const totals = investmentReturnTotals(investment, rate);
  if (totals.every((row) => row.amountMinor === 0))
    return { text: 'No return yet', color: c.muted };
  let color: string = c.text;
  if (totals.every((row) => row.amountMinor >= 0)) color = c.accent;
  else if (totals.every((row) => row.amountMinor <= 0)) color = c.warning;
  const amounts = totals.map((row) => signed(row.amountMinor, row.currencyCode)).join(' · ');
  return { text: `${amounts} return`, color };
}

/** The Currency of the one combined total, if there is one, and the Display Rate. */
type Display = { combinedIn: string | null; rate: DisplayRate | null };

/**
 * The amounts that a row of an Account shows. When the screen shows one combined total, a
 * balance in another Currency is `converted` to that total's Currency.
 */
function accountFigures(account: BalanceRow, { combinedIn, rate }: Display) {
  const currency = account.currencyCode;
  return {
    native: formatBalance(account.balanceMinor, currency),
    converted:
      combinedIn !== null && account.mainMinor !== null && currency !== combinedIn
        ? formatBalance(account.mainMinor, combinedIn)
        : null,
    invested: account.investment
      ? `Invested ${formatBalance(account.investment.investedMinor, currency)}`
      : null,
    returns: account.investment ? returnText(account.investment, rate) : null,
  };
}

function ArchivedChip() {
  return (
    <View style={{ borderWidth: 1, borderColor: c.line, borderRadius: 8, paddingHorizontal: 6 }}>
      <Text style={{ color: c.muted, fontSize: 11 }}>Archived</Text>
    </View>
  );
}

const rowStyle = { flexDirection: 'row', alignItems: 'center', gap: theme.spacing.sm } as const;

function AccountRow({
  account,
  figures: { native, converted, invested, returns },
  muted,
  badge,
}: {
  account: BalanceRow;
  figures: ReturnType<typeof accountFigures>;
  muted: boolean;
  badge?: ReactNode;
}) {
  let valueColor: string = c.text;
  if (account.balanceMinor < 0) valueColor = c.warning;
  else if (muted) valueColor = c.muted;
  const caption = { fontSize: theme.type.caption, fontVariant: ['tabular-nums'] } as const;
  return (
    <>
      <View style={{ flex: 1, gap: 2 }}>
        <View style={rowStyle}>
          <Text style={{ color: muted ? c.muted : c.text, flexShrink: 1 }}>{account.name}</Text>
          {badge}
        </View>
        {invested && <Note>{invested}</Note>}
      </View>
      <View style={{ alignItems: 'flex-end', gap: 2 }}>
        <Text style={{ color: valueColor, fontVariant: ['tabular-nums'] }}>
          {converted ?? native}
        </Text>
        {converted && <Text style={{ color: c.muted, ...caption }}>{native}</Text>}
        {returns && <Text style={{ color: returns.color, ...caption }}>{returns.text}</Text>}
      </View>
    </>
  );
}

/** A row that opens the balance history of its Account. */
function AccountLink({ account, display }: { account: BalanceRow; display: Display }) {
  const figures = accountFigures(account, display);
  const { native, converted, invested, returns } = figures;
  return (
    <Pressable
      accessibilityRole="link"
      accessibilityLabel={[
        account.name,
        converted ?? native,
        converted && native,
        invested?.toLowerCase(),
        returns?.text,
        account.archived && 'archived',
      ]
        .filter(Boolean)
        .join(', ')}
      accessibilityHint="Shows its balance history"
      onPress={() => router.push(trendHref('net-worth', account.id, account.currencyCode))}
      style={({ pressed }) => ({
        ...rowStyle,
        paddingVertical: theme.spacing.md,
        paddingHorizontal: theme.spacing.lg,
        opacity: pressed ? 0.65 : 1,
      })}
    >
      <AccountRow
        account={account}
        figures={figures}
        muted={account.archived || account.balanceMinor === 0}
        badge={account.archived && <ArchivedChip />}
      />
      <Text style={{ color: c.muted }}>›</Text>
    </Pressable>
  );
}

function GroupSection({
  group,
  display,
  note,
}: {
  group: WorthGroup;
  display: Display;
  /** A line under the details, such as the runway of the Liquid Accounts. */
  note: string | null;
}) {
  const [open, setOpen] = useState(false);
  const { label, color } = groupDisplay[group.kind];
  const totals = group.totals.map((row) => formatGroupTotal(row.amountMinor, row.currencyCode));
  const count = `${group.accounts.length} ${group.accounts.length === 1 ? 'Account' : 'Accounts'}`;
  const details = [count, group.share !== null && shareText(group.share)].filter(Boolean);
  return (
    <View>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={[label, ...totals, ...details, note].filter(Boolean).join(', ')}
        accessibilityState={{ expanded: open }}
        onPress={() => setOpen((value) => !value)}
        style={({ pressed }) => ({
          flexDirection: 'row',
          alignItems: 'center',
          gap: theme.spacing.md,
          padding: theme.spacing.lg,
          opacity: pressed ? 0.65 : 1,
        })}
      >
        <View style={{ width: 4, alignSelf: 'stretch', borderRadius: 2, backgroundColor: color }} />
        <View style={{ flex: 1, gap: 2 }}>
          <Text style={{ color: c.text, fontWeight: '600' }}>{label}</Text>
          <Note>{details.join(' · ')}</Note>
          {note && <Note>{note}</Note>}
        </View>
        <Text
          style={{
            maxWidth: '60%',
            textAlign: 'right',
            color,
            fontWeight: '600',
            fontVariant: ['tabular-nums'],
          }}
        >
          {totals.map(keepSignWithAmount).join(' · ')}
        </Text>
        <Text style={{ color: c.muted, transform: [{ rotate: open ? '90deg' : '0deg' }] }}>›</Text>
      </Pressable>
      {open && (
        <View style={{ backgroundColor: c.root }}>
          {group.accounts.map((account) => (
            <View key={account.id} style={hairline}>
              <AccountLink account={account} display={display} />
            </View>
          ))}
        </View>
      )}
    </View>
  );
}

/** The month of the stepper on a chart: the chart marks it. */
type ChartMonth = { anchor: number; name: string; today: number };

/** The chart of the total, with the span chips, and the mark of the month when there is one. */
function WorthChart({
  series,
  chart,
  span,
  onSpan,
  month,
  under = [],
  legend,
}: {
  series: NetWorthSeries;
  chart: NetWorth;
  span: NetWorthSpan;
  onSpan: (span: NetWorthSpan) => void;
  month?: ChartMonth;
  /** The lines that the chart draws under the line of the total. */
  under?: ChartLine[];
  legend?: ReactNode;
}) {
  const chartWidth = useCardChartWidth();
  const first = chart.points[0].day;
  const firstName = `${monthNames[dayParts(first).month].slice(0, 3)} ${dayParts(first).year}`;
  const markIndex = month && monthIndex(month.anchor) - monthIndex(first);
  const before = markIndex !== undefined && markIndex < 0;
  const total = formatBalance(series.totalMinor, series.currencyCode);
  return (
    <Card>
      <View style={{ flexDirection: 'row', gap: theme.spacing.sm }}>
        {spans.map((item) => (
          <Chip
            key={item.label}
            label={item.label}
            selected={span === item.value}
            onPress={() => onSpan(item.value)}
          />
        ))}
      </View>
      <View style={{ opacity: before ? 0.35 : 1 }}>
        <LineChart
          width={chartWidth}
          height={170}
          slots={chart.points.length}
          axis={thousands}
          labels={[firstName, 'Today']}
          mark={before ? 'before' : markIndex}
          lines={[...under, { values: series.accounts, color: c.accent }]}
          accessibilityLabel={`Total at each month end, ${total} today${month && !before ? `, ${month.name} marked` : ''}`}
        />
      </View>
      {month && before && <BeforeChartNote month={month} />}
      {legend}
      <Note>
        {`${signed(series.totalMinor - series.accounts[0], series.currencyCode)} since ${firstName}. One point for each month end, at the Display Rate of today.`}
      </Note>
    </Card>
  );
}

/** The note when the month of the stepper is before the first point of the chart. */
function BeforeChartNote({ month }: { month: ChartMonth }) {
  const spansWithMonth = spans
    .filter(
      ({ value }) => value === 'all' || monthIndex(month.today) - value <= monthIndex(month.anchor),
    )
    .map(({ label }) => label);
  return (
    <Text style={{ color: c.warning, fontSize: theme.type.caption }}>
      {`${month.name} is before this chart. Pick ${spansWithMonth.join(' or ')} to see it.`}
    </Text>
  );
}

/** The chart of the Net worth page, with the lines of the net Liquid money and of lending. */
function NetWorthChart(props: Omit<ComponentProps<typeof WorthChart>, 'under' | 'legend'>) {
  const { series } = props;
  const showLending =
    !!series.lending.oweYouMinor ||
    !!series.lending.youOweMinor ||
    series.withLending.some((amount, index) => amount !== series.accounts[index]);
  const caption = (color: string) => ({ color, fontSize: theme.type.caption });
  return (
    <WorthChart
      {...props}
      under={[
        ...(showLending
          ? [{ values: series.withLending, color: c.muted, dashed: true, thin: true }]
          : []),
        { values: series.liquidNet, color: c.liquid, dashed: true, thin: true },
      ]}
      legend={
        <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: theme.spacing.md }}>
          <Text style={caption(c.accent)}>━ Net worth</Text>
          <Text style={caption(c.liquid)}>┄ Liquid (net of cards)</Text>
          {showLending && <Text style={caption(c.muted)}>┄ With lending</Text>}
        </View>
      }
    />
  );
}

const barRoles: Partial<Record<WaterfallStep['kind'], WaterfallBar['role']>> = {
  start: 'from',
  end: 'to',
};

const stepLabels: Record<WaterfallStep['kind'], string> = {
  start: 'Start',
  saved: 'You saved',
  market: 'Market',
  other: 'Other',
  end: 'End',
};

/** How the total moved in the month, as a waterfall and as lines. */
function WhyItMoved({
  steps,
  currency,
  monthName,
}: {
  steps: WaterfallStep[];
  currency: string;
  monthName: string;
}) {
  const chartWidth = useCardChartWidth();
  const moves = steps.slice(1, -1);
  const change = steps.at(-1)!.toMinor - steps[0].toMinor;
  return (
    <Card>
      <Heading>Why it moved</Heading>
      <WaterfallBars
        bars={steps.map((step) => ({
          label: stepLabels[step.kind],
          fromMinor: step.fromMinor,
          toMinor: step.toMinor,
          role: barRoles[step.kind] ?? 'change',
        }))}
        width={chartWidth}
        accessibilityLabel={`From ${formatBalance(steps[0].toMinor, currency)} to ${formatBalance(steps.at(-1)!.toMinor, currency)}`}
      />
      {moves.map((step) => {
        const minor = step.toMinor - step.fromMinor;
        return (
          <Line
            key={step.kind}
            label={stepLabels[step.kind]}
            value={signed(minor, currency)}
            color={changeColor(minor)}
          />
        );
      })}
      <View style={{ borderTopWidth: 1, borderColor: c.line, paddingTop: theme.spacing.md }}>
        <Line label={`Change in ${monthName}`} value={signed(change, currency)} strong />
      </View>
      {moves.some((step) => step.kind === 'other') && (
        <Note>Other is lending, and Transactions that reports leave out.</Note>
      )}
    </Card>
  );
}

/** The current balance of the one Account on the Balance screen. */
function AccountSummary({ result, display }: { result: NetWorth; display: Display }) {
  return (
    <Card>
      {result.accounts.map((account) => (
        <View key={account.id} style={rowStyle}>
          <AccountRow account={account} figures={accountFigures(account, display)} muted={false} />
        </View>
      ))}
    </Card>
  );
}

function WorthBreakdown({
  result,
  display,
  liquidNote,
}: {
  result: NetWorth;
  display: Display;
  /** A line under the group of Liquid Accounts, such as the runway. */
  liquidNote: string | null;
}) {
  const groups = worthGroups(result);
  if (!groups.length) return null;
  const showBar = display.combinedIn !== null;
  return (
    <View
      style={{
        backgroundColor: c.surface,
        borderWidth: 1,
        borderColor: c.line,
        borderRadius: 14,
        borderCurve: 'continuous',
        overflow: 'hidden',
      }}
    >
      {showBar && <CompositionBar parts={compositionBar(result.series[0].composition)} />}
      {groups.map((group, index) => (
        <View key={group.kind} style={showBar || index > 0 ? hairline : undefined}>
          <GroupSection
            group={group}
            display={display}
            note={group.kind === 'LIQUID' ? liquidNote : null}
          />
        </View>
      ))}
    </View>
  );
}

/** The series of the chart in a Currency. */
function chartSeries(chart: NetWorth, currencyCode: string) {
  return chart.series.find((item) => item.currencyCode === currencyCode) ?? chart.series[0];
}

/** A converted total can be up to one half of a minor unit off after rounding. */
const convertedTotalRoundingMinor = 0.5;
/** The converted totals of the waterfall: the start, You saved, Market and the end. */
const convertedWaterfallTotals = 4;

/** The total of one Currency at the end of the month, why it moved, and its chart. */
function NetWorthSeriesSection({
  series,
  label,
  parts,
  rate,
  chart,
  span,
  onSpan,
  month,
}: {
  series: NetWorthSeries;
  label: string;
  parts: MonthParts;
  /** The Display Rate when the page has one total. */
  rate: DisplayRate | null;
  chart: NetWorth;
  span: NetWorthSpan;
  onSpan: (span: NetWorthSpan) => void;
  month: ChartMonth;
}) {
  const currency = series.currencyCode;
  const total = (rows: CurrencyTotal[]) => totalInCurrency(rows, currency, rate);
  const startMinor = total(parts.start);
  const steps = worthWaterfall({
    startMinor,
    endMinor: series.totalMinor,
    savedMinor: total(parts.saved),
    marketMinor: total(parts.market),
    roundingMinor: rate ? convertedWaterfallTotals * convertedTotalRoundingMinor : 0,
  });
  return (
    <View style={{ gap: theme.spacing.lg }}>
      <Headline
        label={label}
        head={formatBalance(series.totalMinor, currency)}
        color={c.accent}
        note={`${signed(series.totalMinor - startMinor, currency)} in ${month.name}`}
      />
      <WhyItMoved steps={steps} currency={currency} monthName={month.name} />
      <NetWorthChart
        series={chartSeries(chart, currency)}
        chart={chart}
        span={span}
        onSpan={onSpan}
        month={month}
      />
    </View>
  );
}

/** A month of the Net worth page: why the total moved, the chart, the groups and lending. */
function NetWorthMonth({
  period,
  today,
  monthStart,
  span,
  onSpan,
}: {
  period: DayRange;
  today: number;
  monthStart: number;
  span: NetWorthSpan;
  onSpan: (span: NetWorthSpan) => void;
}) {
  const [rateSheet, setRateSheet] = useState(false);
  const { current, anchor } = periodAnchor(period, today);
  const chartRead = netWorthQuery(null, today);
  const monthEndRead = current ? chartRead : netWorthQuery(null, anchor);
  usePrefetchQuery(chartRead);
  const [monthEnd, dayBefore, savings, investments, spending] = useSuspenseQueries({
    queries: [
      monthEndRead,
      worthQuery([period.start - 1]),
      savingsQuery([period], undefined),
      investmentQuery(anchor, monthStart),
      trendQuery(null, 'month', monthStart, anchor),
    ],
  });
  const chart = useSuspenseQuery(chartRead);
  const { rate, mainCurrency } = monthEnd.data;
  const result = netWorth(monthEnd.data, 1);
  // Lending entries also split the totals, so read the Currencies from the series.
  const currencies = result.series.map((series) => series.currencyCode);
  const display = { combinedIn: combinedCurrency(result), rate };
  const rateForOneTotal = display.combinedIn === null ? null : rate;
  const parts = monthParts({
    dayBefore: dayBefore.data,
    savings: savings.data,
    investments: investments.data,
    spending: spending.data,
    anchor,
  });
  const headlineLabel = (currencyCode: string) =>
    display.combinedIn && result.accounts.some((account) => account.currencyCode !== currencyCode)
      ? `All Accounts, in ${currencyCode} at your Display Rate`
      : `All Accounts in ${currencyCode}`;
  return (
    <>
      <ReadsRefreshAlert
        title="Net worth"
        reads={[chart, monthEnd, dayBefore, savings, investments, spending]}
      />
      {result.series.map((series) => (
        <NetWorthSeriesSection
          key={series.currencyCode}
          series={series}
          label={headlineLabel(series.currencyCode)}
          parts={parts}
          rate={rateForOneTotal}
          chart={netWorth(chart.data, span)}
          span={span}
          onSpan={onSpan}
          month={{ anchor, name: shortMonthName(period), today }}
        />
      ))}
      {display.combinedIn === null && (
        <DisplayRateLink
          currencies={currencies}
          mainCurrency={mainCurrency}
          rate={rate}
          onPress={() => setRateSheet(true)}
        />
      )}
      {new Set(currencies).size > 2 && <Note>Net worth combines two Currencies only.</Note>}
      {rateSheet && (
        <DisplayRateSheet
          currencies={currencies}
          mainCurrency={mainCurrency}
          rate={rate}
          onClose={() => setRateSheet(false)}
        />
      )}
      <WorthBreakdown
        result={result}
        display={display}
        liquidNote={runwayText(result, parts.usual, rateForOneTotal)}
      />
      {result.series.map((series) => (
        <LendingCard key={series.currencyCode} series={series} />
      ))}
    </>
  );
}

/** The runway line under the Liquid Accounts, when the page has one total and a usual month. */
function runwayText(result: NetWorth, usual: CurrencyTotal[], rate: DisplayRate | null) {
  if (result.series.length !== 1) return null;
  const [series] = result.series;
  const usualMinor = totalInCurrency(usual, series.currencyCode, rate);
  const months = runwayMonths(series.liquidNet.at(-1)!, usualMinor);
  if (months === null) return null;
  return `Lasts ${months} ${months === 1 ? 'month' : 'months'} of usual spending`;
}

/** The Net worth page: the month stepper, and the month under one boundary. */
function NetWorthStepperPage({
  title,
  first,
  monthStart,
  start,
  reset,
  today,
}: {
  title: string;
  first: number | null;
  monthStart: number;
  /** A day of the month to open first. */
  start: number | undefined;
  reset: () => void;
  today: number;
}) {
  const [period, setPeriod] = useState(() =>
    monthCycle(Math.min(start ?? today, today), monthStart),
  );
  const [span, setSpan] = useState<NetWorthSpan>(12);
  const deferred = useDeferredValue(period);
  const muted = deferred.start !== period.start;
  const { name, dates } = monthTitle(period, today, monthStart);
  return (
    <ReportPage title={title}>
      <PeriodStepper
        unit="month"
        period={period}
        first={first}
        today={today}
        name={name}
        dates={dates}
        muted={muted}
        onStep={(day) => {
          reset();
          setPeriod(monthCycle(day, monthStart));
        }}
      />
      <PeriodBoundary title={title} reset={reset} resetKey={String(deferred.start)} muted={muted}>
        <NetWorthMonth
          key={deferred.start}
          period={deferred}
          today={today}
          monthStart={monthStart}
          span={span}
          onSpan={setSpan}
        />
      </PeriodBoundary>
    </ReportPage>
  );
}

/** The balance of one Account today, its history on the chart, and its row. */
function Balance({ account, today }: { account: ManagedAccount; today: number }) {
  const [span, setSpan] = useState<NetWorthSpan>(12);
  const read = useSuspenseQuery(netWorthQuery(account.id, today));
  const result = netWorth(read.data, span);
  const display = { combinedIn: combinedCurrency(result), rate: read.data.rate };
  return (
    <>
      <ReadsRefreshAlert title="Balance" reads={[read]} />
      {result.series.map((series) => (
        <View key={series.currencyCode} style={{ gap: theme.spacing.lg }}>
          <Headline
            label={scopeLabel(account)}
            head={formatBalance(series.totalMinor, series.currencyCode)}
            color={c.accent}
          />
          <WorthChart series={series} chart={result} span={span} onSpan={setSpan} />
        </View>
      ))}
      <AccountSummary result={result} display={display} />
      <Note>Lending does not show for one Account. A lending entry has no link to an Account.</Note>
    </>
  );
}

function NetWorthBody({
  title,
  accountId,
  start,
  reset,
  today,
}: {
  title: string;
  accountId: number | undefined;
  start: number | undefined;
  reset: () => void;
  today: number;
}) {
  const [accountsRead, settingsRead, firstRead] = useSuspenseQueries({
    queries: [managedAccountsQuery(), reportSettingsQuery(), firstTransactionQuery()],
  });
  const account = accountsRead.data.find((item) => item.id === accountId);
  if (account)
    return (
      <ReportPage title={title}>
        <Balance account={account} today={today} />
      </ReportPage>
    );
  return (
    <NetWorthStepperPage
      title={title}
      first={firstRead.data}
      monthStart={settingsRead.data.monthStart}
      start={start}
      reset={reset}
      today={today}
    />
  );
}

/**
 * The Net worth page for a month, or the Balance page of one Account. The Net worth page opens
 * on the month of its link.
 */
export function NetWorthScreen() {
  const today = useToday();
  const params = useLocalSearchParams<TrendParams>();
  const title = params.accountId ? 'Balance' : 'Net worth';
  return (
    <PeriodScreen
      title={title}
      linkKey={`${params.accountId}/${params.start}`}
      pending={
        params.accountId ? (
          <ReportPage title={title}>
            <PageSkeleton />
          </ReportPage>
        ) : undefined
      }
    >
      {(reset) => (
        <NetWorthBody
          title={title}
          accountId={parseRouteId(params.accountId)}
          start={parseRouteId(params.start)}
          reset={reset}
          today={today}
        />
      )}
    </PeriodScreen>
  );
}
