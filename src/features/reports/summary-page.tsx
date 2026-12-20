import { useOptimistic, useState, useTransition, type ReactNode } from 'react';
import { useToday } from './today.ts';
import {
  QueryErrorResetBoundary,
  useMutation,
  useQuery,
  useQueryClient,
  useSuspenseQueries,
} from '@tanstack/react-query';
import { router, useLocalSearchParams } from 'expo-router';
import { AccountTitle } from '@/components/account-sheet';
import { QueryBoundary } from '@/components/query-error-boundary';
import { parseRouteId } from '@/lib/account-selection';
import { monthCycle, shortMonthName } from '@/lib/periods';
import { currencyTotals, isAboveUsual } from '@/lib/report-presentation';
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
import { againstUsualUpTo, type AgainstUsual } from '@/lib/usual-spending';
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
import { useReportScope, type ScopeRequest } from './report-scope.ts';
import { ScopeCurrencySwitch, ScopeSheet } from './scope-sheet.tsx';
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

/**
 * ▲ for each Category that is already above its usual full month, when the range is the
 * current month. Totals do not wait for them.
 */
function useMarks(request: ScopeRequest, settings: RangeSettings, today: number): Marks | null {
  const current = matchingShortcut(request.range, today, settings) === 'month';
  const { data } = useQuery({
    ...trendQuery(request.accountId ?? null, 'month', settings.monthStart, today),
    enabled: current,
  });
  if (!current || !data) return null;
  const soFar = againstUsualUpTo(data.rows, data.periods, today, request.currency);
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
  request: ScopeRequest;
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
  const [sheet, setSheet] = useState<'range' | 'scope' | null>(null);
  const [split, setSplit] = useState<SpendingSplit>('category');
  const scope = useReportScope(accounts, range);
  const { account, currencies, request, deferred, key, muted } = scope;
  const { accountId, currency } = request;
  const title = rangeTitle(range, today, settings);
  const change = (next: ReportRange) => {
    reset();
    setRange(next);
  };
  const selectAccount = (id: number | undefined) => {
    reset();
    scope.selectAccount(id);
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
      <ScopeSheet
        accounts={accounts}
        accountId={accountId}
        onSelect={selectAccount}
        onDismiss={() => setSheet(null)}
      />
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
      <ScopeCurrencySwitch
        currencies={currencies}
        currency={currency}
        onSelect={(code) => {
          reset();
          scope.chooseCurrency(code);
        }}
      />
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
            muted={muted}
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
  const today = useToday();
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
