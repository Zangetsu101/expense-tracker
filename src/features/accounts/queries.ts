import { isInvestmentAccount } from '@/lib/account-kind';
import { creditCardBills } from '@/lib/credit-cards';
import { queryOptions } from '@tanstack/react-query';
import { listManagedAccounts } from '@/lib/accounts';
import { getDisplayRate } from '@/lib/display-rate-store';
import { investmentBalances } from '@/lib/investments';
import { accountBalances } from '@/lib/reports';

async function readAccountsOverview(today: number) {
  const accountsRead = listManagedAccounts().then(async (accounts) => {
    const investments = accounts.some(isInvestmentAccount) ? await investmentBalances(today) : [];
    return { accounts, investments };
  });
  const [{ accounts, investments }, totals, bills, rate] = await Promise.all([
    accountsRead,
    accountBalances(today),
    creditCardBills(today),
    getDisplayRate(),
  ]);
  const balances = new Map(totals.map((row) => [row.id, row.balanceMinor]));
  if (accounts.some((account) => !balances.has(account.id)))
    throw new Error('Account balances unavailable.');
  return { accounts, balances, bills, investments, rate };
}

export type AccountsOverview = Awaited<ReturnType<typeof readAccountsOverview>>;

export function accountsOverviewQuery(today: number) {
  return queryOptions({
    queryKey: ['accounts', 'overview', today],
    queryFn: () => readAccountsOverview(today),
  });
}
