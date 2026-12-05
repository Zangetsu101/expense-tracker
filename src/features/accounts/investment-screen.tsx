import { use, useState, useTransition, type ReactNode } from 'react';
import { useQueryClient, useSuspenseQueries, useSuspenseQuery } from '@tanstack/react-query';
import { Link, router, Stack, useLocalSearchParams } from 'expo-router';
import {
  FlatList,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  View,
  useWindowDimensions,
} from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { AppSheet } from '@/components/app-sheet';
import { FormButton, FormInput } from '@/components/form-controls';
import { Skeleton } from '@/components/loading';
import { QueryBoundary } from '@/components/query-error-boundary';
import { QuickAddDate } from '@/components/quick-add-date';
import { isActiveAccount } from '@/lib/account-archive';
import { isInvestmentAccount, isLiquidAccount } from '@/lib/account-kind';
import { parseRouteId } from '@/lib/account-selection';
import { archiveAccount, deleteAccount, parseOpeningBalance, restoreAccount } from '@/lib/accounts';
import { epochDay } from '@/lib/database';
import {
  investmentHistory,
  investmentReturnTotals,
  recordValuation,
  type InvestmentHistoryRow,
} from '@/lib/investments';
import { QueryTimeContext } from '@/lib/query-time';
import { accountBalances } from '@/lib/reports';
import { formatBalance, formatEpochDay, formatSignedMoney } from '@/lib/transaction-format';
import { theme } from '@/theme';
import { accountsOverviewQuery, type AccountsOverview } from './queries';
import { useAccountSheet } from './account-editor';
import { ArchiveConfirmSheet, DeleteConfirmSheet, WriteError } from './view';

const c = theme.colors;
const currentValueLineHeight = 40;
const metricLineHeight = 20;
const historyDateLineHeight = 17;
const historyLabels = { VALUATION: 'Valuation', INCOME: 'Dividend' };

function historyLabel(row: InvestmentHistoryRow) {
  if (row.kind === 'TRANSFER') return row.amountMinor >= 0 ? 'Invested' : 'Withdrew';
  return historyLabels[row.kind];
}

const styles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: c.background },
  content: { padding: 20, gap: 8 },
  sections: { gap: 16, paddingBottom: 8 },
  summary: { backgroundColor: c.raised, borderRadius: 20, padding: 20, gap: 12 },
  currentValue: {
    color: c.accent,
    fontSize: 30,
    fontWeight: '700',
    lineHeight: currentValueLineHeight,
    includeFontPadding: false,
  },
  metricText: {
    fontSize: theme.type.detail,
    lineHeight: metricLineHeight,
    includeFontPadding: false,
  },
  historyDate: {
    color: c.muted,
    fontSize: theme.type.caption,
    lineHeight: historyDateLineHeight,
    includeFontPadding: false,
  },
  actionRow: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  actionButton: { flex: 1 },
  historyHeading: { color: c.text, fontWeight: '700', fontSize: 18 },
  historyRow: { padding: 14, backgroundColor: c.surface, borderRadius: 12, gap: 6 },
});

function Metric({ label, value }: { label: string; value?: string }) {
  return (
    <View
      style={{
        flexDirection: 'row',
        alignItems: 'center',
        justifyContent: 'space-between',
        gap: 12,
      }}
    >
      <Text style={[styles.metricText, { color: c.muted }]}>{label}</Text>
      {value === undefined ? (
        <Skeleton width={76} />
      ) : (
        <Text
          selectable
          style={[styles.metricText, { color: c.text, flexShrink: 1, textAlign: 'right' }]}
        >
          {value}
        </Text>
      )}
    </View>
  );
}

function InvestmentSummary({
  value,
  headerAction,
  children,
}: {
  value?: string;
  headerAction?: ReactNode;
  children: ReactNode;
}) {
  const { fontScale } = useWindowDimensions();
  return (
    <View style={[styles.summary, value === undefined && { backgroundColor: c.surface }]}>
      <View
        style={{
          flexDirection: 'row',
          alignItems: 'center',
          justifyContent: 'space-between',
          gap: 12,
        }}
      >
        <Text style={{ color: c.muted }}>Current value</Text>
        {headerAction}
      </View>
      {value === undefined ? (
        <View
          style={{
            height: Math.ceil(currentValueLineHeight * fontScale),
            justifyContent: 'center',
          }}
        >
          <Skeleton width="55%" height={24} />
        </View>
      ) : (
        <Text selectable style={styles.currentValue}>
          {value}
        </Text>
      )}
      {children}
    </View>
  );
}

function UpdateValueButton({ disabled, onPress }: { disabled?: boolean; onPress?: () => void }) {
  return (
    <Pressable
      accessibilityRole="button"
      disabled={disabled}
      hitSlop={8}
      onPress={onPress}
      style={{ opacity: disabled ? 0.45 : 1 }}
    >
      <Text
        style={[styles.metricText, { color: disabled ? c.muted : c.accent, fontWeight: '600' }]}
      >
        Update value
      </Text>
    </Pressable>
  );
}

/**
 * The Liquid Accounts that can send money to the Investment or receive it. The screen and its
 * loading view both use this list, so that they agree.
 */
const activeLiquidAccounts = (accounts: AccountsOverview['accounts']) =>
  accounts.filter(isActiveAccount).filter(isLiquidAccount);

function NeedsLiquidAccount() {
  return <Text style={{ color: c.muted }}>Add a liquid Account to receive dividends.</Text>;
}

function InvestmentDetailSkeleton({ id, today }: { id: number; today: number }) {
  const insets = useSafeAreaInsets();
  const { fontScale } = useWindowDimensions();
  const client = useQueryClient();
  const overview = client.getQueryData(accountsOverviewQuery(today).queryKey);
  const cachedMetrics = overview?.investments.find((item) => item.id === id);
  const showFullMetrics = cachedMetrics?.hasValuations ?? false;
  return (
    <ScrollView
      style={styles.screen}
      contentInsetAdjustmentBehavior="automatic"
      contentContainerStyle={[styles.content, { paddingBottom: insets.bottom + 24 }]}
    >
      <View style={{ gap: 8 }}>
        <View style={styles.sections}>
          <View accessible accessibilityRole="progressbar" accessibilityLabel="Loading investment">
            <InvestmentSummary headerAction={<UpdateValueButton disabled />}>
              <Metric label="Invested" />
              {showFullMetrics && (
                <>
                  <Metric label="Total return" />
                  <Metric label="Value growth" />
                </>
              )}
              <Metric label="Dividends paid" />
            </InvestmentSummary>
          </View>
          <FormButton label="Invest more" disabled />
          <View style={styles.actionRow}>
            <FormButton label="Dividend" variant="secondary" style={styles.actionButton} disabled />
            <FormButton label="Withdraw" variant="secondary" style={styles.actionButton} disabled />
          </View>
          {overview && activeLiquidAccounts(overview.accounts).length === 0 && (
            <NeedsLiquidAccount />
          )}
          <Text style={styles.historyHeading}>History</Text>
        </View>
        {[0, 1].map((row) => (
          <View key={row} style={styles.historyRow}>
            <View style={{ flexDirection: 'row', justifyContent: 'space-between' }}>
              <Skeleton width="32%" height={Math.ceil(metricLineHeight * fontScale)} />
              <Skeleton width="25%" height={Math.ceil(metricLineHeight * fontScale)} />
            </View>
            <Skeleton width="42%" height={Math.ceil(historyDateLineHeight * fontScale)} />
          </View>
        ))}
      </View>
    </ScrollView>
  );
}

function ValuationActions({
  accountId,
  day,
  target,
  currency,
  pending,
  onSave,
}: {
  accountId: number;
  day: number;
  target: number | undefined;
  currency: string;
  pending: boolean;
  onSave: () => void;
}) {
  const { data, error, isFetching } = useSuspenseQuery({
    queryKey: ['accounts', 'balances', day],
    queryFn: () => accountBalances(day),
    // Retry a failed refresh even when the cached balance is still fresh.
    refetchOnMount: (query) => (query.state.status === 'error' ? 'always' : true),
  });
  if (error && !isFetching) throw error;
  const balance = data.find(({ id }) => id === accountId)?.balanceMinor;
  const delta = target !== undefined && balance !== undefined ? target - balance : undefined;
  return (
    <>
      {delta !== undefined && (
        <Metric label="Value change" value={formatSignedMoney(delta, currency)} />
      )}
      <FormButton
        label="Save value"
        loading={pending}
        disabled={!delta || isFetching}
        onPress={onSave}
      />
    </>
  );
}

function ValuationSheet({
  accountId,
  currency,
  balance,
  onClose,
}: {
  accountId: number;
  currency: string;
  balance: number;
  onClose: () => void;
}) {
  const [text, setText] = useState((balance / 100).toFixed(2));
  const [date, setDate] = useState(() => new Date());
  const [error, setError] = useState<string>();
  const [pending, startSave] = useTransition();
  const { width, height } = useWindowDimensions();
  const insets = useSafeAreaInsets();
  const day = epochDay(date);
  let target: number | undefined;
  let amountError: string | undefined;
  if (text.trim()) {
    try {
      const amount = parseOpeningBalance(text);
      if (amount < 0) amountError = 'Enter a value of zero or more.';
      else target = amount;
    } catch (cause) {
      amountError = String(cause);
    }
  }

  function save() {
    if (pending || target === undefined) return;
    const value = target;
    setError(undefined);
    startSave(async () => {
      try {
        await recordValuation(accountId, value, day);
        onClose();
      } catch (cause) {
        setError(String(cause));
      }
    });
  }

  return (
    <AppSheet pending={pending} onDismiss={onClose}>
      <ScrollView
        style={{ width, maxHeight: height * 0.82 }}
        keyboardShouldPersistTaps="handled"
        contentContainerStyle={{ padding: 24, paddingBottom: insets.bottom + 24, gap: 16 }}
      >
        <Text style={{ color: c.text, fontSize: 20, fontWeight: '700' }}>Update value</Text>
        <Text style={{ color: c.muted }}>New total in {currency}</Text>
        <FormInput
          accessibilityLabel="New total"
          value={text}
          onChangeText={(value) => {
            setText(value);
            setError(undefined);
          }}
          keyboardType="numbers-and-punctuation"
          editable={!pending}
        />
        <QuickAddDate value={date} onChange={setDate} disabled={pending} />
        {amountError && <WriteError message={amountError} />}
        {error && <WriteError message={error} />}
        <QueryBoundary
          key={day}
          pending={
            <>
              {target !== undefined && (
                <View
                  accessible
                  accessibilityRole="progressbar"
                  accessibilityLabel="Loading balance"
                >
                  <Metric label="Value change" />
                </View>
              )}
              <FormButton label="Save value" disabled />
            </>
          }
          error={(retry) => (
            <>
              <WriteError message="Could not load the balance." />
              <FormButton label="Retry balance" variant="secondary" onPress={retry} />
            </>
          )}
        >
          <ValuationActions
            accountId={accountId}
            day={day}
            target={target}
            currency={currency}
            pending={pending}
            onSave={save}
          />
        </QueryBoundary>
        <FormButton label="Cancel" variant="secondary" disabled={pending} onPress={onClose} />
      </ScrollView>
    </AppSheet>
  );
}

function HistoryRow({ row }: { row: InvestmentHistoryRow }) {
  const note = row.note?.trim();
  return (
    <Link href={{ pathname: '/transaction/[id]', params: { id: String(row.id) } }} asChild>
      <Pressable accessibilityRole="link" style={styles.historyRow}>
        <Metric
          label={historyLabel(row)}
          value={formatSignedMoney(row.amountMinor, row.currencyCode)}
        />
        {!!note && <Text style={[styles.metricText, { color: c.text }]}>{note}</Text>}
        <Text style={styles.historyDate}>
          {row.otherAccount ? `${row.otherAccount} · ` : ''}
          {formatEpochDay(row.date)}
        </Text>
      </Pressable>
    </Link>
  );
}

function InvestmentDetail({ id, today }: { id: number; today: number }) {
  const [{ data: overview }, history] = useSuspenseQueries({
    queries: [
      accountsOverviewQuery(today),
      {
        queryKey: ['accounts', 'investment', id, 'history'],
        queryFn: () => investmentHistory(id),
      },
    ],
  });
  const account = overview.accounts.filter(isInvestmentAccount).find((item) => item.id === id);
  const metrics = overview.investments.find((item) => item.id === id);
  const [confirmAction, setConfirmAction] = useState<'archive' | 'delete' | null>(null);
  const [actionPending, startAction] = useTransition();
  const [actionError, setActionError] = useState<string>();
  const accountSheet = useAccountSheet(overview.accounts, {
    onArchive: () => {
      setActionError(undefined);
      setConfirmAction('archive');
    },
    onDelete: () => {
      setActionError(undefined);
      setConfirmAction('delete');
    },
  });
  const [updating, setUpdating] = useState(false);
  const insets = useSafeAreaInsets();
  if (!account || !metrics)
    return <Text style={{ color: c.muted, padding: 20 }}>Investment not found.</Text>;
  const currency = account.currencyCode;
  const balance = overview.balances.get(id) ?? 0;
  const totalReturn = investmentReturnTotals(metrics, overview.rate)
    .map((row) => formatBalance(row.amountMinor, row.currencyCode))
    .join(' · ');
  const liquid = activeLiquidAccounts(overview.accounts);
  const defaultCash = liquid.find((item) => item.isFavorite) ?? liquid[0];
  const investLabel = balance === 0 && history.data.length === 0 ? 'Invest' : 'Invest more';
  const openTransfer = (params: { accountId?: string; toId?: string; dividend?: '1' }) =>
    router.push({ pathname: '/quick-add', params: { mode: 'TRANSFER', ...params } });
  const runAccountAction = (action: () => Promise<void>) => {
    if (actionPending) return;
    setActionError(undefined);
    startAction(async () => {
      try {
        await action();
      } catch (error) {
        setActionError(String(error));
      }
    });
  };
  const confirmArchive = () =>
    runAccountAction(async () => {
      await archiveAccount(id);
      setConfirmAction(null);
      router.back();
    });
  const confirmDelete = () =>
    runAccountAction(async () => {
      await deleteAccount(id);
      setConfirmAction(null);
      router.back();
    });
  const restore = () => runAccountAction(() => restoreAccount(id));

  return (
    <View style={styles.screen}>
      <Stack.Screen
        options={{
          title: account.name,
          headerRight: () => (
            <Pressable
              accessibilityRole="button"
              onPress={() => accountSheet.edit(account)}
              style={{ padding: 8 }}
            >
              <Text style={{ color: c.accent, fontWeight: '600' }}>Edit</Text>
            </Pressable>
          ),
        }}
      />
      <FlatList
        contentInsetAdjustmentBehavior="automatic"
        contentContainerStyle={[styles.content, { paddingBottom: insets.bottom + 24 }]}
        data={history.data}
        keyExtractor={(row) => String(row.id)}
        ListHeaderComponent={
          <View style={styles.sections}>
            <InvestmentSummary
              value={formatBalance(balance, currency)}
              headerAction={
                account.archived ? (
                  <Text style={{ color: c.muted, fontSize: 13, fontWeight: '600' }}>Archived</Text>
                ) : (
                  <UpdateValueButton onPress={() => setUpdating(true)} />
                )
              }
            >
              <Metric label="Invested" value={formatBalance(metrics.investedMinor, currency)} />
              {metrics.hasValuations && (
                <>
                  <Metric label="Total return" value={totalReturn} />
                  <Metric
                    label="Value growth"
                    value={formatBalance(metrics.growthMinor, currency)}
                  />
                </>
              )}
              <Metric
                label="Dividends paid"
                value={
                  metrics.dividends.length
                    ? metrics.dividends
                        .map((row) => formatBalance(row.amountMinor, row.currencyCode))
                        .join(' · ')
                    : formatBalance(0, currency)
                }
              />
            </InvestmentSummary>
            {account.archived ? (
              <>
                {actionError && <WriteError message={actionError} />}
                <FormButton label="Restore investment" loading={actionPending} onPress={restore} />
              </>
            ) : (
              <>
                <FormButton
                  label={investLabel}
                  onPress={() =>
                    openTransfer({
                      toId: String(id),
                      ...(defaultCash && { accountId: String(defaultCash.id) }),
                    })
                  }
                />
                <View style={styles.actionRow}>
                  <FormButton
                    label="Dividend"
                    disabled={!defaultCash}
                    variant="secondary"
                    style={styles.actionButton}
                    onPress={() =>
                      openTransfer({
                        accountId: String(id),
                        dividend: '1',
                        ...(defaultCash && { toId: String(defaultCash.id) }),
                      })
                    }
                  />
                  <FormButton
                    label="Withdraw"
                    disabled={balance <= 0}
                    variant="secondary"
                    style={styles.actionButton}
                    onPress={() =>
                      openTransfer({
                        accountId: String(id),
                        ...(defaultCash && { toId: String(defaultCash.id) }),
                      })
                    }
                  />
                </View>
                {!defaultCash && <NeedsLiquidAccount />}
              </>
            )}
            <Text style={styles.historyHeading}>History</Text>
            {history.isError && !history.isFetching && (
              <FormButton
                label="Retry history"
                variant="secondary"
                onPress={() => void history.refetch()}
              />
            )}
          </View>
        }
        ListEmptyComponent={
          <Text style={{ color: c.muted }}>
            No activity yet. Tap {investLabel} to transfer money in from a bank account — add a note
            to keep recurring purchases easy to scan.
          </Text>
        }
        renderItem={({ item }) => <HistoryRow row={item} />}
      />
      {accountSheet.sheet}
      {confirmAction === 'archive' && (
        <ArchiveConfirmSheet
          account={account}
          balance={balance}
          dependentCards={[]}
          pending={actionPending}
          error={actionError}
          onConfirm={confirmArchive}
          onClose={() => setConfirmAction(null)}
        />
      )}
      {confirmAction === 'delete' && (
        <DeleteConfirmSheet
          account={account}
          dependentCards={[]}
          pending={actionPending}
          error={actionError}
          onConfirm={confirmDelete}
          onClose={() => setConfirmAction(null)}
        />
      )}
      {updating && (
        <ValuationSheet
          accountId={id}
          currency={currency}
          balance={balance}
          onClose={() => setUpdating(false)}
        />
      )}
    </View>
  );
}

export function InvestmentScreen() {
  const { accountId } = useLocalSearchParams<{ accountId: string }>();
  const id = parseRouteId(accountId);
  const today = epochDay(use(QueryTimeContext));
  return (
    <QueryBoundary
      resetKey={`${id}-${today}`}
      pending={id ? <InvestmentDetailSkeleton id={id} today={today} /> : null}
      error={(retry) => <FormButton label="Retry investment" variant="secondary" onPress={retry} />}
    >
      {id ? (
        <InvestmentDetail id={id} today={today} />
      ) : (
        <Text style={{ color: c.muted, padding: 20 }}>Investment not found.</Text>
      )}
    </QueryBoundary>
  );
}
