import {
  useDeferredValue,
  useMemo,
  useRef,
  useState,
  type ReactElement,
  type ReactNode,
} from 'react';
import { ScrollView, Text, View, type SectionList } from 'react-native';
import { router } from 'expo-router';
import {
  useQueryErrorResetBoundary,
  useSuspenseInfiniteQuery,
  useQuery,
} from '@tanstack/react-query';
import { QueryBoundary } from '@/components/query-error-boundary';
import { epochDay } from '@/lib/database';
import { theme } from '@/theme';
import type { DeckAccount } from './deck.ts';
import {
  EmptyState,
  ListEnd,
  ListError,
  ListMessage,
  TransactionList,
  TransactionListSkeleton,
} from '@/components/transaction-list';
import { RefreshNotice } from '@/components/refresh-notice';
import { listGutter } from '@/components/transaction-row';
import {
  matchesSearch,
  searchSections,
  type ListItem,
  type ListSection,
} from '@/lib/transaction-list';
import { listSections, periodBack, type ListScope } from './list.ts';
import { useSavedRow, useSavedRowState, useScopedSearch } from './list-hooks.ts';
import { periodKey, type PeriodSetting } from './period.ts';
import { homeListQuery, homeSearchQuery } from './queries.ts';
import { Snackbar } from './view.tsx';
import { ActivitySearch } from './activity-search.tsx';

type ListInputs = {
  scope: ListScope;
  setting: PeriodSetting;
  now: Date;
  search: { text: string; allDates: boolean };
};

function listKey({ scope, setting, now }: Omit<ListInputs, 'search'>) {
  return JSON.stringify(homeListQuery(scope, setting, now).queryKey);
}

/** Defers the inputs of the Home list together so the old list keeps its filter while a new one loads. */
function useDeferredListInputs(inputs: ListInputs) {
  const key = JSON.stringify([listKey(inputs), inputs.search.text, inputs.search.allDates]);
  const [requested, setRequested] = useState({ key, value: inputs });
  if (requested.key !== key) setRequested({ key, value: inputs });
  const deferred = useDeferredValue(requested);
  return { deferred: deferred.value, stale: deferred.key !== requested.key };
}

type HomeActivityProps = {
  header: ReactElement;
  scope: ListScope;
  scopeName: string;
  setting: PeriodSetting;
  now: Date;
  accounts: DeckAccount[];
  onShowAccount: (accountId: number) => void;
  onAdd: () => void;
};

export function HomeActivity(props: HomeActivityProps) {
  const { reset } = useQueryErrorResetBoundary();
  const searchField = useScopedSearch(`${props.scope.accountId}:${periodKey(props.setting)}`);
  const { deferred, stale } = useDeferredListInputs({
    scope: props.scope,
    setting: props.setting,
    now: props.now,
    search: { text: searchField.text, allDates: searchField.allDates },
  });
  const savedState = useSavedRowState({
    accountId: props.scope.accountId,
    accounts: props.accounts,
    onShowAccount: props.onShowAccount,
    onShow: () => searchField.change(''),
  });
  const header = (
    <>
      {props.header}
      <ActivitySearch
        accountId={props.scope.accountId}
        setting={props.setting}
        now={props.now}
        value={searchField.text}
        onChange={searchField.change}
      />
    </>
  );
  return (
    <>
      <QueryBoundary
        reset={reset}
        resetKey={listKey(deferred)}
        pending={
          <ActivityFallback header={header}>
            <TransactionListSkeleton label="Loading activity" />
          </ActivityFallback>
        }
        error={(retry) => (
          <ActivityFallback header={header}>
            <ListError message="Couldn’t load account activity" retry={retry} />
          </ActivityFallback>
        )}
      >
        <ActivityResults
          header={props.header}
          scopeName={props.scopeName}
          onAdd={props.onAdd}
          inputs={deferred}
          stale={stale}
          searchField={searchField}
          savedState={savedState}
          searchHeader={header}
        />
      </QueryBoundary>
      {savedState.snack && <Snackbar text={savedState.snack.text} onShow={savedState.show} />}
    </>
  );
}

function ActivityFallback({ header, children }: { header: ReactNode; children: ReactNode }) {
  return (
    <ScrollView
      contentInsetAdjustmentBehavior="automatic"
      contentContainerStyle={{ paddingBottom: 100 }}
    >
      <View style={{ gap: 8 }}>{header}</View>
      {children}
    </ScrollView>
  );
}

function ActivityResults({
  header,
  scopeName,
  onAdd,
  inputs,
  stale,
  searchField,
  savedState,
  searchHeader,
}: Pick<HomeActivityProps, 'header' | 'scopeName' | 'onAdd'> & {
  inputs: ListInputs;
  stale: boolean;
  searchField: ReturnType<typeof useScopedSearch>;
  savedState: ReturnType<typeof useSavedRowState>;
  searchHeader: ReactElement;
}) {
  const { scope, setting, now } = inputs;
  const today = epochDay(now);
  const { accountId } = scope;
  const listRef = useRef<SectionList<ListItem, ListSection>>(null);
  // The query result is a new object on each render. Its fields are stable, so the list can skip
  // a render when they do not change.
  const {
    data: { pages },
    error,
    isFetching,
    hasNextPage,
    isFetchingNextPage,
    isFetchNextPageError,
    fetchNextPage,
    refetch,
  } = useSuspenseInfiniteQuery(homeListQuery(scope, setting, now));
  // The list renders every cell when `sections` is a new array. The React Compiler does not cache
  // `periods` and `sections` in this component, so `useMemo` does.
  const periods = useMemo(() => pages.flatMap((page) => page.periods), [pages]);
  const firstDay = pages[0].firstDay;
  const shownScope = pages[0].scope;
  const loadedFrom = periods.at(-1)?.period.start ?? today + 1;

  const { text: query, allDates } = inputs.search;
  const searching = query.trim() !== '';
  const allDatesSearch = useQuery({
    ...homeSearchQuery(accountId, query, now),
    enabled: searching && allDates,
  });
  const allDatesRows = searching && allDates ? allDatesSearch.data : undefined;
  const hasAny = firstDay !== null;
  const sections = useMemo((): ListSection[] => {
    if (!hasAny) return [];
    if (!searching) return listSections(periods, shownScope);
    const rangeRows = periods[0]?.rows.filter((row) => matchesSearch(row, query)) ?? [];
    return searchSections(allDatesRows ?? rangeRows);
  }, [hasAny, periods, searching, shownScope, query, allDatesRows]);
  const saved = useSavedRow({
    state: savedState,
    accountId,
    sections,
    loadedFrom,
    searching,
    paging: { ready: !stale, hasNextPage, isFetchingNextPage, isFetchNextPageError, fetchNextPage },
    listRef,
  });

  const nextStep = pages.at(-1)?.next ?? null;

  let footer: ReactNode = null;
  if (!hasAny)
    footer = (
      <EmptyState
        title={
          scope.face === 'pace' ? 'No transactions yet' : `No transactions in ${scopeName} yet`
        }
        body={
          scope.face === 'pace'
            ? 'Your spending and income show here, by day. Tap + to add the first one.'
            : null
        }
        action={{ label: 'Add a transaction', primary: true, onPress: onAdd }}
      />
    );
  else if (searching) {
    const empty = sections.length === 0;
    footer = allDatesRows ? (
      empty && <ListMessage text={`No transactions match “${query.trim()}”.`} />
    ) : (
      <>
        {empty && <ListMessage text={`No matches in ${periods[0].period.label}.`} />}
        <ListEnd
          text={`Showing matches in ${periods[0].period.label}.`}
          action="Search all dates"
          loading={allDates && allDatesSearch.isFetching}
          failed={allDates && allDatesSearch.isError ? 'Couldn’t search all dates' : null}
          onAction={() => (allDates ? void allDatesSearch.refetch() : searchField.widen())}
        />
      </>
    );
  } else {
    const next = nextStep === null ? null : periodBack(setting, today, nextStep).label;
    footer = (
      <ListEnd
        text={`Start of ${periods.at(-1)!.period.label}.${next === null ? ' This is the first Transaction.' : ''}`}
        action={next && `Show ${next}`}
        loading={isFetchingNextPage}
        failed={isFetchNextPageError ? `Couldn’t load ${next}` : null}
        onAction={() => void fetchNextPage()}
      />
    );
  }

  const resultCount = sections.reduce((count, section) => count + section.data.length, 0);
  return (
    <TransactionList
      ref={listRef}
      sections={sections}
      onViewableItemsChanged={saved.onViewableItemsChanged}
      onScrollToIndexFailed={saved.onScrollToIndexFailed}
      scope={shownScope}
      now={now}
      query={searching ? query : ''}
      stale={stale}
      slide={saved.slide}
      onOpen={(id) => router.push({ pathname: '/transaction/[id]', params: { id: String(id) } })}
      header={
        <>
          {hasAny ? searchHeader : header}
          <RefreshNotice
            failed={!!error && !isFetching && !isFetchNextPageError}
            onRetry={() => void refetch()}
            message="Couldn’t refresh account activity"
          />
          {hasAny && (
            <View style={{ paddingHorizontal: listGutter }}>
              {searching && resultCount > 0 && (
                <Text style={{ color: theme.colors.muted, fontSize: 13, paddingTop: 12 }}>
                  {resultCount} {resultCount === 1 ? 'result' : 'results'}
                </Text>
              )}
            </View>
          )}
        </>
      }
      footer={footer}
    />
  );
}
