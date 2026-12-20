import { useState } from 'react';
import {
  QueryErrorResetBoundary,
  useSuspenseQueries,
  useSuspenseQuery,
} from '@tanstack/react-query';
import { useLocalSearchParams } from 'expo-router';
import { Text, useWindowDimensions, View } from 'react-native';
import { AccountTitle } from '@/components/account-sheet';
import { QueryBoundary } from '@/components/query-error-boundary';
import { parseRouteId } from '@/lib/account-selection';
import { shortDay, shortMonthName, weekdayName, type DayRange } from '@/lib/periods';
import type { ManagedAccount } from '@/lib/accounts';
import { parseKind, type TrendParams } from '@/lib/report-links';
import {
  paceResult,
  periodsBack,
  usualPeriods,
  type PeriodKind,
  type ReadyPace,
} from '@/lib/usual-spending';
import { formatBalance } from '@/lib/transaction-format';
import { theme } from '@/theme';
import { LineChart } from './charts.tsx';
import { Headline, Line, NotEnough, PageSkeleton, thousands } from './page-parts.tsx';
import {
  firstTransactionQuery,
  managedAccountsQuery,
  reportSettingsQuery,
  trendQuery,
} from './queries.ts';
import { byDayText, monthTitle, pastPaceText } from './report-text.ts';
import { useReportScope, type ScopeRequest } from './report-scope.ts';
import { ScopeCurrencySwitch, ScopeSheet } from './scope-sheet.tsx';
import { useToday } from './today.ts';
import { PeriodSpinner, PeriodTitle, RangeHeaderSkeleton, Stepper } from './stepper.tsx';
import { c, Card, LoadError, Note, RefreshAlert, ReportPage, scopeLabel } from './view.tsx';

/** The month or the week that has `day`. */
function periodOf(kind: PeriodKind, day: number, monthStart: number): DayRange {
  return periodsBack(kind, day, monthStart, 0)[0];
}

/**
 * The texts of a period: its name and dates in the stepper, its name in the headline label,
 * and the name in the line of a past period.
 */
function periodTexts(kind: PeriodKind, period: DayRange, today: number, monthStart: number) {
  if (kind === 'month') {
    const { name, dates } = monthTitle(period, today, monthStart);
    return { name, dates, inLabel: name, spentIn: shortMonthName(period) };
  }
  const span = `${shortDay(period.start)} – ${shortDay(period.end - 1)}`;
  if (period.end > today)
    return {
      name: 'This week',
      dates: `${span} · in progress`,
      inLabel: 'this week',
      spentIn: 'the week',
    };
  const days = `${weekdayName(period.start)} to ${weekdayName(period.end - 1)}`;
  return { name: span, dates: days, inLabel: span, spentIn: 'the week' };
}

/** The headline of a period with a usual amount. */
function headlineOf(pace: ReadyPace, kind: PeriodKind, current: boolean, currency: string) {
  const money = (minor: number) => formatBalance(minor, currency);
  if (!current)
    return {
      ...pastPaceText(pace, kind, currency),
      color: pace.spentMinor > pace.usualFullMinor ? c.warning : c.accent,
    };
  const byToday = byDayText(pace, currency);
  const usual = `usual ${kind} (${money(pace.usualFullMinor)})`;
  return pace.allowanceMinor >= 0
    ? {
        head: `${money(pace.allowanceMinor)} left`,
        color: c.accent,
        note: `to stay at a ${usual} · ${byToday}`,
      }
    : {
        head: `${money(-pace.allowanceMinor)} over`,
        color: c.warning,
        note: `the ${usual} · ${byToday}`,
      };
}

/** The note when no amount is left for each day. */
function endNote(pace: ReadyPace, kind: PeriodKind) {
  if (pace.length === pace.dayOfPeriod) return `Today is the last day of the ${kind}.`;
  return pace.allowanceMinor < 0
    ? `You already spent more than the usual ${kind}.`
    : `You already spent the usual ${kind}.`;
}

function PaceView({
  request,
  account,
  kind,
  monthStart,
  today,
}: {
  request: ScopeRequest;
  account: ManagedAccount | undefined;
  kind: PeriodKind;
  monthStart: number;
  today: number;
}) {
  const { range: period, accountId, currency } = request;
  const { width } = useWindowDimensions();
  const current = period.end > today;
  const texts = periodTexts(kind, period, today, monthStart);
  const anchor = current ? today : period.end - 1;
  const read = useSuspenseQuery(trendQuery(accountId ?? null, kind, monthStart, anchor));
  const pace = paceResult(read.data.rows, read.data.periods, anchor, currency);
  const money = (minor: number) => formatBalance(minor, currency);
  const refresh = read.error && !read.isFetching && (
    <RefreshAlert message="Could not refresh Pace." retry={() => void read.refetch()} />
  );
  const label = account ? scopeLabel(account) : `All accounts · ${currency}`;
  const headLabel = `${label} · ${texts.inLabel}${current ? ' so far' : ''}`;
  if (pace.status === 'notEnough')
    return (
      <>
        {refresh}
        <Headline
          label={headLabel}
          head={`${money(pace.spentMinor)} ${current ? 'so far' : 'spent'}`}
          color={c.text}
        />
        <NotEnough what="Pace" kind={kind} needed={pace.needed} />
      </>
    );
  const { head, color, note } = headlineOf(pace, kind, current, currency);
  const lastDay = shortDay(period.end - 1);
  const lineColor = pace.spentMinor > pace.usualMinor ? c.warning : c.accent;
  const projection = Array.from({ length: pace.length }, (_, index) =>
    index < pace.dayOfPeriod - 1
      ? pace.spent[index]
      : pace.spentMinor +
        ((index - pace.dayOfPeriod + 1) * (pace.projectedMinor - pace.spentMinor)) /
          Math.max(1, pace.length - pace.dayOfPeriod),
  );
  return (
    <>
      {refresh}
      <Headline label={headLabel} head={head} color={color} note={note} />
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
            ...(current
              ? [{ values: projection, color: lineColor, dashed: true, thin: true }]
              : []),
            { values: pace.spent, color: lineColor },
          ]}
          accessibilityLabel={`Spending by day. ${money(pace.spentMinor)} by day ${pace.dayOfPeriod}, usually ${money(pace.usualMinor)}.`}
        />
        <View style={{ flexDirection: 'row', gap: theme.spacing.md }}>
          <Text style={{ color: lineColor, fontSize: theme.type.caption }}>
            ━ {current ? `This ${kind}` : texts.inLabel}
          </Text>
          <Text style={{ color: c.muted, fontSize: theme.type.caption }}>
            ┄ Usual, with its range
          </Text>
        </View>
      </Card>
      <Card>
        {current ? (
          <>
            <Line
              label={`At this pace by ${lastDay}`}
              value={`about ${money(pace.projectedMinor)}`}
              strong
              color={lineColor}
            />
            <Line label={`Usual for a ${kind}`} value={money(pace.usualFullMinor)} />
            <View style={{ borderTopWidth: 1, borderColor: c.line, paddingTop: theme.spacing.md }}>
              {pace.leftPerDayMinor > 0 ? (
                <Line
                  label="Left per day to end at usual"
                  value={money(pace.leftPerDayMinor)}
                  strong
                />
              ) : (
                <Note>{endNote(pace, kind)}</Note>
              )}
            </View>
          </>
        ) : (
          <>
            <Line label={`Spent in ${texts.spentIn}`} value={money(pace.spentMinor)} strong />
            <Line label={`Usual for a ${kind}`} value={money(pace.usualFullMinor)} />
          </>
        )}
      </Card>
      <Note>
        Usual is the median of the last {usualPeriods} {kind}s at the same day. It uses{' '}
        {pace.periods} {pace.periods === 1 ? kind : `${kind}s`} now.
      </Note>
    </>
  );
}

function PaceBody({ reset, today }: { reset: () => void; today: number }) {
  const params = useLocalSearchParams<TrendParams>();
  const kind = parseKind(params.kind);
  const [accountsRead, settingsRead, firstRead] = useSuspenseQueries({
    queries: [managedAccountsQuery(), reportSettingsQuery(), firstTransactionQuery()],
  });
  const accounts = accountsRead.data;
  const { monthStart } = settingsRead.data;
  const [period, setPeriod] = useState(() =>
    periodOf(kind, Math.min(parseRouteId(params.start) ?? today, today), monthStart),
  );
  const [sheet, setSheet] = useState(false);
  const scope = useReportScope(accounts, period, {
    accountId: parseRouteId(params.accountId),
    currency: params.currency,
  });
  const { account, currencies, request, deferred, deferredAccount, key, muted } = scope;
  const { accountId, currency } = request;
  const title = periodTexts(kind, period, today, monthStart);
  const first = firstRead.data;
  const change = (update: () => void) => {
    reset();
    update();
  };
  return (
    <ReportPage
      title="Pace"
      headerTitle={
        <AccountTitle name={account?.name ?? 'All accounts'} onPress={() => setSheet(true)} />
      }
      sheet={
        sheet && (
          <ScopeSheet
            accounts={accounts}
            accountId={accountId}
            onSelect={(id) =>
              change(() => {
                scope.selectAccount(id);
                setSheet(false);
              })
            }
            onDismiss={() => setSheet(false)}
          />
        )
      }
    >
      <Stepper
        unit={kind}
        previousDisabled={first === null || period.start <= first}
        nextDisabled={period.end > today}
        onPrevious={() => change(() => setPeriod(periodOf(kind, period.start - 1, monthStart)))}
        onNext={() => change(() => setPeriod(periodOf(kind, period.end, monthStart)))}
      >
        <PeriodTitle name={title.name} dates={title.dates}>
          {muted && <PeriodSpinner />}
        </PeriodTitle>
      </Stepper>
      <ScopeCurrencySwitch
        currencies={currencies}
        currency={currency}
        onSelect={(code) => change(() => scope.chooseCurrency(code))}
      />
      <QueryBoundary
        reset={reset}
        resetKey={key}
        pending={<PageSkeleton />}
        error={(retry) => <LoadError message="Could not load Pace." retry={retry} />}
      >
        <View
          accessibilityElementsHidden={muted}
          importantForAccessibility={muted ? 'no-hide-descendants' : 'auto'}
          style={{ gap: theme.spacing.lg, opacity: muted ? 0.4 : 1 }}
        >
          <PaceView
            key={key}
            request={deferred}
            account={deferredAccount}
            kind={kind}
            monthStart={monthStart}
            today={today}
          />
        </View>
      </QueryBoundary>
    </ReportPage>
  );
}

function PaceSkeleton() {
  return (
    <ReportPage title="Pace">
      <RangeHeaderSkeleton />
      <PageSkeleton />
    </ReportPage>
  );
}

export function PaceScreen() {
  const today = useToday();
  const { accountId, currency, kind, start } = useLocalSearchParams<TrendParams>();
  // A link to the open page can bring new params. Then the page starts again from them.
  const linkKey = [accountId, currency, kind, start].join('/');
  return (
    <QueryErrorResetBoundary>
      {({ reset }) => (
        <QueryBoundary
          reset={reset}
          pending={<PaceSkeleton />}
          error={(retry) => (
            <ReportPage title="Pace">
              <LoadError message="Could not load Pace." retry={retry} />
            </ReportPage>
          )}
        >
          <PaceBody key={linkKey} reset={reset} today={today} />
        </QueryBoundary>
      )}
    </QueryErrorResetBoundary>
  );
}
