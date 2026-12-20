import { queryOptions } from '@tanstack/react-query';
import { database } from '@/lib/database';
import { readTagCounts } from '@/lib/tag-store';

/** Every tag with the count of its Transactions, the most used first. */
export function tagCountsQuery() {
  return queryOptions({
    queryKey: ['tags', 'counts'],
    staleTime: Infinity,
    queryFn: async () => readTagCounts(await database()),
  });
}
