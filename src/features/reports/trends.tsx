import type { ReactNode } from 'react';
import { usePrefetchQuery, useSuspenseQuery } from '@tanstack/react-query';
import { useScreenFocused } from '@/lib/screen-focus';
import { router } from 'expo-router';
import { Pressable, Text, View } from 'react-native';
import { QueryBoundary } from '@/components/query-error-boundary';
import { Skeleton } from '@/components/loading';
import { formatBalance } from '@/lib/transaction-format';
import { theme } from '@/theme';
import { ChangeBars, LineChart, ProgressMarks } from './charts.tsx';
import { trendHref } from '@/lib/report-links';
import { netWorth } from './net-worth.ts';
import { netWorthQuery, trendQuery } from './queries.ts';
import { rangeTitle } from './range.ts';
import { shortMonthName, type DayRange } from '@/lib/periods';
import { minimumPeriods, needsText, paceResult, periodSoFar } from '@/lib/usual-spending';
import { c, categoryName, LoadError, Note } from './view.tsx';

const art = { width: 96, height: 44 };

export function signed(minor: number, currency: string) {
  let sign = '';
  if (minor > 0) sign = '+';
  else if (minor < 0) sign = '−';
  return `${sign}${formatBalance(Math.abs(minor), currency)}`;
}
/** The name of a month period, for example "March 2026". */
export function monthPeriodName(period: DayRange, today: number, monthStart: number) {
  return rangeTitle(period, today, { monthStart, fiscalStart: 0 }).name;
}

export function aboveText(nowMinor: number, usualMinor: number, currency: string) {
  const difference = nowMinor - usualMinor;
  return difference === 0
    ? 'Same as usual'
    : `${formatBalance(Math.abs(difference), currency)} ${difference > 0 ? 'above' : 'below'} usual`;
}

function TrendCard({
  title,
  head,
  headColor = c.text,
  note,
  picture,
  quiet = false,
  onPress,
}: {
  title: string;
  head: string;
  headColor?: string;
  note: string;
  picture: ReactNode;
  quiet?: boolean;
  onPress: () => void;
}) {
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={`${title}, ${head}, ${note}`}
      onPress={onPress}
      style={({ pressed }) => ({
        flexDirection: 'row',
        alignItems: 'center',
        gap: theme.spacing.md,
        minHeight: 64,
        backgroundColor: c.surface,
        padding: theme.spacing.lg,
        borderRadius: theme.radius.group,
        borderCurve: 'continuous',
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
      </View>
      {picture}
    </Pressable>
  );
}

function CardSkeleton({ title }: { title: string }) {
  return (
    <View
      accessibilityRole="progressbar"
      accessibilityLabel={`Loading ${title}`}
      style={{
        gap: theme.spacing.xs,
        minHeight: 64,
        backgroundColor: c.surface,
        padding: theme.spacing.lg,
        borderRadius: theme.radius.group,
      }}
    >
      <Text style={{ color: c.text, fontWeight: '700' }}>{title}</Text>
      <Skeleton width="50%" height={20} />
      <Skeleton width="60%" height={12} />
    </View>
  );
}

type Scope = {
  accountId: number | undefined;
  currency: string;
  monthStart: number;
  today: number;
};

type ReadScope = Omit<Scope, 'currency'>;

/** The spending history that Pace and Movers read. */
const spendingRead = ({ accountId, monthStart, today }: ReadScope) =>
  trendQuery(accountId ?? null, 'month', monthStart, today);

const netWorthRead = ({ accountId, today }: Omit<ReadScope, 'monthStart'>) =>
  netWorthQuery(accountId ?? null, today);

/**
 * Starts the reads of the Trend cards before the cards render. Reports renders the cards only
 * after the report read settles, because of https://github.com/react/react/issues/37556.
 * Remove this hook together with that check.
 */
export function usePrefetchTrendCards(scope: ReadScope) {
  usePrefetchQuery(spendingRead(scope));
  usePrefetchQuery(netWorthRead(scope));
}

function PaceCard({ accountId, currency, monthStart, today }: Scope) {
  const focused = useScreenFocused();
  const { data } = useSuspenseQuery({
    ...spendingRead({ accountId, monthStart, today }),
    subscribed: focused,
  });
  const pace = paceResult(data.rows, data.periods, today, currency);
  const open = () => router.push(trendHref('pace', accountId, currency));
  if (pace.status === 'notEnough')
    return (
      <TrendCard
        title="Pace"
        head={`${formatBalance(pace.spentMinor, currency)} so far`}
        note={needsText('month', pace.needed)}
        picture={<ProgressMarks done={minimumPeriods - pace.needed} total={minimumPeriods} />}
        quiet
        onPress={open}
      />
    );
  const above = pace.spentMinor > pace.usualMinor;
  return (
    <TrendCard
      title="Pace"
      head={aboveText(pace.spentMinor, pace.usualMinor, currency)}
      headColor={above ? c.warning : c.accent}
      note={`${formatBalance(pace.spentMinor, currency)} by day ${pace.dayOfPeriod}`}
      picture={
        <LineChart
          {...art}
          slots={pace.length}
          zeroBased
          band={{ low: pace.low, high: pace.high }}
          lines={[{ values: pace.spent, color: above ? c.warning : c.accent }]}
          accessibilityLabel="Spending so far against the usual range"
        />
      }
      onPress={open}
    />
  );
}

function MoversCard({ accountId, currency, monthStart, today }: Scope) {
  const focused = useScreenFocused();
  const { data } = useSuspenseQuery({
    ...spendingRead({ accountId, monthStart, today }),
    subscribed: focused,
  });
  const movers = periodSoFar(data.rows, data.periods, today, currency);
  const open = () => router.push(trendHref('movers', accountId, currency));
  if (movers.status === 'notEnough')
    return (
      <TrendCard
        title="Movers"
        head="Not enough history"
        note={needsText('month', movers.needed)}
        picture={<ProgressMarks done={minimumPeriods - movers.needed} total={minimumPeriods} />}
        quiet
        onPress={open}
      />
    );
  const changed = movers.rows
    .map((row) => ({ name: row.name, change: row.nowMinor - row.usualMinor }))
    .filter((row) => row.change !== 0)
    .sort((a, b) => Math.abs(b.change) - Math.abs(a.change));
  const label = ({ name, change }: (typeof changed)[number]) =>
    `${categoryName(name)} ${signed(change, currency)}`;
  return (
    <TrendCard
      title="Movers"
      head={changed.length ? label(changed[0]) : 'No change against usual'}
      headColor={changed[0]?.change < 0 ? c.accent : c.warning}
      note={
        changed.slice(1, 3).map(label).join(' · ') || `${shortMonthName(data.periods[0])} so far`
      }
      picture={<ChangeBars {...art} changes={changed.slice(0, 3).map((row) => row.change)} />}
      onPress={open}
    />
  );
}

/** One total, or one total and one line for each Currency when no Display Rate combines them. */
function NetWorthCard({ accountId, currency, today }: Omit<Scope, 'monthStart'>) {
  const focused = useScreenFocused();
  const { data } = useSuspenseQuery({
    ...netWorthRead({ accountId, today }),
    subscribed: focused,
  });
  const { series } = netWorth(data, 12);
  const [first] = series;
  const manyCurrencies = series.length > 1;
  return (
    <TrendCard
      title={accountId === undefined ? 'Net worth' : 'Balance'}
      head={series.map((item) => formatBalance(item.totalMinor, item.currencyCode)).join(' · ')}
      headColor={c.accent}
      note={
        manyCurrencies
          ? 'One total for each Currency'
          : `${signed(first.totalMinor - first.accounts[0], first.currencyCode)} in 12 months`
      }
      picture={
        <View style={{ gap: 4 }}>
          {series.map((item) => (
            <LineChart
              key={item.currencyCode}
              width={art.width}
              height={manyCurrencies ? (art.height - 4) / 2 : art.height}
              slots={item.accounts.length}
              lines={[{ values: item.accounts, color: c.accent }]}
              accessibilityLabel={`Total at each month end in ${item.currencyCode}`}
            />
          ))}
        </View>
      }
      onPress={() => router.push(trendHref('net-worth', accountId, currency))}
    />
  );
}

const trendTitles = ['Pace', 'Movers', 'Net worth'] as const;

function TrendsHeader() {
  return (
    <View style={{ gap: theme.spacing.xs }}>
      <Text
        style={{
          color: c.muted,
          fontSize: theme.type.caption,
          letterSpacing: 0.7,
          textTransform: 'uppercase',
        }}
      >
        Trends
      </Text>
      <Note>The range does not change these.</Note>
    </View>
  );
}

export function TrendCardsSkeleton() {
  return (
    <View style={{ gap: theme.spacing.md }}>
      <TrendsHeader />
      {trendTitles.map((title) => (
        <CardSkeleton key={title} title={title} />
      ))}
    </View>
  );
}

/**
 * Pace, Movers and Net worth. They follow the Account, but not the range. While the cards
 * of a new Account or Currency load, the old cards stay `muted`.
 */
export function TrendCards({ muted, ...scope }: Scope & { muted: boolean }) {
  const cards: Record<(typeof trendTitles)[number], ReactNode> = {
    Pace: <PaceCard {...scope} />,
    Movers: <MoversCard {...scope} />,
    'Net worth': <NetWorthCard {...scope} />,
  };
  return (
    <View style={{ gap: theme.spacing.md }}>
      <TrendsHeader />
      <View
        accessibilityElementsHidden={muted}
        importantForAccessibility={muted ? 'no-hide-descendants' : 'auto'}
        style={{ gap: theme.spacing.md, opacity: muted ? 0.4 : 1 }}
      >
        {trendTitles.map((title) => (
          <QueryBoundary
            key={title}
            resetKey={`${scope.accountId ?? 'all'}-${scope.currency}`}
            pending={<CardSkeleton title={title} />}
            error={(retry) => <LoadError message={`Could not load ${title}.`} retry={retry} />}
          >
            {cards[title]}
          </QueryBoundary>
        ))}
      </View>
    </View>
  );
}
