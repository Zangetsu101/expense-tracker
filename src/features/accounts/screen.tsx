import { use, useDeferredValue, useState, useTransition } from 'react';
import { useQuery, useSuspenseQuery } from '@tanstack/react-query';
import { router, Stack } from 'expo-router';
import { DisplayRateSheet } from '@/components/display-rate-sheet';
import { QueryBoundary } from '@/components/query-error-boundary';
import {
  archiveAccount,
  restoreAccount,
  setFavoriteAccount,
  type ManagedAccount,
} from '@/lib/accounts';
import { byMainCurrency, mainCurrencyOf } from '@/lib/currency';
import { epochDay } from '@/lib/database';
import { QueryTimeContext } from '@/lib/query-time';
import { LendingCard } from '@/features/lending/overview-screen';
import { useAccountSheet } from './account-editor';
import { accountsOverviewQuery } from './queries.ts';
import {
  AccountActionsSheet,
  AccountsError,
  AccountsHero,
  AccountsLayout,
  AccountsSkeleton,
  ArchiveConfirmSheet,
  ArchivedAccountSheet,
  ArchivedAccountsSection,
  CashAndBanksSection,
  CreditCardsSection,
  EmptyActiveAccounts,
  HeaderAddButton,
  InvestmentGroup,
  RefreshAlert,
} from './view.tsx';

type ActiveSheet =
  | { kind: 'actions'; account: ManagedAccount }
  | { kind: 'confirmArchive'; account: ManagedAccount }
  | { kind: 'archived'; account: ManagedAccount }
  | { kind: 'displayRate' }
  | null;

function AccountsActiveContent({
  today,
  pending,
  onAdd,
  onSelect,
  onOpenDisplayRate,
}: {
  today: number;
  pending: boolean;
  onAdd: () => void;
  onSelect: (account: ManagedAccount) => void;
  onOpenDisplayRate: () => void;
}) {
  const { data, error, isFetching, refetch } = useSuspenseQuery(accountsOverviewQuery(today));
  const activeAccounts = data.accounts.filter((account) => !account.archived);
  const hasArchived = data.accounts.some((account) => !!account.archived);
  const disabled = pending || isFetching;
  return (
    <>
      {!!error && !isFetching && <RefreshAlert retry={() => void refetch()} />}
      {activeAccounts.length === 0 ? (
        <EmptyActiveAccounts hasArchived={hasArchived} disabled={disabled} onAdd={onAdd} />
      ) : (
        <>
          <AccountsHero overview={data} onOpenDisplayRate={onOpenDisplayRate} />
          <CashAndBanksSection overview={data} disabled={disabled} onSelect={onSelect} />
          <CreditCardsSection overview={data} disabled={disabled} onSelect={onSelect} />
          <InvestmentGroup overview={data} />
        </>
      )}
    </>
  );
}

export default function AccountsScreen() {
  const today = useDeferredValue(epochDay(use(QueryTimeContext)));
  const overview = useQuery({ ...accountsOverviewQuery(today), enabled: false });
  const accounts = overview.data?.accounts ?? [];
  const accountSheet = useAccountSheet(accounts);
  const [activeSheet, setActiveSheet] = useState<ActiveSheet>(null);
  const [actionPending, startAction] = useTransition();
  const [actionError, setActionError] = useState<string>();
  const pending = actionPending || accountSheet.pending;

  function runAction(work: () => Promise<void>) {
    if (pending) return;
    setActionError(undefined);
    startAction(async () => {
      try {
        await work();
        setActiveSheet(null);
      } catch (error) {
        setActionError(String(error));
      }
    });
  }

  function openActions(account: ManagedAccount) {
    setActionError(undefined);
    setActiveSheet({ kind: 'actions', account });
  }

  function openArchived(account: ManagedAccount) {
    setActionError(undefined);
    setActiveSheet({ kind: 'archived', account });
  }

  const sheetNode = (() => {
    if (accountSheet.sheet) return accountSheet.sheet;
    if (!activeSheet) return null;
    if (activeSheet.kind === 'displayRate') {
      const active = accounts.filter((account) => !account.archived);
      const mainCurrency = mainCurrencyOf(active);
      const currencies = [...new Set(active.map((account) => account.currencyCode))].sort(
        byMainCurrency(mainCurrency),
      );
      return (
        <DisplayRateSheet
          currencies={currencies}
          mainCurrency={mainCurrency}
          rate={overview.data?.rate ?? null}
          onClose={() => setActiveSheet(null)}
        />
      );
    }
    const { account } = activeSheet;
    const balance = overview.data?.balances.get(account.id) ?? 0;
    const bill = overview.data?.bills.find((item) => item.accountId === account.id);

    if (activeSheet.kind === 'actions') {
      return (
        <AccountActionsSheet
          account={account}
          balance={balance}
          bill={bill}
          pending={pending}
          error={actionError}
          onViewTransactions={() => {
            setActiveSheet(null);
            router.push({ pathname: '/transactions', params: { accountId: String(account.id) } });
          }}
          onSettleBill={
            account.card && (bill?.billMinor ?? 0) > 0
              ? () => {
                  setActiveSheet(null);
                  router.push({
                    pathname: '/quick-add',
                    params: {
                      mode: 'TRANSFER',
                      toId: String(account.id),
                      ...(account.card?.parentAccountId != null && {
                        accountId: String(account.card.parentAccountId),
                      }),
                    },
                  });
                }
              : undefined
          }
          onFavorite={() => runAction(() => setFavoriteAccount(account.id))}
          onEdit={() => {
            setActiveSheet(null);
            accountSheet.edit(account);
          }}
          onArchive={() => {
            setActionError(undefined);
            setActiveSheet({ kind: 'confirmArchive', account });
          }}
          onClose={() => setActiveSheet(null)}
        />
      );
    }

    if (activeSheet.kind === 'confirmArchive') {
      const dependentCards = accounts
        .filter((item) => !item.archived && item.card?.parentAccountId === account.id)
        .map((item) => item.name);
      return (
        <ArchiveConfirmSheet
          account={account}
          balance={balance}
          dependentCards={dependentCards}
          pending={pending}
          error={actionError}
          onConfirm={() => runAction(() => archiveAccount(account.id))}
          onClose={() => setActiveSheet(null)}
        />
      );
    }

    return (
      <ArchivedAccountSheet
        account={account}
        balance={balance}
        pending={pending}
        error={actionError}
        onRestore={() => runAction(() => restoreAccount(account.id))}
        onViewHistory={() => {
          setActiveSheet(null);
          if (account.isInvestment) {
            router.push({
              pathname: '/accounts/investment',
              params: { accountId: String(account.id) },
            });
          } else {
            router.push({ pathname: '/transactions', params: { accountId: String(account.id) } });
          }
        }}
        onClose={() => setActiveSheet(null)}
      />
    );
  })();

  return (
    <>
      <Stack.Screen
        options={{
          title: 'Accounts',
          headerRight: () => <HeaderAddButton disabled={pending} onPress={accountSheet.add} />,
        }}
      />
      <AccountsLayout sheet={sheetNode}>
        <QueryBoundary
          resetKey={String(today)}
          pending={<AccountsSkeleton />}
          error={(retry) => <AccountsError retry={retry} />}
        >
          <AccountsActiveContent
            key={today}
            today={today}
            pending={pending}
            onAdd={accountSheet.add}
            onSelect={openActions}
            onOpenDisplayRate={() => setActiveSheet({ kind: 'displayRate' })}
          />
        </QueryBoundary>
        <LendingCard />
        {overview.data && (
          <ArchivedAccountsSection
            overview={overview.data}
            disabled={pending || overview.isFetching}
            onSelect={openArchived}
          />
        )}
      </AccountsLayout>
    </>
  );
}
