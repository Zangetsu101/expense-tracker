import { useDeferredValue, useState, type ReactNode } from 'react';
import { RefreshNotice } from '@/components/refresh-notice';
import { EmptyState, ListEnd } from '@/components/transaction-list';
import {
  QueryErrorResetBoundary,
  useQuery,
  useSuspenseInfiniteQuery,
  useSuspenseQueries,
} from '@tanstack/react-query';
import { useLocalSearchParams } from 'expo-router';
import { QueryBoundary } from '@/components/query-error-boundary';
import { parseRouteId } from '@/lib/account-selection';
import { validDate, type SearchFilters } from '@/lib/transaction-search';
import { managedCategoriesQuery } from '@/features/categories';
import { allAccountsQuery } from '@/lib/account-queries';
import { searchResultsQuery } from './queries.ts';
import {
  AccountChoices,
  ActiveFilterChips,
  activeFilters,
  CategoryChoices,
  ClearAllLink,
  CountBar,
  CountText,
  countText,
  FilterModal,
  initialFilters,
  OptionsError,
  OptionsSkeleton,
  ResultsError,
  ResultsList,
  ResultsSkeleton,
  SearchHeader,
  SearchLayout,
} from './view.tsx';

type ClearFilter = (clear: Partial<SearchFilters>) => void;
type RouteFilters = {
  accountId?: string;
  query?: string;
  categoryId?: string;
  startDate?: string;
  endDate?: string;
  type?: string;
  reportSpending?: string;
};
const types = ['EXPENSE', 'INCOME', 'TRANSFER'] as const;

/** The filters that Home and the Reports pass. A value that is not valid is left out. */
function routeFilters(params: RouteFilters): SearchFilters {
  const { startDate = '', endDate = '' } = params;
  const dates = validDate(startDate) && validDate(endDate) && startDate <= endDate;
  return {
    ...initialFilters,
    query: params.query ?? '',
    accountId: parseRouteId(params.accountId) ?? null,
    categoryId: parseRouteId(params.categoryId) ?? null,
    type: types.find((type) => type === params.type) ?? 'ALL',
    ...(params.reportSpending === '1' && params.type === 'EXPENSE' ? { reportSpending: true } : {}),
    ...(dates ? { datePreset: 'CUSTOM' as const, startDate, endDate } : {}),
  };
}

function Results({
  filters,
  stale,
  filtered,
  onClearFilters,
  onClearSearch,
}: {
  filters: SearchFilters;
  stale: boolean;
  /** Filters apart from the search text are in use. */
  filtered: boolean;
  onClearFilters: () => void;
  onClearSearch: () => void;
}) {
  const {
    data,
    error,
    isFetching,
    isFetchNextPageError,
    isFetchingNextPage,
    hasNextPage,
    fetchNextPage,
    refetch,
  } = useSuspenseInfiniteQuery(searchResultsQuery(filters));
  const rows = data.pages.flat();
  const more = () => void fetchNextPage({ cancelRefetch: false });
  const moreFailed = isFetchNextPageError && !isFetching;
  let footer: ReactNode = null;
  if (rows.length === 0)
    footer = (
      <EmptyState
        title="No transactions match"
        body={filtered ? 'Try clearing a filter.' : 'Try another search.'}
        action={
          filtered
            ? { label: 'Clear filters', primary: false, onPress: onClearFilters }
            : { label: 'Show all transactions', primary: false, onPress: onClearSearch }
        }
      />
    );
  else if (hasNextPage || isFetchingNextPage || moreFailed)
    footer = (
      <ListEnd
        text={`Showing ${rows.length} loaded results`}
        action={hasNextPage ? 'Load more' : null}
        loading={isFetchingNextPage}
        failed={moreFailed ? 'Couldn’t load more results' : null}
        onAction={more}
      />
    );
  return (
    <ResultsList
      rows={rows}
      filters={filters}
      stale={stale}
      onEndReached={() => {
        if (hasNextPage && !error) more();
      }}
      header={
        <>
          <RefreshNotice
            failed={!!error && !isFetching && !isFetchNextPageError}
            onRetry={() => void refetch()}
            message="Couldn’t refresh results"
          />
          <CountBar>
            <CountText>{countText(rows, hasNextPage)}</CountText>
            {filtered && <ClearAllLink onPress={onClearFilters} />}
          </CountBar>
        </>
      }
      footer={footer}
    />
  );
}

function FilterOptionsSection(props: {
  draft: SearchFilters;
  changeDraft: (patch: Partial<SearchFilters>) => void;
  categoryQuery: string;
  onCategoryQuery: (query: string) => void;
}) {
  const [accounts, categories] = useSuspenseQueries({
    queries: [allAccountsQuery(), managedCategoriesQuery()],
  });
  return (
    <>
      <CategoryChoices
        categories={categories.data}
        draft={props.draft}
        changeDraft={props.changeDraft}
        query={props.categoryQuery}
        onQuery={props.onCategoryQuery}
      />
      <AccountChoices
        accounts={accounts.data}
        draft={props.draft}
        changeDraft={props.changeDraft}
      />
    </>
  );
}

function TransactionSearch({ reset }: { reset: () => void }) {
  const params = useLocalSearchParams<RouteFilters>();
  const [filters, setFilters] = useState(() => routeFilters(params));
  const [draft, setDraft] = useState(filters);
  const [open, setOpen] = useState(false);
  const [categoryQuery, setCategoryQuery] = useState('');
  // The chips show "Selected" until the options are ready. They need no fallback.
  const { data: accounts } = useQuery(allAccountsQuery());
  const { data: categories } = useQuery(managedCategoriesQuery());
  const deferred = useDeferredValue(filters);
  const filterKey = JSON.stringify(filters);
  const deferredKey = JSON.stringify(deferred);
  const updateFilters = (change: (current: SearchFilters) => SearchFilters) => {
    reset();
    setFilters(change);
  };
  const applyPatch = (old: SearchFilters, patch: Partial<SearchFilters>) => ({
    ...old,
    ...patch,
    ...(patch.type !== undefined && patch.type !== 'EXPENSE' ? { reportSpending: undefined } : {}),
  });
  const changeDraft = (patch: Partial<SearchFilters>) => setDraft((old) => applyPatch(old, patch));
  const clearFilter: ClearFilter = (clear) => updateFilters((old) => applyPatch(old, clear));
  const clearAll = () => updateFilters((old) => ({ ...initialFilters, query: old.query }));
  const active = activeFilters(filters, accounts, categories);
  return (
    <SearchLayout>
      <SearchHeader
        query={filters.query}
        filterCount={active.length}
        onQuery={(query) => updateFilters((old) => ({ ...old, query }))}
        onEditFilters={() => {
          setDraft({ ...filters });
          setCategoryQuery('');
          setOpen(true);
        }}
        chips={<ActiveFilterChips active={active} onClear={clearFilter} />}
      />
      <QueryBoundary
        reset={reset}
        resetKey={deferredKey}
        pending={<ResultsSkeleton />}
        error={(retry) => <ResultsError retry={retry} />}
      >
        <Results
          key={deferredKey}
          filters={deferred}
          stale={deferredKey !== filterKey}
          filtered={activeFilters(deferred).length > 0}
          onClearFilters={clearAll}
          onClearSearch={() => updateFilters((old) => ({ ...old, query: '' }))}
        />
      </QueryBoundary>
      <FilterModal
        open={open}
        draft={draft}
        changeDraft={changeDraft}
        options={
          <QueryBoundary
            pending={<OptionsSkeleton />}
            error={(retry) => <OptionsError retry={retry} />}
          >
            <FilterOptionsSection
              draft={draft}
              changeDraft={changeDraft}
              categoryQuery={categoryQuery}
              onCategoryQuery={setCategoryQuery}
            />
          </QueryBoundary>
        }
        onApply={() => {
          updateFilters((current) => ({
            ...draft,
            query: current.query,
            startDate: draft.datePreset === 'CUSTOM' ? draft.startDate : '',
            endDate: draft.datePreset === 'CUSTOM' ? draft.endDate : '',
            amount: draft.amountMode === 'ANY' ? '' : draft.amount,
            maximum: draft.amountMode === 'BETWEEN' ? draft.maximum : '',
          }));
          setOpen(false);
        }}
        onClearAll={() => {
          setDraft({ ...initialFilters, query: filters.query });
          setCategoryQuery('');
        }}
        onClose={() => setOpen(false)}
      />
    </SearchLayout>
  );
}

export default function TransactionSearchScreen() {
  return (
    <QueryErrorResetBoundary>
      {({ reset }) => <TransactionSearch reset={reset} />}
    </QueryErrorResetBoundary>
  );
}
