import {
  use,
  useDeferredValue,
  useOptimistic,
  useState,
  useTransition,
  type ReactNode,
} from 'react';
import {
  QueryErrorResetBoundary,
  useMutation,
  useQuery,
  useQueryClient,
  useSuspenseQueries,
} from '@tanstack/react-query';
import { router, useLocalSearchParams } from 'expo-router';
import { AccountSheet, AccountTitle } from '@/components/account-sheet';
import { QueryBoundary } from '@/components/query-error-boundary';
import { isActiveAccount } from '@/lib/account-archive';
import { defaultCurrencyCode, mainCurrencyOf } from '@/lib/currency';
import { parseRouteId } from '@/lib/account-selection';
import { epochDay } from '@/lib/database';
import { monthCycle, shortMonthName } from '@/lib/periods';
import { QueryTimeContext } from '@/lib/query-time';
import { currencyTotals, isAboveUsual, scopeCurrencies } from '@/lib/report-presentation';
import { transactionsHref } from '@/lib/report-links';
import {
  managedAccountsQuery,
  rangeReportQuery,
  reportSettingsQuery,
  savingsQuery,
  spendingEntriesQuery,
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
import { saveFiscalStart, type RangeSavings } from './read-reports.ts';
import { periodSoFar, type AgainstUsual } from '@/lib/usual-spending';
import {
  ExcludedNote,
  LoadError,
  Note,
  RangeSheet,
  RefreshAlert,
  ReportPage,
  SegmentedSwitch,
  SummaryView,
  TotalsSkeleton,
  type SavingsMonth,
  type Marks,
} from './view.tsx';
import { RangeHeader, RangeHeaderSkeleton } from './stepper.tsx';
import {
  CategorySplit,
  SizeSplit,
  splitOptions,
  TagSplit,
  type SpendingSplit,
} from './spending-split.tsx';

/** The 6 months that end with `range`, or null when `range` is not one month. */
function lastSixMonths(range: ReportRange, monthStart: number): ReportRange[] | null {
  const month = monthCycle(range.start, monthStart);
  if (month.start !== range.start || month.end !== range.end) return null;
  return [5, 4, 3, 2, 1, 0].map((back) => monthCycle(range.start, monthStart, back));
}

function savingsOfMonths(
  rows: RangeSavings[],
  months: ReportRange[],
  currency: string,
  pageMonth: ReportRange,
): SavingsMonth[] {
  return months.map((month) => {
    const row = rows.find((item) => item.start === month.start && item.currencyCode === currency);
    return {
      name: shortMonthName(month),
      incomeMinor: row?.incomeMinor ?? 0,
      expenseMinor: row?.expenseMinor ?? 0,
      isPageMonth: month.start === pageMonth.start,
    };
  });
}

type TotalsRequest = { range: ReportRange; accountId: number | undefined; currency: string };
const requestKey = ({ range, accountId, currency }: TotalsRequest) =>
  `${range.start}-${range.end}-${accountId ?? 'all'}-${currency}`;

/**
 * ▲ for each Category that is already above its usual full month, when the range is the
 * current month. Totals do not wait for them.
 */
function useMarks(request: TotalsRequest, settings: RangeSettings, today: number): Marks | null {
  const current = matchingShortcut(request.range, today, settings) === 'month';
  const { data } = useQuery({
    ...trendQuery(request.accountId ?? null, 'month', settings.monthStart, today),
    enabled: current,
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
  split,
  onSplit,
}: {
  request: TotalsRequest;
  settings: RangeSettings;
  today: number;
  muted: boolean;
  split: SpendingSplit;
  onSplit: (split: SpendingSplit) => void;
}) {
  const { range, accountId, currency } = request;
  const months = lastSixMonths(range, settings.monthStart);
  const [report, entries, savings] = useSuspenseQueries({
    queries: [
      rangeReportQuery(range, accountId),
      spendingEntriesQuery(range, accountId),
      savingsQuery(months ?? [], accountId),
    ],
  });
  const reads = months ? [report, entries, savings] : [report, entries];
  const totals = currencyTotals(report.data, currency);
  const failed = reads.filter((read) => read.error && !read.isFetching);
  const marks = useMarks(request, settings, today);
  const splitViews: Record<SpendingSplit, ReactNode> = {
    category: (
      <CategorySplit
        totals={totals}
        marks={marks}
        onOpenTransactions={(categoryId) =>
          router.push(transactionsHref(categoryId, range, accountId))
        }
      />
    ),
    tag: <TagSplit entries={entries.data} currency={currency} />,
    size: <SizeSplit entries={entries.data} currency={currency} />,
  };
  return (
    <>
      {failed.length > 0 && (
        <RefreshAlert
          message="Could not refresh the report."
          retry={() => failed.forEach((read) => void read.refetch())}
        />
      )}
      <SummaryView
        totals={totals}
        savingsMonths={months && savingsOfMonths(savings.data, months, currency, range)}
        muted={muted}
      >
        <SegmentedSwitch options={splitOptions} selected={split} onSelect={onSplit} />
        {splitViews[split]}
      </SummaryView>
    </>
  );
}

function SummaryBody({ reset, today }: { reset: () => void; today: number }) {
  const client = useQueryClient();
  const [{ data: accounts, error, isFetching, refetch }, { data: savedSettings }] =
    useSuspenseQueries({
      queries: [managedAccountsQuery(), reportSettingsQuery()],
    });
  const [fiscalStart, showFiscalStart] = useOptimistic(savedSettings.fiscalStart);
  const [savingFiscalStart, startFiscalSave] = useTransition();
  const saveFiscal = useMutation({
    mutationFn: saveFiscalStart,
    onSuccess: () => client.invalidateQueries(reportSettingsQuery()),
  });
  const settings = { ...savedSettings, fiscalStart };
  const { start } = useLocalSearchParams<{ start?: string }>();
  const [range, setRange] = useState(() => {
    const day = parseRouteId(start);
    return day === undefined
      ? shortcutRange('month', today, settings)
      : monthCycle(Math.min(day, today), settings.monthStart);
  });
  const [selected, setSelected] = useState<number>();
  const [chosenCurrency, setChosenCurrency] = useState<string>();
  const [sheet, setSheet] = useState<'range' | 'scope' | null>(null);
  const [split, setSplit] = useState<SpendingSplit>('category');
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
  const changeFiscalStart = (month: number) =>
    startFiscalSave(async () => {
      showFiscalStart(month);
      // On an error, the saved month shows again when the transition ends.
      await saveFiscal.mutateAsync(month).catch(() => undefined);
    });
  let sheetContent: ReactNode = null;
  if (sheet === 'range')
    sheetContent = (
      <RangeSheet
        range={range}
        today={today}
        settings={settings}
        onChange={change}
        onFiscalStart={changeFiscalStart}
        savingFiscalStart={savingFiscalStart}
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
      title="Month summary"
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
            split={split}
            onSplit={setSplit}
          />
        </QueryBoundary>
      )}
      <ExcludedNote />
    </ReportPage>
  );
}

function SummarySkeleton() {
  return (
    <ReportPage title="Month summary">
      <RangeHeaderSkeleton />
      <TotalsSkeleton />
    </ReportPage>
  );
}

function SummaryLoadError({ retry }: { retry: () => void }) {
  return (
    <ReportPage title="Month summary">
      <LoadError message="Could not load accounts." retry={retry} />
    </ReportPage>
  );
}

export function SummaryScreen() {
  const today = epochDay(useDeferredValue(use(QueryTimeContext)));
  return (
    <QueryErrorResetBoundary>
      {({ reset }) => (
        <QueryBoundary
          reset={reset}
          pending={<SummarySkeleton />}
          error={(retry) => <SummaryLoadError retry={retry} />}
        >
          <SummaryBody reset={reset} today={today} />
        </QueryBoundary>
      )}
    </QueryErrorResetBoundary>
  );
}
