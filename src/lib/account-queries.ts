import { queryOptions } from '@tanstack/react-query';
import { listAccounts } from '@/lib/database';

/** The active Accounts. */
export function accountsQuery() {
  return queryOptions({ queryKey: ['accounts', 'list'], queryFn: () => listAccounts() });
}

/** All Accounts, with the archived Accounts. */
export function allAccountsQuery() {
  return queryOptions({
    queryKey: ['accounts', 'list', 'all'],
    queryFn: () => listAccounts({ includeArchived: true }),
  });
}
