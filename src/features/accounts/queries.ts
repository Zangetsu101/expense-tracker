import { queryOptions } from '@tanstack/react-query';
import { isActiveAccount, type ActiveAccount } from '@/lib/account-archive';
import {
  isInvestmentAccount,
  type CreditCardAccount,
  type InvestmentAccount,
  type LiquidAccount,
} from '@/lib/account-kind';
import { listManagedAccounts, type ManagedAccount } from '@/lib/accounts';
import { creditCardBills, type CardBill } from '@/lib/credit-cards';
import { getDisplayRate } from '@/lib/display-rate-store';
import { investmentBalances, type InvestmentBalance } from '@/lib/investments';
import { accountBalances } from '@/lib/reports';

export type LiquidItem = ManagedAccount & LiquidAccount & { balanceMinor: number };
export type CardItem = ManagedAccount &
  CreditCardAccount & { balanceMinor: number; bill: CardBill };
export type InvestmentItem = ManagedAccount &
  InvestmentAccount & {
    balanceMinor: number;
    metrics: Omit<InvestmentBalance, 'id' | 'currencyCode'>;
  };
export type OverviewAccount = LiquidItem | CardItem | InvestmentItem;

export async function readAccountsOverview(today: number) {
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

  const balancesById = new Map(totals.map((row) => [row.id, row.balanceMinor]));
  const billsById = new Map(bills.map((bill) => [bill.accountId, bill]));
  const investmentsById = new Map(investments.map((item) => [item.id, item]));

  const items: OverviewAccount[] = accounts.map((account) => {
    const balanceMinor = balancesById.get(account.id);
    if (balanceMinor === undefined) throw new Error('Account data unavailable.');
    if (account.kind === 'CREDIT_CARD') {
      const bill = billsById.get(account.id);
      if (!bill) throw new Error('Account data unavailable.');
      return { ...account, balanceMinor, bill };
    }
    if (account.kind === 'INVESTMENT') {
      const investment = investmentsById.get(account.id);
      if (!investment) throw new Error('Account data unavailable.');
      const { id: _id, currencyCode: _currencyCode, ...metrics } = investment;
      return { ...account, balanceMinor, metrics };
    }
    return { ...account, balanceMinor };
  });

  const active: ActiveAccount<OverviewAccount>[] = items.filter(isActiveAccount);
  const archived: OverviewAccount[] = items.filter((account) => account.archived);
  return { active, archived, rate };
}

export type AccountsOverview = Awaited<ReturnType<typeof readAccountsOverview>>;

export function accountsOverviewQuery(today: number) {
  return queryOptions({
    queryKey: ['accounts', 'overview', today],
    queryFn: () => readAccountsOverview(today),
  });
}
