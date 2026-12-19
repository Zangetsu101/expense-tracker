import { use, useDeferredValue, useState, useTransition, type ReactNode } from 'react';
import { useQuery, useSuspenseQuery } from '@tanstack/react-query';
import { useScreenFocused } from '@/lib/screen-focus';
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
import { isCreditCardAccount, isInvestmentAccount, isLiquidAccount } from '@/lib/account-kind';
import { activeCurrencySummary } from '@/lib/currency';
import { epochDay } from '@/lib/database';
import { QueryTimeContext } from '@/lib/query-time';
import { LendingCard } from '@/features/lending/overview-screen';
import { useAccountSheet } from './account-editor';
import {
  accountsOverviewQuery,
  type AccountsOverview,
  type CardItem,
  type LiquidItem,
  type OverviewAccount,
} from './queries.ts';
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
  | { kind: 'actions'; account: LiquidItem | CardItem }
  | { kind: 'confirmArchive'; account: OverviewAccount }
  | { kind: 'confirmDelete'; account: OverviewAccount }
  | { kind: 'archived'; account: OverviewAccount }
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
  onSelect: (account: LiquidItem | CardItem) => void;
  onOpenDisplayRate: () => void;
}) {
  const focused = useScreenFocused();
  const { data, error, isFetching, refetch } = useSuspenseQuery({
    ...accountsOverviewQuery(today),
    subscribed: focused,
  });
  const liquid = data.active.filter(isLiquidAccount);
  const cards = data.active.filter(isCreditCardAccount);
  const investments = data.active.filter(isInvestmentAccount);
  const disabled = pending || isFetching;
  return (
    <>
      {!!error && !isFetching && <RefreshAlert retry={() => void refetch()} />}
      {data.active.length === 0 ? (
        <EmptyActiveAccounts
          hasArchived={data.archived.length > 0}
          disabled={disabled}
          onAdd={onAdd}
        />
      ) : (
        <>
          <AccountsHero
            active={data.active}
            liquid={liquid}
            cards={cards}
            investments={investments}
            rate={data.rate}
            onOpenDisplayRate={onOpenDisplayRate}
          />
          <CashAndBanksSection accounts={liquid} disabled={disabled} onSelect={onSelect} />
          <CreditCardsSection
            cards={cards}
            rate={data.rate}
            disabled={disabled}
            onSelect={onSelect}
          />
          <InvestmentGroup investments={investments} rate={data.rate} />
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
  if (activeSheet.kind === 'displayRate') {
    const { currencies, mainCurrency } = activeCurrencySummary(overview?.active ?? []);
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

  if (activeSheet.kind === 'actions') {
    const actionAccount = activeSheet.account;
    const settleCard =
      actionAccount.kind === 'CREDIT_CARD' && actionAccount.bill.billMinor > 0
        ? actionAccount
        : null;
    return (
      <AccountActionsSheet
        account={actionAccount}
        pending={pending}
        error={error}
        onViewTransactions={() => {
          onChangeSheet(null);
          router.push({
            pathname: '/transactions',
            params: { accountId: String(actionAccount.id) },
          });
        }}
        onSettleBill={
          settleCard
            ? () => {
                onChangeSheet(null);
                router.push({
                  pathname: '/quick-add',
                  params: {
                    mode: 'TRANSFER',
                    toId: String(settleCard.id),
                    ...(settleCard.card.parentAccountId != null && {
                      accountId: String(settleCard.card.parentAccountId),
                    }),
                  },
                });
              }
            : undefined
        }
        onFavorite={() => onRunAction(() => setFavoriteAccount(actionAccount.id))}
        onEdit={() => {
          onChangeSheet(null);
          onEdit(actionAccount);
        }}
        onArchive={() => onChangeSheet({ kind: 'confirmArchive', account: actionAccount })}
        onDelete={
          actionAccount.isDeletable
            ? () => onChangeSheet({ kind: 'confirmDelete', account: actionAccount })
            : undefined
        }
        onClose={() => onChangeSheet(null)}
      />
    );
  }

  if (activeSheet.kind === 'confirmArchive' || activeSheet.kind === 'confirmDelete') {
    const dependentCards = (overview?.active ?? [])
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
  const accountSheet = useAccountSheet(
    overview.data ? [...overview.data.active, ...overview.data.archived] : [],
  );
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
            archived={overview.data.archived}
            disabled={pending || overview.isFetching}
            onSelect={(account) => changeSheet({ kind: 'archived', account })}
          />
        )}
      </AccountsLayout>
    </>
  );
}
