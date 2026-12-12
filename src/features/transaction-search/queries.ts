import { infiniteQueryOptions, queryOptions } from '@tanstack/react-query';
import { database } from '@/lib/database';
import {
  PAGE_SIZE,
  searchTotals,
  searchTransactions,
  type SearchFilters,
} from '@/lib/transaction-search';

const searchKey = ['transaction-search'] as const;

export function searchResultsQuery(filters: SearchFilters) {
  return infiniteQueryOptions({
    queryKey: [...searchKey, 'results', filters],
    queryFn: ({ pageParam }) => searchTransactions(filters, pageParam),
    initialPageParam: 0,
    getNextPageParam: (last, pages) =>
      last.length === PAGE_SIZE ? pages.reduce((count, page) => count + page.length, 0) : undefined,
  });
}

/** The count and sums of all the results, for the count bar of a tag filter. */
export function searchTotalsQuery(filters: SearchFilters) {
  return queryOptions({
    queryKey: [...searchKey, 'totals', filters],
    queryFn: async () => searchTotals(await database(), filters),
  });
}
