import { use, useDeferredValue, useState, type ReactNode } from 'react';
import {
  QueryErrorResetBoundary,
  usePrefetchQuery,
  useQuery,
  useQueryClient,
  useSuspenseQuery,
} from '@tanstack/react-query';
import { router } from 'expo-router';
import { AccountSheet, AccountTitle } from '@/components/account-sheet';
import { QueryBoundary } from '@/components/query-error-boundary';
import { isActiveAccount } from '@/lib/account-archive';
import { defaultCurrencyCode, mainCurrencyOf } from '@/lib/currency';
import { epochDay } from '@/lib/database';
import { QueryTimeContext } from '@/lib/query-time';
import { useScreenFocused } from '@/lib/screen-focus';
import { currencyTotals, isAboveUsual, scopeCurrencies } from '@/lib/report-presentation';
import { transactionsHref } from '@/lib/report-links';
import {
  managedAccountsQuery,
  rangeReportQuery,
  reportSettingsQuery,
  trendQuery,
} from './queries.ts';
import {
  canStepForward,
  matchingShortcut,
  rangeTitle,
  shortcutRange,
  stepRange,
  type RangeSettings,
  type ReportRange,
} from './range.ts';
import { saveFiscalStart } from './read-reports.ts';
import { TrendCards, TrendCardsSkeleton, usePrefetchTrendCards } from './trends.tsx';
import { periodSoFar, type AgainstUsual } from '@/lib/usual-spending';
import {
  LoadError,
  Note,
  RangeHeader,
  RangeHeaderSkeleton,
  RangeSheet,
  RefreshAlert,
  ReportPage,
  SegmentedSwitch,
  TotalsSkeleton,
  TotalsView,
  type Marks,
} from './view.tsx';

type TotalsRequest = { range: ReportRange; accountId: number | undefined; currency: string };
const requestKey = ({ range, accountId, currency }: TotalsRequest) =>
  `${range.start}-${range.end}-${accountId ?? 'all'}-${currency}`;

/**
 * ▲ for each Category that is already above its usual full month, when the range is the
 * current month. Totals do not wait for them.
 */
function useMarks(request: TotalsRequest, settings: RangeSettings, today: number): Marks | null {
  const focused = useScreenFocused();
  const current = matchingShortcut(request.range, today, settings) === 'month';
  const { data } = useQuery({
    ...trendQuery(request.accountId ?? null, 'month', settings.monthStart, today),
    enabled: current,
    subscribed: focused,
  });
  if (!current || !data) return null;
  const soFar = periodSoFar(data.rows, data.periods, today, request.currency);
  if (soFar.status !== 'ready') return null;
  const level = (rows: (AgainstUsual & { id: number | null })[]) =>
    new Map(rows.filter(isAboveUsual).map((row) => [row.id, row]));
  return {
    parents: level(soFar.rows),
    children: level(soFar.rows.flatMap((parent) => parent.children)),
  };
}

function Totals({
  request,
  settings,
  today,
  muted,
}: {
  request: TotalsRequest;
  settings: RangeSettings;
  today: number;
  muted: boolean;
}) {
  const focused = useScreenFocused();
  const { data, error, isFetching, refetch } = useSuspenseQuery({
    ...rangeReportQuery(request.range, request.accountId),
    subscribed: focused,
  });
  const marks = useMarks(request, settings, today);
  return (
    <>
      {!!error && !isFetching && (
        <RefreshAlert message="Could not refresh the report." retry={() => void refetch()} />
      )}
      <TotalsView
        totals={currencyTotals(data, request.currency)}
        marks={marks}
        muted={muted}
        emptyText="No reportable Expenses in this range."
        onOpenTransactions={(categoryId) =>
          router.push(transactionsHref(categoryId, request.range, request.accountId))
        }
      />
    </>
  );
}

function ReportsBody({ reset, today }: { reset: () => void; today: number }) {
  const focused = useScreenFocused();
  const client = useQueryClient();
  const settingsQuery = reportSettingsQuery();
  usePrefetchQuery(settingsQuery);
  const {
    data: accounts,
    error,
    isFetching,
    refetch,
  } = useSuspenseQuery({ ...managedAccountsQuery(), subscribed: focused });
  const { data: settings } = useSuspenseQuery({ ...settingsQuery, subscribed: focused });
  const [range, setRange] = useState(() => shortcutRange('month', today, settings));
  const [selected, setSelected] = useState<number>();
  const [chosenCurrency, setChosenCurrency] = useState<string>();
  const [sheet, setSheet] = useState<'range' | 'scope' | null>(null);
  const account = accounts.find((item) => item.id === selected);
  const accountId = account?.id;
  const currencies = scopeCurrencies(accounts, accountId, mainCurrencyOf(accounts));
  const currency =
    chosenCurrency && currencies.includes(chosenCurrency)
      ? chosenCurrency
      : (currencies[0] ?? defaultCurrencyCode);
  const request = { range, accountId, currency };
  // Each part keeps its identity, so the deferred render ends when the new totals are ready.
  const deferred = {
    range: useDeferredValue(range),
    accountId: useDeferredValue(accountId),
    currency: useDeferredValue(currency),
  };
  const key = requestKey(deferred);
  const reportRead = useQuery({
    ...rangeReportQuery(deferred.range, deferred.accountId),
    enabled: false,
  });
  usePrefetchTrendCards({ accountId: deferred.accountId, monthStart: settings.monthStart, today });
  const title = rangeTitle(range, today, settings);
  const change = (next: ReportRange) => {
    reset();
    setRange(next);
  };
  const selectAccount = (id: number | undefined) => {
    reset();
    setSelected(id);
    setSheet(null);
  };
  const changeFiscalStart = (month: number) => {
    const next = { ...settings, fiscalStart: month };
    client.setQueryData(reportSettingsQuery().queryKey, next);
    void saveFiscalStart(month).catch(() => void client.invalidateQueries(reportSettingsQuery()));
  };
  let sheetContent: ReactNode = null;
  if (sheet === 'range')
    sheetContent = (
      <RangeSheet
        range={range}
        today={today}
        settings={settings}
        onChange={change}
        onFiscalStart={changeFiscalStart}
        onClose={() => setSheet(null)}
      />
    );
  else if (sheet === 'scope')
    sheetContent = (
      <AccountSheet
        onAddAccount={() => {
          setSheet(null);
          router.push('/accounts');
        }}
        onDismiss={() => setSheet(null)}
      >
        <AccountSheet.Option
          name="All accounts"
          selected={accountId === undefined}
          onPress={() => selectAccount(undefined)}
        />
        {accounts.filter(isActiveAccount).map((item) => (
          <AccountSheet.Option
            key={item.id}
            name={item.name}
            detail={item.currencyCode}
            favorite={!!item.isFavorite}
            selected={accountId === item.id}
            onPress={() => selectAccount(item.id)}
          />
        ))}
      </AccountSheet>
    );
  return (
    <ReportPage
      title="Reports"
      headerTitle={
        <AccountTitle name={account?.name ?? 'All accounts'} onPress={() => setSheet('scope')} />
      }
      sheet={sheetContent}
    >
      <RangeHeader
        name={title.name}
        dates={title.dates}
        nextDisabled={!canStepForward(range, today)}
        onPrevious={() => change(stepRange(range, -1, settings))}
        onNext={() => change(stepRange(range, 1, settings))}
        onOpen={() => setSheet('range')}
      />
      {!!error && !isFetching && (
        <RefreshAlert message="Could not refresh accounts." retry={() => void refetch()} />
      )}
      {!account && currencies.length > 1 && (
        <SegmentedSwitch
          options={currencies.map((code) => ({ value: code, text: code, label: `Show ${code}` }))}
          selected={currency}
          onSelect={(code) => {
            reset();
            setChosenCurrency(code);
          }}
        />
      )}
      {accounts.length === 0 ? (
        <Note>Add an account and transactions to see reports.</Note>
      ) : (
        <>
          <QueryBoundary
            reset={reset}
            resetKey={key}
            pending={<TotalsSkeleton />}
            error={(retry) => <LoadError message="Could not load the report." retry={retry} />}
          >
            <Totals
              key={key}
              request={deferred}
              settings={settings}
              today={today}
              muted={key !== requestKey(request)}
            />
          </QueryBoundary>
          {/*
            The Trend cards do not suspend while the report loads. Totals and the cards can
            suspend together on thrown promises. If the range then changes, React 19.3 can retry
            them without end: https://github.com/react/react/issues/37556
            Remove this check, the skeleton and the prefetch of the cards when React fixes that
            issue.
          */}
          {reportRead.status === 'pending' ? (
            <TrendCardsSkeleton />
          ) : (
            <TrendCards
              accountId={deferred.accountId}
              currency={deferred.currency}
              monthStart={settings.monthStart}
              today={today}
              muted={deferred.accountId !== accountId || deferred.currency !== currency}
            />
          )}
        </>
      )}
      <Note>
        Transfers and Transactions marked Exclude report are left out of Income, Expense and
        spending.
      </Note>
    </ReportPage>
  );
}

function ReportsSkeleton() {
  return (
    <ReportPage title="Reports">
      <RangeHeaderSkeleton />
      <TotalsSkeleton />
    </ReportPage>
  );
}

function ReportsLoadError({ retry }: { retry: () => void }) {
  return (
    <ReportPage title="Reports">
      <LoadError message="Could not load accounts." retry={retry} />
    </ReportPage>
  );
}

export default function ReportsScreen() {
  const today = epochDay(useDeferredValue(use(QueryTimeContext)));
  return (
    <QueryErrorResetBoundary>
      {({ reset }) => (
        <QueryBoundary
          reset={reset}
          pending={<ReportsSkeleton />}
          error={(retry) => <ReportsLoadError retry={retry} />}
        >
          <ReportsBody reset={reset} today={today} />
        </QueryBoundary>
      )}
    </QueryErrorResetBoundary>
  );
}
