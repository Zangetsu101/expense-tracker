import { useState, type ReactNode } from 'react';
import { useToday } from './today.ts';
import { useSuspenseQuery } from '@tanstack/react-query';
import { router, useLocalSearchParams } from 'expo-router';
import { Pressable, StyleSheet, Text, useWindowDimensions, View } from 'react-native';
import { DisplayRateLink } from '@/components/display-rate-link';
import type { AccountKindName } from '@/lib/account-kind';
import { DisplayRateSheet } from '@/components/display-rate-sheet';
import { QueryBoundary } from '@/components/query-error-boundary';
import { parseRouteId } from '@/lib/account-selection';
import { defaultCurrencyCode } from '@/lib/currency';
import type { DisplayRate } from '@/lib/display-rate';
import { investmentReturnTotals, type InvestmentBalance } from '@/lib/investments';
import { formatBalance } from '@/lib/transaction-format';
import { theme } from '@/theme';
import { LineChart } from './charts.tsx';
import { Headline, Line, PageSkeleton, thousands } from './page-parts.tsx';
import { trendHref, type TrendParams } from '@/lib/report-links';
import {
  breakdownOrder,
  combinedCurrency,
  compositionBar,
  netWorth,
  worthGroups,
  type BalanceRow,
  type Composition,
  type NetWorth,
  type NetWorthSeries,
  type NetWorthSpan,
  type WorthGroup,
} from './net-worth.ts';
import { managedAccountsQuery, netWorthQuery } from './queries.ts';
import { dayParts, monthNames } from '@/lib/periods';
import { signed } from './report-text.ts';
import { c, Card, Chip, LoadError, Note, ReportPage, scopeLabel } from './view.tsx';

/** The Account and the Currency from the route. */
type TrendScope = {
  accountId: number | undefined;
  currency: string;
  /** The Account or "All accounts", and the Currency. */
  label: string;
};

function useTrendScope(): TrendScope {
  const params = useLocalSearchParams<TrendParams>();
  const accountId = parseRouteId(params.accountId);
  const { data: accounts } = useSuspenseQuery(managedAccountsQuery());
  const account = accounts.find((item) => item.id === accountId);
  const currency = account?.currencyCode ?? params.currency ?? defaultCurrencyCode;
  return {
    accountId: account?.id,
    currency,
    label: `${scopeLabel(account)}${account ? '' : ` · ${currency}`}`,
  };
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
const groupDisplay: Record<AccountKindName, { label: string; color: string }> = {
  LIQUID: { label: 'Liquid', color: liquidLineColor },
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

function GroupSection({ group, display }: { group: WorthGroup; display: Display }) {
  const [open, setOpen] = useState(false);
  const { label, color } = groupDisplay[group.kind];
  const totals = group.totals.map((row) => formatGroupTotal(row.amountMinor, row.currencyCode));
  const count = `${group.accounts.length} ${group.accounts.length === 1 ? 'Account' : 'Accounts'}`;
  const details = [count, group.share !== null && shareText(group.share)].filter(Boolean);
  return (
    <View>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={[label, ...totals, ...details].join(', ')}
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

function WorthBreakdown({ result, display }: { result: NetWorth; display: Display }) {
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
          <GroupSection group={group} display={display} />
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
  const display = { combinedIn: combinedCurrency(result), rate: data.rate };
  const combined = display.combinedIn !== null;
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
      {singleAccount ? (
        <AccountSummary result={result} display={display} />
      ) : (
        <WorthBreakdown result={result} display={display} />
      )}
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
