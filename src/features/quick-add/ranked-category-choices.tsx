import { useDeferredValue, useMemo, type ComponentProps } from 'react';
import { useSuspenseQuery } from '@tanstack/react-query';
import type { Account } from '@/lib/database';
import type { CategoryType } from '@/lib/categories';
import { rankCategoryIds } from '@/lib/category-prediction';
import { QuickSelectCategory } from '@/components/quick-select-category';
import { QueryBoundary } from '@/components/query-error-boundary';
import { categoryEvidenceQuery } from './queries.ts';

/** The Category type, Account and day that past Transactions are compared with. */
export type CategoryScope = { type: CategoryType; account: Account | undefined; day: number };

type Props = { scope: CategoryScope; amountMinor: number | undefined } & Omit<
  ComponentProps<typeof QuickSelectCategory>,
  'orderedIds'
>;

/**
 * Category choices that put the Categories of similar past amounts first.
 * While the history loads, or if it fails to load, the choices keep their usual order.
 */
export function RankedCategoryChoices(props: Props) {
  const { scope: _scope, amountMinor: _amountMinor, ...choices } = props;
  const unranked = <QuickSelectCategory {...choices} />;
  return (
    <QueryBoundary pending={unranked} error={() => unranked}>
      <RankedChoices {...props} />
    </QueryBoundary>
  );
}

function RankedChoices({ scope: { type, account, day }, amountMinor, ...props }: Props) {
  // Keep the current order while the history of a new Currency loads.
  const currency = useDeferredValue(account?.currencyCode ?? '');
  const { data: history } = useSuspenseQuery(categoryEvidenceQuery(type, currency));
  const { categories } = props;
  const orderedIds = useMemo(() => {
    if (!account || !amountMinor) return undefined;
    const ids = categories.map((category) => category.id);
    return rankCategoryIds(ids, history, amountMinor, account.id, day);
  }, [categories, history, account, amountMinor, day]);
  return <QuickSelectCategory {...props} orderedIds={orderedIds} />;
}
