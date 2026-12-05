import { use, useDeferredValue, useState, useTransition, type ReactNode } from 'react';
import { useQuery, useSuspenseQuery } from '@tanstack/react-query';
import { router, Stack } from 'expo-router';
import { DisplayRateSheet } from '@/components/display-rate-sheet';
import { QueryBoundary } from '@/components/query-error-boundary';
import {
  archiveAccount,
  deleteAccount,
  restoreAccount,
  setFavoriteAccount,
  type ManagedAccount,
} from '@/lib/accounts';
import { isActiveAccount, type ActiveAccount } from '@/lib/account-archive';
import { isCreditCardAccount } from '@/lib/account-kind';
import { activeCurrencySummary } from '@/lib/currency';
import { epochDay } from '@/lib/database';
import { QueryTimeContext } from '@/lib/query-time';
import { LendingCard } from '@/features/lending/overview-screen';
import { useAccountSheet } from './account-editor';
import { accountsOverviewQuery, type AccountsOverview } from './queries.ts';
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
  DeleteConfirmSheet,
  EmptyActiveAccounts,
  HeaderAddButton,
  InvestmentGroup,
  RefreshAlert,
} from './view.tsx';

type ActiveSheet =
  | { kind: 'actions'; account: ActiveAccount<ManagedAccount> }
  | { kind: 'confirmArchive'; account: ManagedAccount }
  | { kind: 'confirmDelete'; account: ManagedAccount }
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
  onSelect: (account: ActiveAccount<ManagedAccount>) => void;
  onOpenDisplayRate: () => void;
}) {
  const { data, error, isFetching, refetch } = useSuspenseQuery(accountsOverviewQuery(today));
  const activeAccounts = data.accounts.filter(isActiveAccount);
  const hasArchived = data.accounts.some((account) => account.archived);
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

function AccountsSheetHost({
  editorSheet,
  activeSheet,
  overview,
  pending,
  error,
  onRunAction,
  onEdit,
  onChangeSheet,
}: {
  editorSheet: ReactNode;
  activeSheet: ActiveSheet;
  overview?: AccountsOverview;
  pending: boolean;
  error?: string;
  onRunAction: (action: () => Promise<void>) => void;
  onEdit: (account: ManagedAccount) => void;
  onChangeSheet: (sheet: ActiveSheet) => void;
}) {
  if (editorSheet) return editorSheet;
  if (!activeSheet) return null;
  const accounts = overview?.accounts ?? [];
  if (activeSheet.kind === 'displayRate') {
    const { currencies, mainCurrency } = activeCurrencySummary(accounts);
    return (
      <DisplayRateSheet
        currencies={currencies}
        mainCurrency={mainCurrency}
        rate={overview?.rate ?? null}
        onClose={() => onChangeSheet(null)}
      />
    );
  }

  const { account } = activeSheet;
  const balance = overview?.balances.get(account.id) ?? 0;
  const bill = overview?.bills.find((item) => item.accountId === account.id);

  if (activeSheet.kind === 'actions') {
    return (
      <AccountActionsSheet
        account={activeSheet.account}
        balance={balance}
        bill={bill}
        pending={pending}
        error={error}
        onViewTransactions={() => {
          onChangeSheet(null);
          router.push({ pathname: '/transactions', params: { accountId: String(account.id) } });
        }}
        onSettleBill={
          account.kind === 'CREDIT_CARD' && (bill?.billMinor ?? 0) > 0
            ? () => {
                onChangeSheet(null);
                router.push({
                  pathname: '/quick-add',
                  params: {
                    mode: 'TRANSFER',
                    toId: String(account.id),
                    ...(account.card.parentAccountId != null && {
                      accountId: String(account.card.parentAccountId),
                    }),
                  },
                });
              }
            : undefined
        }
        onFavorite={() => onRunAction(() => setFavoriteAccount(account.id))}
        onEdit={() => {
          onChangeSheet(null);
          onEdit(account);
        }}
        onArchive={() => onChangeSheet({ kind: 'confirmArchive', account })}
        onDelete={
          account.isDeletable ? () => onChangeSheet({ kind: 'confirmDelete', account }) : undefined
        }
        onClose={() => onChangeSheet(null)}
      />
    );
  }

  if (activeSheet.kind === 'confirmArchive' || activeSheet.kind === 'confirmDelete') {
    const dependentCards = accounts
      .filter(isActiveAccount)
      .filter(isCreditCardAccount)
      .filter((item) => item.card.parentAccountId === account.id)
      .map((item) => item.name);
    if (activeSheet.kind === 'confirmDelete') {
      return (
        <DeleteConfirmSheet
          account={account}
          dependentCards={dependentCards}
          pending={pending}
          error={error}
          onConfirm={() => onRunAction(() => deleteAccount(account.id))}
          onClose={() => onChangeSheet(null)}
        />
      );
    }
    return (
      <ArchiveConfirmSheet
        account={account}
        balance={balance}
        dependentCards={dependentCards}
        pending={pending}
        error={error}
        onConfirm={() => onRunAction(() => archiveAccount(account.id))}
        onClose={() => onChangeSheet(null)}
      />
    );
  }

  return (
    <ArchivedAccountSheet
      account={account}
      balance={balance}
      pending={pending}
      error={error}
      onRestore={() => onRunAction(() => restoreAccount(account.id))}
      onViewHistory={() => {
        onChangeSheet(null);
        if (account.kind === 'INVESTMENT') {
          router.push({
            pathname: '/accounts/investment',
            params: { accountId: String(account.id) },
          });
        } else {
          router.push({ pathname: '/transactions', params: { accountId: String(account.id) } });
        }
      }}
      onDelete={
        account.isDeletable ? () => onChangeSheet({ kind: 'confirmDelete', account }) : undefined
      }
      onClose={() => onChangeSheet(null)}
    />
  );
}

export default function AccountsScreen() {
  const today = useDeferredValue(epochDay(use(QueryTimeContext)));
  const overview = useQuery({ ...accountsOverviewQuery(today), enabled: false });
  const accountSheet = useAccountSheet(overview.data?.accounts ?? []);
  const [activeSheet, setActiveSheet] = useState<ActiveSheet>(null);
  const [actionPending, startAction] = useTransition();
  const [actionError, setActionError] = useState<string>();
  const pending = actionPending || accountSheet.pending;

  function changeSheet(next: ActiveSheet) {
    setActionError(undefined);
    setActiveSheet(next);
  }

  function runAction(action: () => Promise<void>) {
    if (pending) return;
    setActionError(undefined);
    startAction(async () => {
      try {
        await action();
        setActiveSheet(null);
      } catch (error) {
        setActionError(String(error));
      }
    });
  }

  return (
    <>
      <Stack.Screen
        options={{
          title: 'Accounts',
          headerRight: () => <HeaderAddButton disabled={pending} onPress={accountSheet.add} />,
        }}
      />
      <AccountsLayout
        sheet={
          <AccountsSheetHost
            editorSheet={accountSheet.sheet}
            activeSheet={activeSheet}
            overview={overview.data}
            pending={pending}
            error={actionError}
            onRunAction={runAction}
            onEdit={accountSheet.edit}
            onChangeSheet={changeSheet}
          />
        }
      >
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
            onSelect={(account) => changeSheet({ kind: 'actions', account })}
            onOpenDisplayRate={() => changeSheet({ kind: 'displayRate' })}
          />
        </QueryBoundary>
        <LendingCard />
        {overview.data && (
          <ArchivedAccountsSection
            overview={overview.data}
            disabled={pending || overview.isFetching}
            onSelect={(account) => changeSheet({ kind: 'archived', account })}
          />
        )}
      </AccountsLayout>
    </>
  );
}
