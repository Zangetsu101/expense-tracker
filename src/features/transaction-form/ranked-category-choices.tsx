import { useDeferredValue, useMemo, type ComponentProps } from 'react';
import { useSuspenseQuery } from '@tanstack/react-query';
import { rankCategoryIds } from '@/lib/category-prediction';
import { QuickSelectCategory } from '@/components/quick-select-category';
import { QueryBoundary } from '@/components/query-error-boundary';
import { categoryEvidenceQuery, type CategoryScope } from './queries.ts';

type Props = { amountMinor: number | undefined } & Omit<
  ComponentProps<typeof QuickSelectCategory>,
  'orderedIds'
>;

/**
 * Category choices that put the Categories of similar past amounts first. Without a scope,
 * while the history loads, or if the history fails to load, the choices keep their usual order.
 */
export function RankedCategoryChoices({
  scope,
  ...props
}: Props & { scope: CategoryScope | undefined }) {
  const { amountMinor: _amountMinor, ...choices } = props;
  const unranked = <QuickSelectCategory {...choices} />;
  if (!scope) return unranked;
  return (
    <QueryBoundary pending={unranked} error={() => unranked}>
      <RankedChoices scope={scope} {...props} />
    </QueryBoundary>
  );
}

function RankedChoices({ scope, amountMinor, ...props }: Props & { scope: CategoryScope }) {
  // React shows the order of the previous Account while the history of a new Account loads.
  const account = useDeferredValue(scope.account);
  const { data: history } = useSuspenseQuery(categoryEvidenceQuery({ type: scope.type, account }));
  const { categories } = props;
  const { day } = scope;
  const orderedIds = useMemo(() => {
    if (!amountMinor) return undefined;
    const ids = categories.map((category) => category.id);
    return rankCategoryIds(ids, history, amountMinor, account.id, day);
  }, [categories, history, account, amountMinor, day]);
  return <QuickSelectCategory {...props} orderedIds={orderedIds} />;
}
