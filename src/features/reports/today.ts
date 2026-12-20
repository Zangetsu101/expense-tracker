import { use, useDeferredValue } from 'react';
import { epochDay } from '@/lib/database';
import { QueryTimeContext } from '@/lib/query-time';

/**
 * Today as an epoch day. A new day reaches the page as a deferred value, so the page keeps the
 * old day until the reads of the new day are ready.
 */
export function useToday() {
  return epochDay(useDeferredValue(use(QueryTimeContext)));
}
