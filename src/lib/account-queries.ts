import { queryOptions } from '@tanstack/react-query';
import { listAccounts } from '@/lib/database';

export function accountsQuery(options?: { includeArchived?: boolean }) {
  const includeArchived = Boolean(options?.includeArchived);
  return queryOptions({
    queryKey: includeArchived ? ['accounts', 'list', 'all'] : ['accounts', 'list'],
    queryFn: () => listAccounts(includeArchived ? { includeArchived: true } : undefined),
  });
}
