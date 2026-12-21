import { useState, type ComponentType, type ReactNode } from 'react';
import {
  QueryErrorResetBoundary,
  useSuspenseQueries,
  useSuspenseQuery,
} from '@tanstack/react-query';
import { useLocalSearchParams } from 'expo-router';
import { View } from 'react-native';
import { QueryBoundary } from '@/components/query-error-boundary';
import { parseRouteId } from '@/lib/account-selection';
import type { ManagedAccount } from '@/lib/accounts';
import { shortDay, shortMonthName, weekdayName, type DayRange } from '@/lib/periods';
import { parseKind, type TrendParams } from '@/lib/report-links';
import { periodsBack, type PeriodKind } from '@/lib/usual-spending';
import { theme } from '@/theme';
import { PageSkeleton } from './page-parts.tsx';
import {
  firstTransactionQuery,
  managedAccountsQuery,
  reportSettingsQuery,
  trendQuery,
} from './queries.ts';
import { monthTitle } from './report-text.ts';
import { useReportScope, type ScopeRequest } from './report-scope.ts';
import { ScopeCurrencySwitch, ScopeSheet } from './scope-sheet.tsx';
import { PeriodSpinner, PeriodTitle, RangeHeaderSkeleton, Stepper } from './stepper.tsx';
import { useToday } from './today.ts';
import { LoadError, ReadsRefreshAlert, ReportPage, scopeLabel } from './view.tsx';

/** What the content of a period page gets: the scope that it shows, and the period settings. */
export type PeriodContent = {
  /** The name of the page, for example "Movers". */
  title: string;
  request: ScopeRequest;
  account: ManagedAccount | undefined;
  kind: PeriodKind;
  monthStart: number;
  today: number;
};

/** Whether the period is the current one, and its last day so far: today, or else its last day. */
export function periodAnchor(period: DayRange, today: number) {
  const current = period.end > today;
  return { current, anchor: current ? today : period.end - 1 };
}

/**
 * The spending history that the content of a period page reads. `scopeLine` names the scope and
 * the period, for example "Cash · USD · March 2026 so far".
 */
export function usePeriodHistory({
  title,
  request,
  account,
  kind,
  monthStart,
  today,
}: PeriodContent) {
  const { range: period, accountId, currency } = request;
  const { current, anchor } = periodAnchor(period, today);
  const read = useSuspenseQuery(trendQuery(accountId ?? null, kind, monthStart, anchor));
  const texts = periodTexts(kind, period, today, monthStart);
  const scope = account ? scopeLabel(account) : `All accounts · ${currency}`;
  return {
    current,
    anchor,
    read,
    texts,
    scopeLine: `${scope} · ${texts.inLabel}${current ? ' so far' : ''}`,
    refreshAlert: <ReadsRefreshAlert title={title} reads={[read]} />,
  };
}

type PeriodPageProps = {
  title: string;
  Content: ComponentType<PeriodContent>;
  /** The title that opens the account picker. Without it, the page shows all its Accounts. */
  Picker?: ComponentType<{ name: string; onPress: () => void }>;
  /** The Accounts that the page shows. By default, all Accounts. */
  accountsOf?: (accounts: ManagedAccount[]) => ManagedAccount[];
};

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

function PeriodBody({
  title,
  Content,
  Picker,
  accountsOf = (all) => all,
  reset,
  today,
}: PeriodPageProps & { reset: () => void; today: number }) {
  const params = useLocalSearchParams<TrendParams>();
  const kind = parseKind(params.kind);
  const [accountsRead, settingsRead, firstRead] = useSuspenseQueries({
    queries: [managedAccountsQuery(), reportSettingsQuery(), firstTransactionQuery()],
  });
  const accounts = accountsOf(accountsRead.data);
  const { monthStart } = settingsRead.data;
  const [period, setPeriod] = useState(() =>
    periodOf(kind, Math.min(parseRouteId(params.start) ?? today, today), monthStart),
  );
  const [sheet, setSheet] = useState(false);
  const scope = useReportScope(accounts, period, {
    accountId: Picker ? parseRouteId(params.accountId) : undefined,
    currency: params.currency,
  });
  const { account, currencies, request, deferred, deferredAccount, key, muted } = scope;
  const { accountId, currency } = request;
  const texts = periodTexts(kind, period, today, monthStart);
  const first = firstRead.data;
  const change = (update: () => void) => {
    reset();
    update();
  };
  return (
    <ReportPage
      title={title}
      headerTitle={
        Picker && <Picker name={account?.name ?? 'All accounts'} onPress={() => setSheet(true)} />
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
      <PeriodStepper
        unit={kind}
        period={period}
        first={first}
        today={today}
        name={texts.name}
        dates={texts.dates}
        muted={muted}
        onStep={(day) => change(() => setPeriod(periodOf(kind, day, monthStart)))}
      />
      <ScopeCurrencySwitch
        currencies={currencies}
        currency={currency}
        onSelect={(code) => change(() => scope.chooseCurrency(code))}
      />
      <PeriodBoundary title={title} reset={reset} resetKey={key} muted={muted}>
        <Content
          key={key}
          title={title}
          request={deferred}
          account={deferredAccount}
          kind={kind}
          monthStart={monthStart}
          today={today}
        />
      </PeriodBoundary>
    </ReportPage>
  );
}

/** The stepper of a period page, with the name of the period and a spinner while it loads. */
export function PeriodStepper({
  unit,
  period,
  first,
  today,
  name,
  dates,
  muted,
  onStep,
}: {
  unit: PeriodKind;
  period: DayRange;
  /** The day of the first Transaction. The stepper does not go before its period. */
  first: number | null;
  today: number;
  name: string;
  dates: string;
  muted: boolean;
  /** Opens the period that has `day`. */
  onStep: (day: number) => void;
}) {
  return (
    <Stepper
      unit={unit}
      previousDisabled={first === null || period.start <= first}
      nextDisabled={period.end > today}
      onPrevious={() => onStep(period.start - 1)}
      onNext={() => onStep(period.end)}
    >
      <PeriodTitle name={name} dates={dates}>
        {muted && <PeriodSpinner />}
      </PeriodTitle>
    </Stepper>
  );
}

/**
 * The content of a period under its own boundary. While the next period loads, the content is
 * `muted`: it dims, and screen readers skip it.
 */
export function PeriodBoundary({
  title,
  reset,
  resetKey,
  muted,
  children,
}: {
  title: string;
  reset: () => void;
  resetKey: string;
  muted: boolean;
  children: ReactNode;
}) {
  return (
    <QueryBoundary
      reset={reset}
      resetKey={resetKey}
      pending={<PageSkeleton />}
      error={(retry) => <LoadError message={`Could not load ${title}.`} retry={retry} />}
    >
      <View
        accessibilityElementsHidden={muted}
        importantForAccessibility={muted ? 'no-hide-descendants' : 'auto'}
        style={{ gap: theme.spacing.lg, opacity: muted ? 0.4 : 1 }}
      >
        {children}
      </View>
    </QueryBoundary>
  );
}

export function PeriodSkeleton({ title }: { title: string }) {
  return (
    <ReportPage title={title}>
      <RangeHeaderSkeleton />
      <PageSkeleton />
    </ReportPage>
  );
}

/**
 * The boundaries of a Reports screen. A link to the open screen can bring new params, with a new
 * `linkKey`. Then the screen starts again from them.
 */
export function PeriodScreen({
  title,
  linkKey,
  pending = <PeriodSkeleton title={title} />,
  children,
}: {
  title: string;
  linkKey: string;
  pending?: ReactNode;
  children: (reset: () => void) => ReactNode;
}) {
  return (
    <QueryErrorResetBoundary>
      {({ reset }) => (
        <QueryBoundary
          key={linkKey}
          reset={reset}
          pending={pending}
          error={(retry) => (
            <ReportPage title={title}>
              <LoadError message={`Could not load ${title}.`} retry={retry} />
            </ReportPage>
          )}
        >
          {children(reset)}
        </QueryBoundary>
      )}
    </QueryErrorResetBoundary>
  );
}

/**
 * A Reports page for one month or one week, such as Pace. It has the title, the stepper, the
 * Currency switch, and `Content` for the period under one boundary.
 * The page opens on the period, the Account and the Currency of its link.
 */
export function PeriodPage(props: PeriodPageProps) {
  const today = useToday();
  const { accountId, currency, kind, start } = useLocalSearchParams<TrendParams>();
  return (
    <PeriodScreen title={props.title} linkKey={[accountId, currency, kind, start].join('/')}>
      {(reset) => <PeriodBody {...props} reset={reset} today={today} />}
    </PeriodScreen>
  );
}
