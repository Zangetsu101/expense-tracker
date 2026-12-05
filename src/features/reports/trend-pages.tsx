import { use, useDeferredValue, useState, type ReactNode } from 'react';
import { useSuspenseQueries, useSuspenseQuery } from '@tanstack/react-query';
import { router, useLocalSearchParams } from 'expo-router';
import { Pressable, StyleSheet, Text, useWindowDimensions, View } from 'react-native';
import { DisplayRateLink } from '@/components/display-rate-link';
import { DisplayRateSheet } from '@/components/display-rate-sheet';
import { QueryBoundary } from '@/components/query-error-boundary';
import { Skeleton } from '@/components/loading';
import { parseRouteId } from '@/lib/account-selection';
import { defaultCurrencyCode } from '@/lib/currency';
import { epochDay } from '@/lib/database';
import { QueryTimeContext } from '@/lib/query-time';
import type { DisplayRate } from '@/lib/display-rate';
import { investmentReturnTotals, type InvestmentBalance } from '@/lib/investments';
import { formatBalance } from '@/lib/transaction-format';
import { theme } from '@/theme';
import { LineChart } from './charts.tsx';
import { parseKind, transactionsHref, trendHref, type TrendParams } from '@/lib/report-links';
import {
  breakdownOrder,
  compositionBar,
  netWorth,
  worthBreakdown,
  type BalanceRow,
  type Composition,
  type NetWorth,
  type NetWorthSeries,
  type NetWorthSpan,
  type WorthGroup,
  type WorthKind,
} from './net-worth.ts';
import { managedAccountsQuery, netWorthQuery, reportSettingsQuery, trendQuery } from './queries.ts';
import { dayParts, monthNames, shortDay, shortMonthName } from '@/lib/periods';
import type { SpendHistory } from '@/lib/reports';
import { aboveText, monthPeriodName, signed } from './trends.tsx';
import { aboveUsualFirst, isAboveUsual } from '@/lib/report-presentation';
import {
  moverRows,
  needsText,
  paceResult,
  periodSoFar,
  usualPeriods,
  type AgainstUsual,
  type MoverRow,
  type PeriodKind,
} from '@/lib/usual-spending';
import {
  AboveUsualArrow,
  BarTrack,
  c,
  Card,
  categoryName,
  CategoryTree,
  Chip,
  Heading,
  LoadError,
  Meter,
  Note,
  ReportPage,
  scopeLabel,
  SegmentedSwitch,
} from './view.tsx';

const thousands = (minor: number) => `${Math.round(minor / 100000)}k`;

function useToday() {
  return epochDay(useDeferredValue(use(QueryTimeContext)));
}

/** The Account, the Currency and the kind of period from the route. */
type TrendScope = {
  accountId: number | undefined;
  currency: string;
  kind: PeriodKind;
  monthStart: number;
  /** The Account or "All accounts", and the Currency. */
  label: string;
};

function useTrendScope(): TrendScope {
  const params = useLocalSearchParams<TrendParams>();
  const accountId = parseRouteId(params.accountId);
  const [{ data: accounts }, { data: settings }] = useSuspenseQueries({
    queries: [managedAccountsQuery(), reportSettingsQuery()],
  });
  const account = accounts.find((item) => item.id === accountId);
  const currency = account?.currencyCode ?? params.currency ?? defaultCurrencyCode;
  return {
    accountId: account?.id,
    currency,
    kind: parseKind(params.kind),
    monthStart: settings.monthStart,
    label: `${scopeLabel(account)}${account ? '' : ` · ${currency}`}`,
  };
}

function Headline({
  label,
  head,
  color,
  note,
}: {
  label: string;
  head: ReactNode;
  color: string;
  note?: string;
}) {
  return (
    <View style={{ gap: theme.spacing.xs }}>
      <Text style={{ color: c.muted, fontSize: theme.type.detail }}>{label}</Text>
      <Text style={{ color, fontSize: 26, fontWeight: '700', fontVariant: ['tabular-nums'] }}>
        {head}
      </Text>
      {note && <Note>{note}</Note>}
    </View>
  );
}

function NotEnough({ what, kind, needed }: { what: string; kind: PeriodKind; needed: number }) {
  return (
    <Card>
      <Heading>Not enough history</Heading>
      <Note>
        {what} compares with your usual amount. It needs 3 full {kind}s with Expenses in this
        Currency. {needsText(kind, needed)}.
      </Note>
    </Card>
  );
}

function Line({
  label,
  value,
  strong = false,
  color = c.text,
}: {
  label: string;
  value: string;
  strong?: boolean;
  color?: string;
}) {
  return (
    <View style={{ flexDirection: 'row', justifyContent: 'space-between', gap: theme.spacing.sm }}>
      <Text style={{ color: c.text, flex: 1, fontWeight: strong ? '700' : '400' }}>{label}</Text>
      <Text style={{ color, fontVariant: ['tabular-nums'], fontWeight: strong ? '700' : '400' }}>
        {value}
      </Text>
    </View>
  );
}

function PageSkeleton() {
  return (
    <View
      accessibilityRole="progressbar"
      accessibilityLabel="Loading"
      style={{ gap: theme.spacing.md }}
    >
      <Skeleton width="45%" height={14} />
      <Skeleton width="70%" height={28} />
      <Skeleton width="100%" height={160} />
    </View>
  );
}

function Page({ title, children }: { title: string; children: ReactNode }) {
  return (
    <ReportPage title={title}>
      <QueryBoundary
        pending={<PageSkeleton />}
        error={(retry) => <LoadError message={`Could not load ${title}.`} retry={retry} />}
      >
        {children}
      </QueryBoundary>
    </ReportPage>
  );
}

function PaceContent() {
  const today = useToday();
  const scope = useTrendScope();
  const { width } = useWindowDimensions();
  const { data } = useSuspenseQuery(
    trendQuery(scope.accountId ?? null, scope.kind, scope.monthStart, today),
  );
  const pace = paceResult(data.rows, data.periods, today, scope.currency);
  const period = data.periods[0];
  const label = `${scope.label} · ${scope.kind === 'week' ? 'this week' : monthPeriodName(period, today, scope.monthStart)} so far`;
  const money = (minor: number) => formatBalance(minor, scope.currency);
  if (pace.status === 'notEnough')
    return (
      <>
        <Headline label={label} head={`${money(pace.spentMinor)} so far`} color={c.text} />
        <NotEnough what="Pace" kind={scope.kind} needed={pace.needed} />
      </>
    );
  const above = pace.spentMinor > pace.usualMinor;
  const color = above ? c.warning : c.accent;
  const lastDay = shortDay(period.end - 1);
  const projection = Array.from({ length: pace.length }, (_, index) =>
    index < pace.dayOfPeriod - 1
      ? pace.spent[index]
      : pace.spentMinor +
        ((index - pace.dayOfPeriod + 1) * (pace.projectedMinor - pace.spentMinor)) /
          Math.max(1, pace.length - pace.dayOfPeriod),
  );
  return (
    <>
      <Headline
        label={label}
        head={aboveText(pace.spentMinor, pace.usualMinor, scope.currency)}
        color={color}
        note={`${money(pace.spentMinor)} by day ${pace.dayOfPeriod} · usually ${money(pace.usualMinor)}`}
      />
      <Card>
        <LineChart
          width={width - 2 * theme.spacing.xl - 2 * theme.spacing.lg}
          height={180}
          slots={pace.length}
          zeroBased
          axis={thousands}
          band={{ low: pace.low, high: pace.high }}
          labels={[shortDay(period.start), lastDay]}
          lines={[
            { values: pace.usual, color: c.muted, dashed: true, thin: true },
            { values: projection, color, dashed: true, thin: true },
            { values: pace.spent, color },
          ]}
          accessibilityLabel={`Spending by day. ${money(pace.spentMinor)} so far, usually ${money(pace.usualMinor)} by day ${pace.dayOfPeriod}.`}
        />
        <View style={{ flexDirection: 'row', gap: theme.spacing.md }}>
          <Text style={{ color, fontSize: theme.type.caption }}>━ This {scope.kind}</Text>
          <Text style={{ color: c.muted, fontSize: theme.type.caption }}>
            ┄ Usual, with its range
          </Text>
        </View>
      </Card>
      <Card>
        <Line
          label={`At this pace by ${lastDay}`}
          value={`about ${money(pace.projectedMinor)}`}
          strong
          color={color}
        />
        <Line label={`Usual for a ${scope.kind}`} value={money(pace.usualFullMinor)} />
        <View style={{ borderTopWidth: 1, borderColor: c.line, paddingTop: theme.spacing.md }}>
          {pace.leftPerDayMinor > 0 ? (
            <Line label="Left per day to end at usual" value={money(pace.leftPerDayMinor)} strong />
          ) : (
            <Note>
              {pace.length === pace.dayOfPeriod
                ? `Today is the last day of the ${scope.kind}.`
                : `You already spent more than the usual ${scope.kind}.`}
            </Note>
          )}
        </View>
      </Card>
      <Note>
        Usual is the median of the last {usualPeriods} {scope.kind}s at the same day. It uses{' '}
        {pace.periods} {pace.periods === 1 ? scope.kind : `${scope.kind}s`} now.
      </Note>
    </>
  );
}

export function PaceScreen() {
  return (
    <Page title="Pace">
      <PaceContent />
    </Page>
  );
}

type MoverLine = Omit<MoverRow, 'children'> & { amountMinor: number };
type RowProps = {
  row: Omit<MoverRow, 'children'>;
  currency: string;
  toggle?: { open: boolean };
  small: boolean;
};

/** The Category name and the amount at the top of a Movers row. */
function MoverHeader({
  row,
  toggle,
  small,
  value,
  color,
  mark,
}: Omit<RowProps, 'currency'> & { value: string; color: string; mark?: ReactNode }) {
  const fontSize = small ? theme.type.detail : undefined;
  return (
    <View style={{ flexDirection: 'row', justifyContent: 'space-between', gap: theme.spacing.sm }}>
      <Text style={{ color: c.text, flex: 1, fontSize }}>
        {categoryName(row.name)}
        {mark}
        {toggle && <Text style={{ color: c.accent }}>{toggle.open ? ' ▾' : ' ▸'}</Text>}
      </Text>
      <Text style={{ color, fontVariant: ['tabular-nums'], fontSize }}>
        {value}
        {!toggle && row.id !== null && <Text style={{ color: c.accent }}> ›</Text>}
      </Text>
    </View>
  );
}

function MoverValue({ largest, ...props }: RowProps & { largest: number }) {
  const { row, currency } = props;
  const change = row.nowMinor - row.usualMinor;
  let color: string = c.text;
  if (change > 0) color = c.warning;
  else if (change < 0) color = c.accent;
  const size = `${(Math.abs(change) / Math.max(1, largest)) * 50}%` as const;
  return (
    <View style={{ gap: 6 }}>
      <MoverHeader {...props} value={signed(change, currency)} color={color} />
      <BarTrack>
        <View
          style={{
            position: 'absolute',
            left: '50%',
            top: -3,
            bottom: -3,
            width: 1,
            backgroundColor: c.muted,
          }}
        />
        <View
          style={{
            position: 'absolute',
            top: 0,
            bottom: 0,
            borderRadius: 6,
            width: size,
            backgroundColor: color,
            ...(change >= 0 ? { left: '50%' } : { right: '50%' }),
          }}
        />
      </BarTrack>
      <Note>
        {formatBalance(row.nowMinor, currency)} spent · usually{' '}
        {formatBalance(row.usualMinor, currency)}
      </Note>
    </View>
  );
}

/** "৳6,210 left" when spending is below usual, or "৳8,673 above". */
function gapText({ nowMinor, usualMinor }: AgainstUsual, currency: string) {
  const difference = nowMinor - usualMinor;
  return `${formatBalance(Math.abs(difference), currency)} ${difference > 0 ? 'above' : 'left'}`;
}

/** The note under a row of the period so far, for example "50% of usual month ৳12,428 · ৳6,210 left". */
function soFarNote(row: AgainstUsual, currency: string, kind: PeriodKind) {
  if (row.usualMinor <= 0) return `Usually nothing in a ${kind}`;
  const share = `${Math.round((row.nowMinor / row.usualMinor) * 100)}% of usual ${kind} ${formatBalance(row.usualMinor, currency)}`;
  return isAboveUsual(row) || row.nowMinor < row.usualMinor
    ? `${share} · ${gapText(row, currency)}`
    : share;
}

function SoFarValue({ kind, ...props }: RowProps & { kind: PeriodKind }) {
  const { row, currency } = props;
  const above = isAboveUsual(row);
  return (
    <View style={{ gap: 6 }}>
      <MoverHeader
        {...props}
        value={formatBalance(row.nowMinor, currency)}
        color={above ? c.warning : c.text}
        mark={above && <AboveUsualArrow />}
      />
      <Meter {...row} />
      <Note>{soFarNote(row, currency, kind)}</Note>
    </View>
  );
}

/** The rows for CategoryTree. The amount of each row is the spending in the period. */
function treeRows(rows: MoverRow[], order?: (a: MoverLine, b: MoverLine) => number) {
  const line = <R extends Omit<MoverRow, 'children'>>(row: R) => ({
    ...row,
    amountMinor: row.nowMinor,
  });
  const result = rows.map((row) => {
    const children = row.children.map(line);
    return { ...line(row), children: order ? children.sort(order) : children };
  });
  return order ? result.sort(order) : result;
}

type TabProps = {
  scope: TrendScope;
  history: SpendHistory;
};

function SoFarTab({ scope, history, today }: TabProps & { today: number }) {
  const movers = periodSoFar(history.rows, history.periods, today, scope.currency);
  if (movers.status === 'notEnough')
    return <NotEnough what="Movers" kind={scope.kind} needed={movers.needed} />;
  const [current] = history.periods;
  const { total } = movers;
  const above = total.nowMinor > total.usualMinor;
  return (
    <>
      <View style={{ gap: theme.spacing.sm }}>
        <Headline
          label={`Spent so far, against your usual full ${scope.kind}`}
          head={
            <>
              {formatBalance(total.nowMinor, scope.currency)}
              <Text style={{ color: c.muted, fontSize: theme.type.body, fontWeight: '400' }}>
                {` of ${formatBalance(total.usualMinor, scope.currency)}`}
              </Text>
            </>
          }
          color={c.text}
        />
        <Meter {...total} warning={above} />
        <Note>
          {`Day ${today - current.start + 1} of ${current.end - current.start} · `}
          {`${gapText(total, scope.currency)} ${above ? '' : 'before '}your usual ${scope.kind}`}
        </Note>
      </View>
      <CategoryTree<MoverLine>
        rows={treeRows(movers.rows, aboveUsualFirst)}
        currency={scope.currency}
        renderRow={(row, options) => (
          <SoFarValue row={row} currency={scope.currency} kind={scope.kind} {...options} />
        )}
        onOpenTransactions={(categoryId) =>
          router.push(transactionsHref(categoryId, current, scope.accountId))
        }
      />
    </>
  );
}

function LastTab({ scope, history }: TabProps) {
  const movers = moverRows(history.rows, history.periods, scope.currency);
  if (movers.status === 'notEnough')
    return <NotEnough what="Movers" kind={scope.kind} needed={movers.needed} />;
  const largest = Math.max(
    1,
    ...movers.rows
      .flatMap((row) => [row, ...row.children])
      .map((row) => Math.abs(row.nowMinor - row.usualMinor)),
  );
  const changed = movers.rows.filter((row) => row.nowMinor !== row.usualMinor);
  const same = movers.rows.length - changed.length;
  const { nowMinor, usualMinor } = movers.total;
  return (
    <>
      <Headline
        label={`Against your usual for a full ${scope.kind}`}
        head={aboveText(nowMinor, usualMinor, scope.currency)}
        color={nowMinor > usualMinor ? c.warning : c.accent}
      />
      {changed.length === 0 ? (
        <Note>No Category changed against usual.</Note>
      ) : (
        <CategoryTree<MoverLine>
          rows={treeRows(changed)}
          currency={scope.currency}
          renderRow={(row, options) => (
            <MoverValue row={row} currency={scope.currency} largest={largest} {...options} />
          )}
          onOpenTransactions={(categoryId) =>
            router.push(transactionsHref(categoryId, history.periods[1], scope.accountId))
          }
        />
      )}
      {same > 0 && (
        <Note>
          {same} {same === 1 ? 'Category' : 'Categories'} with no change
        </Note>
      )}
    </>
  );
}

const moverTabs = ['soFar', 'last'] as const;
type MoverTab = (typeof moverTabs)[number];

function MoversContent() {
  const today = useToday();
  const scope = useTrendScope();
  const [tab, setTab] = useState<MoverTab>('soFar');
  const { data } = useSuspenseQuery(
    trendQuery(scope.accountId ?? null, scope.kind, scope.monthStart, today),
  );
  const [current, last] = data.periods;
  const names: Record<MoverTab, string> =
    scope.kind === 'week'
      ? { soFar: 'This week so far', last: 'Last week' }
      : { soFar: `${shortMonthName(current)} so far`, last: shortMonthName(last) };
  return (
    <>
      <Note>{scope.label}</Note>
      <SegmentedSwitch
        options={moverTabs.map((value) => ({
          value,
          text: names[value],
          label: names[value],
        }))}
        selected={tab}
        onSelect={setTab}
        fontSize={theme.type.detail}
      />
      {tab === 'soFar' ? (
        <SoFarTab scope={scope} history={data} today={today} />
      ) : (
        <LastTab scope={scope} history={data} />
      )}
    </>
  );
}

export function MoversScreen() {
  return (
    <Page title="Movers">
      <MoversContent />
    </Page>
  );
}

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

const liquidLineColor = '#8cc8ef';
const groupLooks: Record<WorthKind, { label: string; color: string }> = {
  liquid: { label: 'Liquid', color: liquidLineColor },
  card: { label: 'Credit cards', color: c.warning },
  investment: { label: 'Investments', color: c.accent },
};
const hairline = { borderTopWidth: StyleSheet.hairlineWidth, borderColor: c.line };

function formatCompositionAmount(minor: number, currency: string) {
  const rounded = Math.round(minor);
  const amount = formatBalance(rounded, currency);
  return rounded === minor ? amount : `≈ ${amount}`;
}

/** "28% of net worth". A part smaller than 1% shows one decimal place. */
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
        style={{ height: 8, flexDirection: 'row', borderRadius: 4, overflow: 'hidden' }}
      >
        {breakdownOrder.map(
          (kind) =>
            parts[kind] > 0 && (
              <View
                key={kind}
                style={{
                  flex: parts[kind],
                  // A small card bill stays visible.
                  minWidth: kind === 'card' ? 5 : 0,
                  backgroundColor: groupLooks[kind].color,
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

/**
 * One Account: its name on the left, and its balance on the right. In one total, a balance in
 * another Currency shows in the main Currency, with its own amount under it.
 */
function AccountRow({
  account,
  mainCurrency,
  rate,
  onPress,
}: {
  account: BalanceRow;
  mainCurrency: string | null;
  rate: DisplayRate | null;
  onPress?: () => void;
}) {
  const currency = account.currencyCode;
  const native = formatBalance(account.balanceMinor, currency);
  const converted =
    mainCurrency !== null && account.mainMinor !== null && currency !== mainCurrency
      ? formatBalance(account.mainMinor, mainCurrency)
      : null;
  const invested = account.investment
    ? `Invested ${formatBalance(account.investment.investedMinor, currency)}`
    : null;
  const returns = account.investment ? returnText(account.investment, rate) : null;
  const muted = !!account.archived || account.balanceMinor === 0;
  let valueColor: string = c.text;
  if (account.balanceMinor < 0) valueColor = c.warning;
  else if (muted) valueColor = c.muted;
  const content = (
    <>
      <View style={{ flex: 1, gap: 2 }}>
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: theme.spacing.sm }}>
          <Text style={{ color: muted ? c.muted : c.text, flexShrink: 1 }}>{account.name}</Text>
          {!!account.archived && (
            <View
              style={{
                borderWidth: 1,
                borderColor: c.line,
                borderRadius: 8,
                paddingHorizontal: 6,
              }}
            >
              <Text style={{ color: c.muted, fontSize: 11 }}>Archived</Text>
            </View>
          )}
        </View>
        {invested && <Note>{invested}</Note>}
      </View>
      <View style={{ alignItems: 'flex-end', gap: 2 }}>
        <Text style={{ color: valueColor, fontVariant: ['tabular-nums'] }}>
          {converted ?? native}
        </Text>
        {converted && (
          <Text
            style={{ color: c.muted, fontSize: theme.type.caption, fontVariant: ['tabular-nums'] }}
          >
            {native}
          </Text>
        )}
        {returns && (
          <Text
            style={{
              color: returns.color,
              fontSize: theme.type.caption,
              fontVariant: ['tabular-nums'],
            }}
          >
            {returns.text}
          </Text>
        )}
      </View>
    </>
  );
  const row = { flexDirection: 'row', alignItems: 'center', gap: theme.spacing.sm } as const;
  if (!onPress) return <View style={row}>{content}</View>;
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
      onPress={onPress}
      style={({ pressed }) => ({
        ...row,
        paddingVertical: theme.spacing.md,
        paddingHorizontal: theme.spacing.lg,
        opacity: pressed ? 0.65 : 1,
      })}
    >
      {content}
      <Text style={{ color: c.muted }}>›</Text>
    </Pressable>
  );
}

function GroupSection({
  group,
  mainCurrency,
  rate,
  open,
  onToggle,
}: {
  group: WorthGroup;
  mainCurrency: string | null;
  rate: DisplayRate | null;
  open: boolean;
  onToggle: () => void;
}) {
  const { label, color } = groupLooks[group.kind];
  const totals = group.totals.map((row) =>
    formatCompositionAmount(row.amountMinor, row.currencyCode),
  );
  const count = `${group.accounts.length} ${group.accounts.length === 1 ? 'Account' : 'Accounts'}`;
  const details = [count, group.share !== null && shareText(group.share)].filter(Boolean);
  return (
    <View>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={[label, ...totals, ...details].join(', ')}
        accessibilityState={{ expanded: open }}
        onPress={onToggle}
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
        </View>
        <View style={{ alignItems: 'flex-end', gap: 2 }}>
          {totals.map((total) => (
            <Text key={total} style={{ color, fontWeight: '600', fontVariant: ['tabular-nums'] }}>
              {total}
            </Text>
          ))}
        </View>
        <Text style={{ color: c.muted, transform: [{ rotate: open ? '90deg' : '0deg' }] }}>›</Text>
      </Pressable>
      {open && (
        <View style={{ backgroundColor: c.root }}>
          {group.accounts.map((account) => (
            <View key={account.id} style={hairline}>
              <AccountRow
                account={account}
                mainCurrency={mainCurrency}
                rate={rate}
                onPress={() =>
                  router.push(trendHref('net-worth', account.id, account.currencyCode))
                }
              />
            </View>
          ))}
        </View>
      )}
    </View>
  );
}

function WorthSeries({
  series,
  singleAccount,
  chartWidth,
  slots,
  labels,
  label,
}: {
  series: NetWorthSeries;
  singleAccount: boolean;
  chartWidth: number;
  slots: number;
  labels: [string, string];
  label: string;
}) {
  const showLending =
    !singleAccount &&
    (!!series.lending.oweYouMinor ||
      !!series.lending.youOweMinor ||
      series.withLending.some((amount, index) => amount !== series.accounts[index]));
  return (
    <View style={{ gap: theme.spacing.lg }}>
      <Headline
        label={label}
        head={formatBalance(series.totalMinor, series.currencyCode)}
        color={c.accent}
        note={`${signed(series.totalMinor - series.accounts[0], series.currencyCode)} since ${labels[0]}`}
      />
      <Card>
        <LineChart
          width={chartWidth}
          height={170}
          slots={slots}
          axis={thousands}
          labels={labels}
          lines={[
            ...(showLending
              ? [{ values: series.withLending, color: c.muted, dashed: true, thin: true }]
              : []),
            ...(!singleAccount
              ? [
                  {
                    values: series.liquidNet,
                    color: liquidLineColor,
                    dashed: true,
                    thin: true,
                  },
                ]
              : []),
            { values: series.accounts, color: c.accent },
          ]}
          accessibilityLabel={`Total at each month end, ${formatBalance(series.totalMinor, series.currencyCode)} today`}
        />
        {!singleAccount && (
          <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: theme.spacing.md }}>
            <Text style={{ color: c.accent, fontSize: theme.type.caption }}>━ Net worth</Text>
            <Text style={{ color: liquidLineColor, fontSize: theme.type.caption }}>
              ┄ Liquid (net of cards)
            </Text>
            {showLending && (
              <Text style={{ color: c.muted, fontSize: theme.type.caption }}>┄ With lending</Text>
            )}
          </View>
        )}
        <Note>One point for each month end, at the Display Rate of today.</Note>
      </Card>
    </View>
  );
}

/** The bar and the groups of Accounts that close and open. One Account shows only its row. */
function WorthBreakdown({
  result,
  rate,
  singleAccount,
}: {
  result: NetWorth;
  rate: DisplayRate | null;
  singleAccount: boolean;
}) {
  const [open, setOpen] = useState<WorthKind[]>([]);
  const mainCurrency = result.series.length === 1 ? result.series[0].currencyCode : null;
  if (singleAccount)
    return (
      <Card>
        {result.accounts.map((account) => (
          <AccountRow key={account.id} account={account} mainCurrency={mainCurrency} rate={rate} />
        ))}
      </Card>
    );
  const groups = worthBreakdown(result);
  if (!groups.length) return null;
  const parts = mainCurrency === null ? null : compositionBar(result.series[0].composition);
  const showBar = !!parts && parts.liquid + parts.card + parts.investment > 0;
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
      {showBar && <CompositionBar parts={parts} />}
      {groups.map((group, index) => (
        <View key={group.kind} style={showBar || index > 0 ? hairline : undefined}>
          <GroupSection
            group={group}
            mainCurrency={mainCurrency}
            rate={rate}
            open={open.includes(group.kind)}
            onToggle={() =>
              setOpen((kinds) =>
                kinds.includes(group.kind)
                  ? kinds.filter((kind) => kind !== group.kind)
                  : [...kinds, group.kind],
              )
            }
          />
        </View>
      ))}
    </View>
  );
}

function NetWorthContent() {
  const today = useToday();
  const scope = useTrendScope();
  const { width } = useWindowDimensions();
  const [span, setSpan] = useState<NetWorthSpan>(12);
  const [rateSheet, setRateSheet] = useState(false);
  const { data } = useSuspenseQuery(netWorthQuery(scope.accountId ?? null, today));
  const result = netWorth(data, span);
  // Lending entries also split the totals, so read the Currencies from the series.
  const currencies = result.series.map((series) => series.currencyCode);
  const singleAccount = scope.accountId !== undefined;
  const combined = result.series.length === 1;
  const chartWidth = width - 2 * theme.spacing.xl - 2 * theme.spacing.lg;
  const first = result.points[0].day;
  const labels: [string, string] = [
    `${monthNames[dayParts(first).month].slice(0, 3)} ${dayParts(first).year}`,
    'Today',
  ];
  const headlineLabel = (currencyCode: string) => {
    if (singleAccount) return scope.label;
    if (combined && result.accounts.some((a) => a.currencyCode !== currencyCode))
      return `All Accounts, in ${currencyCode} at your Display Rate`;
    return `All Accounts in ${currencyCode}`;
  };
  return (
    <>
      <View style={{ flexDirection: 'row', gap: theme.spacing.sm }}>
        {spans.map((item) => (
          <Chip
            key={item.label}
            label={item.label}
            selected={span === item.value}
            onPress={() => setSpan(item.value)}
          />
        ))}
      </View>
      {result.series.map((series) => (
        <WorthSeries
          key={series.currencyCode}
          series={series}
          singleAccount={singleAccount}
          chartWidth={chartWidth}
          slots={result.points.length}
          labels={labels}
          label={headlineLabel(series.currencyCode)}
        />
      ))}
      {!combined && (
        <DisplayRateLink
          currencies={currencies}
          mainCurrency={data.mainCurrency}
          rate={data.rate}
          onPress={() => setRateSheet(true)}
        />
      )}
      {new Set(currencies).size > 2 && <Note>Net worth combines two Currencies only.</Note>}
      {rateSheet && (
        <DisplayRateSheet
          currencies={currencies}
          mainCurrency={data.mainCurrency}
          rate={data.rate}
          onClose={() => setRateSheet(false)}
        />
      )}
      <WorthBreakdown result={result} rate={data.rate} singleAccount={singleAccount} />
      {singleAccount ? (
        <Note>
          Lending does not show for one Account. A lending entry has no link to an Account.
        </Note>
      ) : (
        result.series.map((series) => <LendingCard key={series.currencyCode} series={series} />)
      )}
    </>
  );
}

export function NetWorthScreen() {
  const { accountId } = useLocalSearchParams<TrendParams>();
  return (
    <Page title={accountId ? 'Balance' : 'Net worth'}>
      <NetWorthContent />
    </Page>
  );
}
