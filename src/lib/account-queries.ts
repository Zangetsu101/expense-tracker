import { queryOptions } from '@tanstack/react-query';
import { listAccounts } from '@/lib/database';

export function accountsQuery() {
  return queryOptions({
    queryKey: ['accounts', 'list'],
    staleTime: Infinity,
    queryFn: () => listAccounts(),
  });
}

export function allAccountsQuery() {
  return queryOptions({
    queryKey: ['accounts', 'list', 'all'],
    queryFn: () => listAccounts({ includeArchived: true }),
  });
}
