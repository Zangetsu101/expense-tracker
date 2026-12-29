import { queryOptions } from '@tanstack/react-query';
import { cardHistory } from '@/lib/credit-cards';
import { listAccounts } from '@/lib/database';

export function accountsQuery() {
  return queryOptions({
    queryKey: ['accounts', 'list'],
    queryFn: () => listAccounts(),
  });
}

export function allAccountsQuery() {
  return queryOptions({
    queryKey: ['accounts', 'list', 'all'],
    queryFn: () => listAccounts({ includeArchived: true }),
  });
}

export function cardHistoryQuery(accountId: number, today: number) {
  return queryOptions({
    queryKey: ['accounts', 'card-history', accountId, today],
    queryFn: () => cardHistory(accountId, today),
  });
}
