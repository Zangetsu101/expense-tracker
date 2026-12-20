import { useDeferredValue, useState } from 'react';
import type { ManagedAccount } from '@/lib/accounts';
import { defaultCurrencyCode, mainCurrencyOf } from '@/lib/currency';
import { scopeCurrencies } from '@/lib/report-presentation';
import type { ReportRange } from './range.ts';

/** The range, the Account and the Currency that a Reports page shows. */
export type ScopeRequest = { range: ReportRange; accountId: number | undefined; currency: string };

const requestKey = ({ range, accountId, currency }: ScopeRequest) =>
  `${range.start}-${range.end}-${accountId ?? 'all'}-${currency}`;

/**
 * The scope of a Reports page, and the deferred copy that its content shows. The page starts
 * with the Account and the Currency of `initial`. The Currency is the chosen one when the
 * Accounts have it, or else the first Currency of the Accounts. `muted` is true while the
 * content still shows the old scope.
 */
export function useReportScope(
  accounts: ManagedAccount[],
  range: ReportRange,
  initial: { accountId?: number; currency?: string } = {},
) {
  const [selected, selectAccount] = useState(initial.accountId);
  const [chosenCurrency, chooseCurrency] = useState(initial.currency);
  const account = accounts.find((item) => item.id === selected);
  const accountId = account?.id;
  const currencies = scopeCurrencies(accounts, accountId, mainCurrencyOf(accounts));
  const currency =
    chosenCurrency && currencies.includes(chosenCurrency)
      ? chosenCurrency
      : (currencies[0] ?? defaultCurrencyCode);
  const request = { range, accountId, currency };
  // Each part keeps its identity, so the deferred render ends when the new content is ready.
  const deferred = {
    range: useDeferredValue(range),
    accountId: useDeferredValue(accountId),
    currency: useDeferredValue(currency),
  };
  const key = requestKey(deferred);
  return {
    selectAccount,
    chooseCurrency,
    account,
    currencies,
    request,
    deferred,
    deferredAccount: accounts.find((item) => item.id === deferred.accountId),
    key,
    muted: key !== requestKey(request),
  };
}
