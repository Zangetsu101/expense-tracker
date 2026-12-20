import { creditCardBills } from '@/lib/credit-cards';
import { queryOptions, useQueryClient, type QueryClient } from '@tanstack/react-query';
import type { Account } from '@/lib/database';
import { listCategoriesByRecentUse, type CategoryType } from '@/lib/categories';
import { listPeople, listLendingTotals, type Person } from '@/lib/lending';
import { listCategoryEvidence } from '@/lib/category-prediction-history';

const quickAddKey = ['quick-add'] as const;

export function cardBillsQuery(today: number) {
  return queryOptions({
    queryKey: ['accounts', 'bills', today],
    queryFn: () => creditCardBills(today),
  });
}

/** The Category type, Account and day that past Transactions are compared with. */
export type CategoryScope = { type: CategoryType; account: Account; day: number };

/** Past Transactions of the type in the Currency of the Account. */
export function categoryEvidenceQuery({ type, account }: Pick<CategoryScope, 'type' | 'account'>) {
  const currency = account.currencyCode;
  return queryOptions({
    queryKey: [...quickAddKey, 'category-evidence', type, currency],
    staleTime: Infinity,
    queryFn: () => listCategoryEvidence(type, currency),
  });
}

/**
 * Starts the read of past Transactions during render, like `usePrefetchQuery`, but only for a
 * scope. The Category ranking and the amount suggestions then wait for the same read.
 */
export function usePrefetchCategoryEvidence(scope: CategoryScope | undefined) {
  const client = useQueryClient();
  const options = scope && categoryEvidenceQuery(scope);
  if (options && !client.getQueryState(options.queryKey)) void client.prefetchQuery(options);
}

export function categoriesQuery(type: CategoryType) {
  return queryOptions({
    queryKey: [...quickAddKey, 'categories', type],
    staleTime: Infinity,
    queryFn: () => listCategoriesByRecentUse(type),
  });
}

export function peopleQuery() {
  return queryOptions({
    queryKey: [...quickAddKey, 'people'],
    queryFn: async () => {
      const [people, totals] = await Promise.all([listPeople(), listLendingTotals()]);
      return { people, totals };
    },
  });
}

/** SQLite gives a new row the next ID after the largest ID. */
export function nextPersonId(people: readonly Person[]): number {
  return Math.max(0, ...people.map(({ id }) => id)) + 1;
}

export function includeCreatedPerson(client: QueryClient, person: Person) {
  client.setQueryData(
    peopleQuery().queryKey,
    (data) =>
      data && {
        ...data,
        people: [...data.people.filter((item) => item.id !== person.id), person].sort((a, b) =>
          a.name.localeCompare(b.name),
        ),
      },
  );
}
