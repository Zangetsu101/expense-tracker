import { useState, type ReactNode } from 'react';
import { Link } from 'expo-router';
import { Pressable, ScrollView, StyleSheet, Text, useWindowDimensions, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { AppSheet } from '@/components/app-sheet';
import { AccountChoices } from '@/components/entry-choices';
import { FormButton, FormInput, JoinedChoice } from '@/components/form-controls';
import { Skeleton } from '@/components/loading';
import { SectionFrame } from '@/components/section-frame';
import { isActiveAccount, type ActiveAccount } from '@/lib/account-archive';
import { SheetKeyboardAvoidingView } from '@/components/sheet-keyboard-avoiding-view';
import {
  cardSettings,
  emptyCardSettings,
  isCreditCardAccount,
  isInvestmentAccount,
  isLiquidAccount,
  withKind,
  type CreditCardSettings,
} from '@/lib/account-kind';
import {
  isCardPayer,
  reverseAmountSign,
  type AccountInput,
  type ManagedAccount,
} from '@/lib/accounts';
import { isFavoriteCandidate } from '@/lib/favorite-account';
import { billPhase, type CardBill } from '@/lib/credit-cards';
import { activeCurrencySummary, byMainCurrency, mainCurrencyOf } from '@/lib/currency';
import {
  convertTo,
  displayRateSetting,
  needsDisplayRate,
  usableRate,
  type DisplayRate,
} from '@/lib/display-rate';
import { investmentReturnTotals, type InvestmentBalance } from '@/lib/investments';
import { countLabel, formatActivityDay, formatBalance } from '@/lib/transaction-format';
import { pressableOpacity, theme } from '@/theme';
import type { AccountsOverview } from './queries.ts';

const colors = {
  ...theme.colors,
  bg: theme.colors.background,
  ink: theme.colors.text,
  negative: theme.colors.warning,
};

const styles = StyleSheet.create({
  hero: {
    backgroundColor: colors.raised,
    borderRadius: 18,
    padding: 16,
    gap: 12,
  },
  heroTop: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 8,
  },
  heroLabel: {
    color: colors.muted,
    fontSize: 13,
    fontWeight: '600',
  },
  heroPrimary: {
    fontSize: 26,
    fontWeight: '700',
    fontVariant: ['tabular-nums'],
  },
  heroSecondary: {
    fontSize: 19,
    fontWeight: '700',
    fontVariant: ['tabular-nums'],
  },
  heroBreakdown: {
    color: colors.muted,
    fontSize: 13,
    fontVariant: ['tabular-nums'],
  },
  heroFooter: {
    flexDirection: 'row',
    gap: 12,
    paddingTop: 10,
    borderTopWidth: 1,
    borderTopColor: colors.line,
  },
  statCell: {
    flex: 1,
    gap: 2,
  },
  statLabel: {
    color: colors.muted,
    fontSize: 12,
  },
  statValue: {
    fontSize: 14,
    fontWeight: '700',
    fontVariant: ['tabular-nums'],
  },
  rateChip: {
    borderWidth: 1,
    borderColor: colors.line,
    backgroundColor: colors.surface,
    borderRadius: 999,
    paddingHorizontal: 10,
    paddingVertical: 5,
  },
  rateChipText: {
    color: colors.accent,
    fontSize: 12,
    fontWeight: '600',
  },
  section: {
    gap: 6,
  },
  insetGroup: {
    backgroundColor: colors.surface,
    borderRadius: 14,
    borderWidth: 1,
    borderColor: colors.line,
    overflow: 'hidden',
  },
  insetRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 10,
    paddingHorizontal: 14,
    paddingVertical: 12,
    minHeight: 58,
  },
  rowDivider: {
    borderTopWidth: 1,
    borderTopColor: colors.line,
  },
  rowLeft: {
    flex: 1,
    gap: 2,
  },
  rowNameLine: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    flexWrap: 'wrap',
  },
  rowName: {
    color: colors.ink,
    fontSize: 15,
    fontWeight: '600',
  },
  rowSub: {
    color: colors.muted,
    fontSize: 12,
    fontVariant: ['tabular-nums'],
  },
  rowRight: {
    alignItems: 'flex-end',
    gap: 2,
  },
  rowAmount: {
    fontSize: 15,
    fontWeight: '600',
    fontVariant: ['tabular-nums'],
  },
  favBadge: {
    backgroundColor: 'rgba(139, 224, 190, 0.14)',
    borderRadius: 999,
    paddingHorizontal: 7,
    paddingVertical: 2,
  },
  favBadgeText: {
    color: colors.accent,
    fontSize: 11,
    fontWeight: '600',
  },
  archivedBox: {
    backgroundColor: colors.root,
    borderRadius: 14,
    borderWidth: 1,
    borderColor: colors.line,
    overflow: 'hidden',
  },
  archivedTrigger: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: 14,
    paddingVertical: 13,
    minHeight: theme.controlHeight,
  },
  sheetContent: {
    padding: theme.spacing.indent,
    gap: 14,
  },
  sheetHeader: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    justifyContent: 'space-between',
    gap: 12,
  },
  sheetTitle: {
    color: colors.ink,
    fontSize: theme.type.heading,
    fontWeight: '700',
  },
  actionList: {
    backgroundColor: colors.root,
    borderRadius: 14,
    borderWidth: 1,
    borderColor: colors.line,
    overflow: 'hidden',
  },
  actionRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: 14,
    paddingVertical: 14,
    minHeight: theme.controlHeight,
    gap: 10,
  },
  callout: {
    backgroundColor: 'rgba(244, 201, 152, 0.12)',
    borderWidth: 1,
    borderColor: 'rgba(244, 201, 152, 0.38)',
    borderRadius: 12,
    padding: 12,
    gap: 6,
  },
  calloutText: {
    color: colors.warning,
    fontSize: 13,
    lineHeight: 19,
  },
  emptyCard: {
    backgroundColor: colors.surface,
    borderRadius: 16,
    borderWidth: 1,
    borderColor: colors.line,
    padding: 20,
    gap: 10,
    alignItems: 'center',
  },
  errorCard: {
    backgroundColor: colors.surface,
    borderRadius: 14,
    borderWidth: 1,
    borderColor: colors.line,
    padding: 16,
    gap: 10,
    alignItems: 'flex-start',
  },
});

export type AccountForm = { id?: number } & AccountInput;

export function HeaderAddButton({ disabled, onPress }: { disabled: boolean; onPress: () => void }) {
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel="Add account"
      disabled={disabled}
      onPress={onPress}
      style={({ pressed }) => ({
        borderWidth: 1,
        borderColor: colors.line,
        backgroundColor: colors.surface,
        borderRadius: 999,
        paddingHorizontal: 12,
        paddingVertical: 6,
        minHeight: 36,
        justifyContent: 'center',
        opacity: pressableOpacity({ disabled, pressed }, { disabled: 0.45, pressed: 0.65 }),
      })}
    >
      <Text style={{ color: colors.accent, fontSize: 13, fontWeight: '600' }}>+ Add</Text>
    </Pressable>
  );
}

export function AccountsLayout({ sheet, children }: { sheet: ReactNode; children: ReactNode }) {
  const insets = useSafeAreaInsets();
  return (
    <View style={{ flex: 1, backgroundColor: colors.bg }}>
      <ScrollView
        contentInsetAdjustmentBehavior="automatic"
        contentContainerStyle={{ padding: 16, paddingBottom: insets.bottom + 24, gap: 16 }}
      >
        {children}
      </ScrollView>
      {sheet}
    </View>
  );
}

function groupByCurrency(accounts: ManagedAccount[], mainCurrency: string) {
  const groups = new Map<string, ManagedAccount[]>();
  for (const account of accounts) {
    const group = groups.get(account.currencyCode) ?? [];
    group.push(account);
    groups.set(account.currencyCode, group);
  }
  return [...groups.entries()].sort(([a], [b]) => byMainCurrency(mainCurrency)(a, b));
}

function currencyTotals(
  accounts: ManagedAccount[],
  mainCurrency: string,
  amountFor: (account: ManagedAccount) => number,
) {
  return groupByCurrency(accounts, mainCurrency).map(([currencyCode, group]) => ({
    currencyCode,
    amountMinor: group.reduce((sum, account) => sum + amountFor(account), 0),
  }));
}

function formatTotalLine(
  rows: { currencyCode: string; amountMinor: number }[],
  rate: DisplayRate | null,
  mainCurrency: string,
) {
  const converted = rows.length > 1 ? convertTo(rows, usableRate(rate), mainCurrency) : null;
  if (converted !== null) return formatBalance(converted, mainCurrency);
  return rows.map((row) => formatBalance(row.amountMinor, row.currencyCode)).join(' · ');
}

export function AccountsHero({
  overview,
  onOpenDisplayRate,
}: {
  overview: AccountsOverview;
  onOpenDisplayRate: () => void;
}) {
  const { active, mainCurrency, currencies } = activeCurrencySummary(overview.accounts);
  if (active.length === 0) return null;

  const liquidAccounts = active.filter(isLiquidAccount);
  const cardAccounts = active.filter(isCreditCardAccount);
  const investmentAccounts = active.filter(isInvestmentAccount);

  const liquidRows = currencyTotals(
    liquidAccounts,
    mainCurrency,
    (account) => overview.balances.get(account.id) ?? 0,
  );
  const billRows = currencyTotals(
    cardAccounts,
    mainCurrency,
    (account) => overview.bills.find((bill) => bill.accountId === account.id)?.billMinor ?? 0,
  );
  const investedRows = currencyTotals(
    investmentAccounts,
    mainCurrency,
    (account) => overview.balances.get(account.id) ?? 0,
  );

  const rate = usableRate(overview.rate);
  const combinedLiquid = liquidRows.length > 1 ? convertTo(liquidRows, rate, mainCurrency) : null;
  const rateSetting = displayRateSetting(currencies, mainCurrency, overview.rate);
  const showRateAction = rateSetting.kind === 'active' && currencies.length === 2;
  const hasSavedRate = !needsDisplayRate(currencies, rate);

  const hasBills = cardAccounts.length > 0;
  const hasInvestments = investmentAccounts.length > 0;
  const totalBillsPositive = billRows.some((row) => row.amountMinor > 0);

  let heroBalances: ReactNode;
  if (liquidRows.length === 0) {
    heroBalances = (
      <Text style={[styles.heroPrimary, { color: colors.muted }]}>
        {formatBalance(0, mainCurrency)}
      </Text>
    );
  } else if (combinedLiquid !== null) {
    heroBalances = (
      <>
        <Text
          selectable
          style={[styles.heroPrimary, { color: combinedLiquid < 0 ? colors.negative : colors.ink }]}
        >
          {formatBalance(combinedLiquid, mainCurrency)}
        </Text>
        <Text selectable style={styles.heroBreakdown}>
          {liquidRows.map((row) => formatBalance(row.amountMinor, row.currencyCode)).join(' + ')}
        </Text>
      </>
    );
  } else {
    heroBalances = liquidRows.map((row, index) => {
      let rowColor: string = colors.muted;
      if (row.amountMinor < 0) rowColor = colors.negative;
      else if (index === 0) rowColor = colors.ink;
      return (
        <Text
          key={row.currencyCode}
          selectable
          style={[index === 0 ? styles.heroPrimary : styles.heroSecondary, { color: rowColor }]}
        >
          {formatBalance(row.amountMinor, row.currencyCode)}
        </Text>
      );
    });
  }

  return (
    <View style={styles.hero}>
      <View style={{ gap: 4 }}>
        <View style={styles.heroTop}>
          <Text style={styles.heroLabel}>Available cash &amp; bank</Text>
          {showRateAction && (
            <Pressable
              accessibilityRole="button"
              accessibilityLabel={hasSavedRate ? 'Display rate' : 'Set display rate'}
              onPress={onOpenDisplayRate}
              style={({ pressed }) => [styles.rateChip, { opacity: pressed ? 0.65 : 1 }]}
            >
              <Text style={styles.rateChipText}>
                {hasSavedRate ? 'Display rate ›' : 'Set rate ›'}
              </Text>
            </Pressable>
          )}
        </View>
        {heroBalances}
      </View>

      {(hasBills || hasInvestments) && (
        <View style={styles.heroFooter}>
          {hasBills && (
            <View style={styles.statCell}>
              <Text style={styles.statLabel}>Bills to settle</Text>
              <Text
                selectable
                style={[
                  styles.statValue,
                  { color: totalBillsPositive ? colors.negative : colors.muted },
                ]}
              >
                {formatTotalLine(billRows, rate, mainCurrency)}
              </Text>
            </View>
          )}
          {hasInvestments && (
            <View style={styles.statCell}>
              <Text style={styles.statLabel}>Invested</Text>
              <Text selectable style={[styles.statValue, { color: colors.accent }]}>
                {formatTotalLine(investedRows, rate, mainCurrency)}
              </Text>
            </View>
          )}
        </View>
      )}
    </View>
  );
}

export function RefreshAlert({ retry }: { retry: () => void }) {
  return (
    <View
      style={{
        flexDirection: 'row',
        alignItems: 'center',
        gap: 12,
        backgroundColor: 'rgba(244, 201, 152, 0.12)',
        borderRadius: 12,
        borderWidth: 1,
        borderColor: 'rgba(244, 201, 152, 0.35)',
        padding: 12,
      }}
    >
      <Text accessibilityRole="alert" style={{ flex: 1, color: colors.negative }}>
        Could not refresh accounts.
      </Text>
      <FormButton label="Retry" variant="secondary" onPress={retry} />
    </View>
  );
}

export function WriteError({ message }: { message: string }) {
  return (
    <Text selectable accessibilityRole="alert" style={{ color: colors.negative }}>
      {message}
    </Text>
  );
}

function FavoriteBadge() {
  return (
    <View style={styles.favBadge}>
      <Text style={styles.favBadgeText}>★ Default</Text>
    </View>
  );
}

function cardSubtitle(bill: CardBill | undefined, balance: number, currency: string) {
  if (balance > 0) return `Credit · ${formatBalance(balance, currency)}`;
  if (!bill) return currency;
  const parts: string[] = [];
  const phase = billPhase(bill);
  if (bill.billMinor > 0 && bill.dueDate !== null) {
    parts.push(`${bill.overdue ? 'Overdue' : 'Due'} ${formatActivityDay(bill.dueDate)}`);
  } else if (phase.phase === 'settled') {
    parts.push('Settled');
  } else if (phase.phase === 'none-yet') {
    parts.push(`First statement ${formatActivityDay(phase.firstStatementDate)}`);
  }
  if (bill.unbilledMinor > 0) {
    parts.push(`Unbilled ${formatBalance(bill.unbilledMinor, currency)}`);
  }
  return parts.length ? parts.join(' · ') : currency;
}

function AccountListRow<A extends ManagedAccount>({
  account,
  subtitle,
  accessibilityLabel,
  muted = false,
  first = false,
  disabled,
  onSelect,
  trailing,
}: {
  account: A;
  subtitle: string;
  accessibilityLabel?: string;
  muted?: boolean;
  first?: boolean;
  disabled: boolean;
  onSelect: (account: A) => void;
  trailing: ReactNode;
}) {
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={accessibilityLabel ?? account.name}
      disabled={disabled}
      onPress={() => onSelect(account)}
      style={({ pressed }) => [
        styles.insetRow,
        !first && styles.rowDivider,
        { opacity: pressableOpacity({ disabled, pressed }, { disabled: 0.5, pressed: 0.7 }) },
      ]}
    >
      <View style={styles.rowLeft}>
        <View style={styles.rowNameLine}>
          <Text style={[styles.rowName, muted && { color: colors.muted }]}>{account.name}</Text>
          {!muted && !!account.isFavorite && <FavoriteBadge />}
        </View>
        <Text style={styles.rowSub}>{subtitle}</Text>
      </View>
      {trailing}
    </Pressable>
  );
}

export function CashAndBanksSection({
  overview,
  disabled,
  onSelect,
}: {
  overview: AccountsOverview;
  disabled: boolean;
  onSelect: (account: ActiveAccount<ManagedAccount>) => void;
}) {
  const accounts = overview.accounts.filter(isActiveAccount).filter(isLiquidAccount);
  if (accounts.length === 0) return null;
  return (
    <SectionFrame title="Cash & banks" meta={countLabel(accounts.length, 'account', 'accounts')}>
      {accounts.map((account, index) => {
        const balance = overview.balances.get(account.id) ?? 0;
        return (
          <AccountListRow
            key={account.id}
            account={account}
            subtitle={account.currencyCode}
            first={index === 0}
            disabled={disabled}
            onSelect={onSelect}
            trailing={
              <Text
                selectable
                style={[styles.rowAmount, { color: balance < 0 ? colors.negative : colors.ink }]}
              >
                {formatBalance(balance, account.currencyCode)}
              </Text>
            }
          />
        );
      })}
    </SectionFrame>
  );
}

export function CreditCardsSection({
  overview,
  disabled,
  onSelect,
}: {
  overview: AccountsOverview;
  disabled: boolean;
  onSelect: (account: ActiveAccount<ManagedAccount>) => void;
}) {
  const cards = overview.accounts.filter(isActiveAccount).filter(isCreditCardAccount);
  if (cards.length === 0) return null;
  const mainCurrency = mainCurrencyOf(cards);
  const billRows = currencyTotals(
    cards,
    mainCurrency,
    (account) => overview.bills.find((bill) => bill.accountId === account.id)?.billMinor ?? 0,
  ).filter((row) => row.amountMinor > 0);
  const meta = billRows.length
    ? `${formatTotalLine(billRows, overview.rate, mainCurrency)} billed`
    : countLabel(cards.length, 'card', 'cards');

  return (
    <SectionFrame title="Credit cards" meta={meta} metaTone={billRows.length ? 'warning' : 'muted'}>
      {cards.map((account, index) => {
        const balance = overview.balances.get(account.id) ?? 0;
        const bill = overview.bills.find((item) => item.accountId === account.id);
        const billMinor = bill?.billMinor ?? Math.max(0, -balance);
        const owedMinor = bill?.owedMinor ?? Math.max(0, -balance);
        const isCredit = balance > 0;
        let primaryText = 'Settled';
        let primaryColor: string = colors.muted;
        if (isCredit) {
          primaryText = formatBalance(balance, account.currencyCode);
          primaryColor = colors.accent;
        } else if (billMinor > 0) {
          primaryText = formatBalance(billMinor, account.currencyCode);
          primaryColor = colors.negative;
        }
        return (
          <AccountListRow
            key={account.id}
            account={account}
            subtitle={cardSubtitle(bill, balance, account.currencyCode)}
            first={index === 0}
            disabled={disabled}
            onSelect={onSelect}
            trailing={
              <View style={styles.rowRight}>
                <Text selectable style={[styles.rowAmount, { color: primaryColor }]}>
                  {primaryText}
                </Text>
                {!isCredit && owedMinor > billMinor && (
                  <Text style={styles.rowSub}>
                    Total {formatBalance(owedMinor, account.currencyCode)}
                  </Text>
                )}
              </View>
            }
          />
        );
      })}
    </SectionFrame>
  );
}

function InvestmentRow({
  account,
  balance,
  metrics,
  rate,
  first,
}: {
  account: ManagedAccount;
  balance: number;
  metrics?: InvestmentBalance;
  rate: DisplayRate | null;
  first: boolean;
}) {
  const currency = account.currencyCode;
  const returns = metrics
    ? investmentReturnTotals(metrics, rate)
        .map((row) => formatBalance(row.amountMinor, row.currencyCode))
        .join(' · ')
    : '';
  return (
    <Link
      href={{
        pathname: '/accounts/investment',
        params: { accountId: String(account.id) },
      }}
      asChild
    >
      <Pressable accessibilityRole="link">
        {({ pressed }) => (
          <View
            style={[styles.insetRow, !first && styles.rowDivider, { opacity: pressed ? 0.7 : 1 }]}
          >
            <View style={styles.rowLeft}>
              <Text style={styles.rowName}>{account.name}</Text>
              {metrics && (
                <Text style={styles.rowSub}>
                  {`Invested ${formatBalance(metrics.investedMinor, currency)} · Return ${returns}`}
                </Text>
              )}
            </View>
            <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
              <Text selectable style={[styles.rowAmount, { color: colors.accent }]}>
                {formatBalance(balance, currency)}
              </Text>
              <Text style={{ color: colors.muted, fontSize: 18 }}>›</Text>
            </View>
          </View>
        )}
      </Pressable>
    </Link>
  );
}

export function InvestmentGroup({ overview }: { overview: AccountsOverview }) {
  const active = overview.accounts.filter(isActiveAccount).filter(isInvestmentAccount);
  if (!active.length) return null;
  return (
    <SectionFrame title="Investments" meta={countLabel(active.length, 'account', 'accounts')}>
      {active.map((account, index) => (
        <InvestmentRow
          key={account.id}
          account={account}
          balance={overview.balances.get(account.id) ?? 0}
          metrics={overview.investments.find((item) => item.id === account.id)}
          rate={overview.rate}
          first={index === 0}
        />
      ))}
    </SectionFrame>
  );
}

export function EmptyActiveAccounts({
  hasArchived,
  disabled,
  onAdd,
}: {
  hasArchived: boolean;
  disabled: boolean;
  onAdd: () => void;
}) {
  return (
    <View style={styles.emptyCard}>
      <Text style={{ color: colors.ink, fontSize: 16, fontWeight: '700' }}>
        {hasArchived ? 'No active accounts' : 'No accounts yet.'}
      </Text>
      {hasArchived && (
        <Text style={{ color: colors.muted, fontSize: 13, textAlign: 'center', lineHeight: 19 }}>
          Add a new account or restore an archived one below.
        </Text>
      )}
      <FormButton label="Add account" disabled={disabled} onPress={onAdd} />
    </View>
  );
}

export function ArchivedAccountsSection({
  overview,
  disabled,
  onSelect,
}: {
  overview: AccountsOverview;
  disabled: boolean;
  onSelect: (account: ManagedAccount) => void;
}) {
  const [expanded, setExpanded] = useState(false);
  const archived = overview.accounts.filter((account) => account.archived);
  if (archived.length === 0) return null;
  const label = `Archived (${archived.length})`;
  const kindLabel = (account: ManagedAccount) => {
    if (account.kind === 'CREDIT_CARD') return 'Credit card';
    if (account.kind === 'INVESTMENT') return 'Investment';
    return 'Account';
  };
  return (
    <View style={styles.archivedBox}>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={label}
        accessibilityState={{ expanded }}
        onPress={() => setExpanded((open) => !open)}
        style={({ pressed }) => [styles.archivedTrigger, { opacity: pressed ? 0.7 : 1 }]}
      >
        <Text style={{ color: colors.muted, fontSize: 14, fontWeight: '600' }}>{label}</Text>
        <Text style={{ color: colors.muted, fontSize: 16 }}>{expanded ? '⌄' : '›'}</Text>
      </Pressable>
      {expanded &&
        archived.map((account) => {
          const balance = overview.balances.get(account.id) ?? 0;
          return (
            <AccountListRow
              key={account.id}
              account={account}
              accessibilityLabel={`${account.name}, archived`}
              subtitle={`${kindLabel(account)} · ${account.currencyCode}`}
              muted
              disabled={disabled}
              onSelect={onSelect}
              trailing={
                <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
                  <Text style={[styles.rowAmount, { color: colors.muted, fontSize: 14 }]}>
                    {formatBalance(balance, account.currencyCode)}
                  </Text>
                  <Text accessible={false} style={{ color: colors.muted, fontSize: 16 }}>
                    ›
                  </Text>
                </View>
              }
            />
          );
        })}
    </View>
  );
}

export function AccountsSkeleton() {
  return (
    <View accessibilityRole="progressbar" accessibilityLabel="Loading accounts" style={{ gap: 16 }}>
      <View style={styles.hero}>
        <Skeleton width={130} height={14} />
        <Skeleton width="55%" height={30} />
        <View style={styles.heroFooter}>
          <View style={styles.statCell}>
            <Skeleton width={76} height={12} />
            <Skeleton width={88} height={16} />
          </View>
          <View style={styles.statCell}>
            <Skeleton width={60} height={12} />
            <Skeleton width={92} height={16} />
          </View>
        </View>
      </View>
      <View style={styles.section}>
        <Skeleton width={110} height={16} />
        <View style={styles.insetGroup}>
          {[0, 1, 2].map((row) => (
            <View key={row} style={[styles.insetRow, row > 0 && styles.rowDivider]}>
              <View style={{ flex: 1, gap: 6 }}>
                <Skeleton width="45%" height={16} />
                <Skeleton width="22%" height={12} />
              </View>
              <Skeleton width={76} height={16} />
            </View>
          ))}
        </View>
      </View>
    </View>
  );
}

export function AccountsError({ retry }: { retry: () => void }) {
  return (
    <View style={styles.errorCard}>
      <Text
        selectable
        accessibilityRole="alert"
        style={{ color: colors.negative, fontWeight: '600' }}
      >
        Could not load accounts.
      </Text>
      <FormButton label="Retry accounts" variant="secondary" onPress={retry} />
    </View>
  );
}

function SheetCloseButton({ disabled, onPress }: { disabled: boolean; onPress: () => void }) {
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel="Close"
      disabled={disabled}
      onPress={onPress}
      style={{
        width: 32,
        height: 32,
        borderRadius: 16,
        backgroundColor: colors.raised,
        alignItems: 'center',
        justifyContent: 'center',
      }}
    >
      <Text style={{ color: colors.muted, fontSize: 15 }}>✕</Text>
    </Pressable>
  );
}

function BottomSheetFrame({
  pending,
  onClose,
  children,
}: {
  pending: boolean;
  onClose: () => void;
  children: ReactNode;
}) {
  const insets = useSafeAreaInsets();
  const { width } = useWindowDimensions();
  return (
    <AppSheet
      pending={pending}
      onDismiss={() => {
        if (!pending) onClose();
      }}
    >
      <View
        style={[
          styles.sheetContent,
          { width, paddingBottom: insets.bottom + theme.spacing.indent },
        ]}
      >
        {children}
      </View>
    </AppSheet>
  );
}

const sheetToneColors = { default: colors.ink, accent: colors.accent, warning: colors.warning };

function SheetActionRow({
  label,
  trailing,
  tone = 'default',
  first = false,
  disabled,
  onPress,
}: {
  label: string;
  trailing?: string;
  tone?: 'default' | 'accent' | 'warning';
  first?: boolean;
  disabled: boolean;
  onPress: () => void;
}) {
  const textColor = sheetToneColors[tone];
  const trailingColor = tone === 'default' ? colors.muted : textColor;
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={label}
      disabled={disabled}
      onPress={onPress}
      style={({ pressed }) => [
        styles.actionRow,
        !first && styles.rowDivider,
        {
          opacity: pressableOpacity({ disabled, pressed }, { disabled: 0.45, pressed: 0.65 }),
        },
      ]}
    >
      <Text
        style={{
          color: textColor,
          fontSize: 15,
          fontWeight: tone === 'default' ? '500' : '600',
        }}
      >
        {label}
      </Text>
      {!!trailing && (
        <Text accessible={false} style={{ color: trailingColor, fontSize: 16 }}>
          {trailing}
        </Text>
      )}
    </Pressable>
  );
}

export function AccountActionsSheet({
  account,
  balance,
  bill,
  pending,
  error,
  onViewTransactions,
  onSettleBill,
  onFavorite,
  onEdit,
  onArchive,
  onDelete,
  onClose,
}: {
  account: ActiveAccount<ManagedAccount>;
  balance: number;
  bill?: CardBill;
  pending: boolean;
  error?: string;
  onViewTransactions: () => void;
  onSettleBill?: () => void;
  onFavorite: () => void;
  onEdit: () => void;
  onArchive: () => void;
  onDelete?: () => void;
  onClose: () => void;
}) {
  const billMinor = bill?.billMinor ?? 0;
  const summary =
    account.kind === 'CREDIT_CARD'
      ? cardSubtitle(bill, balance, account.currencyCode)
      : `${account.currencyCode} · ${formatBalance(balance, account.currencyCode)}`;

  return (
    <BottomSheetFrame pending={pending} onClose={onClose}>
      <View style={styles.sheetHeader}>
        <View style={{ flex: 1, gap: 4 }}>
          <View style={styles.rowNameLine}>
            <Text style={styles.sheetTitle}>{account.name}</Text>
            {!!account.isFavorite && <FavoriteBadge />}
          </View>
          <Text style={styles.rowSub}>{summary}</Text>
        </View>
        <SheetCloseButton disabled={pending} onPress={onClose} />
      </View>

      {!!error && <WriteError message={error} />}

      <View style={styles.actionList}>
        <SheetActionRow
          first
          label="View transactions"
          trailing="›"
          disabled={pending}
          onPress={onViewTransactions}
        />
        {account.kind === 'CREDIT_CARD' && billMinor > 0 && onSettleBill && (
          <SheetActionRow
            label={`Settle bill (${formatBalance(billMinor, account.currencyCode)})`}
            trailing="›"
            tone="accent"
            disabled={pending}
            onPress={onSettleBill}
          />
        )}
        {!account.isFavorite && isFavoriteCandidate(account) && (
          <SheetActionRow
            label="Set as Quick add favorite"
            trailing="☆"
            disabled={pending}
            onPress={onFavorite}
          />
        )}
        <SheetActionRow label="Edit details" trailing="›" disabled={pending} onPress={onEdit} />
        <SheetActionRow
          label="Archive account"
          tone="warning"
          disabled={pending}
          onPress={onArchive}
        />
        {onDelete && (
          <SheetActionRow
            label="Delete account"
            tone="warning"
            disabled={pending}
            onPress={onDelete}
          />
        )}
      </View>
    </BottomSheetFrame>
  );
}

export function ArchiveConfirmSheet({
  account,
  balance,
  dependentCards,
  pending,
  error,
  onConfirm,
  onClose,
}: {
  account: ManagedAccount;
  balance: number;
  dependentCards: string[];
  pending: boolean;
  error?: string;
  onConfirm: () => void;
  onClose: () => void;
}) {
  const warnings: string[] = [];
  if (balance !== 0) {
    warnings.push(
      account.kind === 'CREDIT_CARD' && balance < 0
        ? `Open balance owed (${formatBalance(-balance, account.currencyCode)}).`
        : `Non-zero balance (${formatBalance(balance, account.currencyCode)}).`,
    );
  }
  if (account.isFavorite) {
    warnings.push('Currently your Quick add favorite — another active Account will take over.');
  }
  if (dependentCards.length > 0) {
    warnings.push(
      `Default settlement account for ${dependentCards.join(', ')} — that link will be cleared.`,
    );
  }

  return (
    <BottomSheetFrame pending={pending} onClose={onClose}>
      <Text style={styles.sheetTitle}>Archive {account.name}?</Text>
      {warnings.length > 0 && (
        <View style={styles.callout}>
          {warnings.map((warning) => (
            <Text key={warning} style={styles.calloutText}>
              • {warning}
            </Text>
          ))}
        </View>
      )}
      <View style={{ gap: 4 }}>
        <Text style={{ color: colors.muted, fontSize: 13 }}>
          • Hidden from Home, Quick add, and active totals
        </Text>
        <Text style={{ color: colors.muted, fontSize: 13 }}>
          • Kept in past transactions, Reports and Net Worth
        </Text>
        <Text style={{ color: colors.muted, fontSize: 13 }}>
          • Restorable anytime from Archived
        </Text>
      </View>
      {!!error && <WriteError message={error} />}
      <View style={{ flexDirection: 'row', gap: 10 }}>
        <FormButton
          label="Cancel"
          variant="secondary"
          disabled={pending}
          onPress={onClose}
          style={{ flex: 1 }}
        />
        <FormButton
          label="Archive"
          variant="danger"
          loading={pending}
          onPress={onConfirm}
          style={{ flex: 1 }}
        />
      </View>
    </BottomSheetFrame>
  );
}

export function DeleteConfirmSheet({
  account,
  dependentCards,
  pending,
  error,
  onConfirm,
  onClose,
}: {
  account: ManagedAccount;
  dependentCards: string[];
  pending: boolean;
  error?: string;
  onConfirm: () => void;
  onClose: () => void;
}) {
  const noun = account.kind === 'INVESTMENT' ? 'Investment' : 'Account';
  const warnings: string[] = [];
  if (account.openingBalanceMinor !== 0) {
    warnings.push(
      `Opening balance of ${formatBalance(account.openingBalanceMinor, account.currencyCode)} leaves your totals.`,
    );
  }
  if (account.isFavorite) {
    warnings.push('This is your Quick add favorite. Another active Account takes over.');
  }
  if (dependentCards.length > 0) {
    warnings.push(
      `${dependentCards.join(', ')} ${dependentCards.length === 1 ? 'pays' : 'pay'} from this Account. That link is cleared.`,
    );
  }

  return (
    <BottomSheetFrame pending={pending} onClose={onClose}>
      <Text style={styles.sheetTitle}>Delete {account.name}?</Text>
      {!error && warnings.length > 0 && (
        <View style={styles.callout}>
          {warnings.map((warning) => (
            <Text key={warning} style={styles.calloutText}>
              • {warning}
            </Text>
          ))}
        </View>
      )}
      {!error && (
        <View style={{ gap: 4 }}>
          <Text style={{ color: colors.muted, fontSize: 13 }}>
            • No Transactions use this {noun}.
          </Text>
          <Text style={{ color: colors.muted, fontSize: 13 }}>• You cannot undo this.</Text>
        </View>
      )}
      {!!error && <WriteError message={error} />}
      {error ? (
        <FormButton label="Close" variant="secondary" disabled={pending} onPress={onClose} />
      ) : (
        <View style={{ flexDirection: 'row', gap: 10 }}>
          <FormButton
            label="Cancel"
            variant="secondary"
            disabled={pending}
            onPress={onClose}
            style={{ flex: 1 }}
          />
          <FormButton
            label="Delete"
            variant="danger"
            loading={pending}
            onPress={onConfirm}
            style={{ flex: 1 }}
          />
        </View>
      )}
    </BottomSheetFrame>
  );
}

export function ArchivedAccountSheet({
  account,
  balance,
  pending,
  error,
  onRestore,
  onViewHistory,
  onDelete,
  onClose,
}: {
  account: ManagedAccount;
  balance: number;
  pending: boolean;
  error?: string;
  onRestore: () => void;
  onViewHistory: () => void;
  onDelete?: () => void;
  onClose: () => void;
}) {
  return (
    <BottomSheetFrame pending={pending} onClose={onClose}>
      <View style={styles.sheetHeader}>
        <View style={{ flex: 1, gap: 4 }}>
          <Text style={styles.sheetTitle}>{account.name}</Text>
          <Text style={styles.rowSub}>
            Archived · {formatBalance(balance, account.currencyCode)}
          </Text>
        </View>
        <SheetCloseButton disabled={pending} onPress={onClose} />
      </View>
      {!!error && <WriteError message={error} />}
      <View style={styles.actionList}>
        <SheetActionRow
          first
          label="Restore account"
          trailing="↺"
          tone="accent"
          disabled={pending}
          onPress={onRestore}
        />
        <SheetActionRow
          label={
            account.kind === 'INVESTMENT' ? 'View investment history' : 'View past transactions'
          }
          trailing="›"
          disabled={pending}
          onPress={onViewHistory}
        />
        {onDelete && (
          <SheetActionRow
            label="Delete account"
            tone="warning"
            disabled={pending}
            onPress={onDelete}
          />
        )}
      </View>
    </BottomSheetFrame>
  );
}

export function AddAccountSheet({
  form,
  onChange,
  pending,
  error,
  onSave,
  onArchive,
  onDelete,
  onClose,
  accounts,
}: {
  accounts: ManagedAccount[];
  form: AccountForm;
  onChange: (form: AccountForm) => void;
  pending: boolean;
  error?: string;
  onSave: () => void;
  onArchive?: () => void;
  onDelete?: () => void;
  onClose: () => void;
}) {
  const insets = useSafeAreaInsets();
  const { width, height } = useWindowDimensions();
  const { kind } = form;
  const card = cardSettings(form);
  const [rememberedCard, setRememberedCard] = useState(card ?? emptyCardSettings);
  const changeCard = (settings: Partial<CreditCardSettings>) => {
    if (!card) return;
    const next = { ...card, ...settings };
    setRememberedCard(next);
    onChange({ ...form, kind: 'CREDIT_CARD', card: next });
  };
  const copy = {
    LIQUID: {
      namePlaceholder: 'Account name',
      openingLabel: 'Opening balance',
      createLabel: 'Create account',
      helperText: 'Currency is fixed after creation. Opening balance may be negative.',
    },
    CREDIT_CARD: {
      namePlaceholder: 'Account name',
      openingLabel: form.id ? 'Opening amount owed' : 'Owed now',
      createLabel: 'Create account',
      helperText:
        'This is the opening amount owed, before recorded transactions. A negative amount represents credit.',
    },
    INVESTMENT: {
      namePlaceholder: 'e.g. Savings Certificates, Stocks',
      openingLabel: 'Already invested (before tracking here)',
      createLabel: 'Create investment',
      helperText:
        'Use one Investment per asset type to hold recurring purchases (like yearly savings certificates or stocks). Leave 0 if funding it from a bank account via transfer. Currency is fixed after creation.',
    },
  }[kind];
  const { namePlaceholder, openingLabel, helperText } = copy;
  const submitLabel = form.id ? 'Save account' : copy.createLabel;
  const payers = accounts.filter((a) => isCardPayer(a) && a.id !== form.id);
  return (
    <AppSheet
      pending={pending}
      onDismiss={() => {
        if (!pending) onClose();
      }}
    >
      <SheetKeyboardAvoidingView style={{ width, maxHeight: height * 0.82 }}>
        <ScrollView
          style={{ flexGrow: 0 }}
          keyboardShouldPersistTaps="handled"
          contentContainerStyle={{
            padding: theme.spacing.indent,
            paddingBottom: insets.bottom + theme.spacing.indent,
            gap: theme.spacing.lg,
          }}
        >
          <Text style={{ color: colors.ink, fontSize: theme.type.heading, fontWeight: '700' }}>
            {form.id ? 'Edit account' : 'Add account'}
          </Text>
          <JoinedChoice
            value={kind}
            options={[
              { value: 'LIQUID', label: 'Account' },
              { value: 'CREDIT_CARD', label: 'Credit card' },
              { value: 'INVESTMENT', label: 'Investment' },
            ]}
            disabled={pending}
            onChange={(value) => {
              if (value === kind) return;
              const fields = {
                id: form.id,
                name: form.name,
                currencyCode: form.currencyCode,
                openingBalance:
                  form.id && (value === 'CREDIT_CARD') !== (kind === 'CREDIT_CARD')
                    ? reverseAmountSign(form.openingBalance)
                    : form.openingBalance,
              };
              onChange(withKind(fields, value, { ...rememberedCard, parentAccountId: null }));
            }}
          />
          <FormInput
            accessibilityLabel="Account name"
            placeholder={namePlaceholder}
            placeholderTextColor={colors.muted}
            value={form.name}
            onChangeText={(name) => onChange({ ...form, name })}
            maxLength={100}
            editable={!pending}
          />
          <FormInput
            accessibilityLabel="Currency code"
            placeholder="Currency (e.g. BDT)"
            placeholderTextColor={colors.muted}
            value={form.currencyCode}
            onChangeText={(currencyCode) => onChange({ ...form, currencyCode })}
            autoCapitalize="characters"
            maxLength={3}
            editable={!pending && !form.id}
          />
          {kind === 'INVESTMENT' && <Text style={{ color: colors.muted }}>{openingLabel}</Text>}
          <FormInput
            accessibilityLabel={openingLabel}
            placeholder={openingLabel}
            placeholderTextColor={colors.muted}
            value={form.openingBalance}
            onChangeText={(openingBalance) => onChange({ ...form, openingBalance })}
            keyboardType="numbers-and-punctuation"
            editable={!pending}
          />
          {card && (
            <>
              {payers.length > 0 && (
                <>
                  <Text style={{ color: colors.muted }}>Pays from · optional</Text>
                  <AccountChoices>
                    {payers.map((account) => {
                      const selected = account.id === card.parentAccountId;
                      return (
                        <AccountChoices.Chip
                          key={account.id}
                          account={account}
                          selected={selected}
                          disabled={pending}
                          style={{ backgroundColor: colors.raised }}
                          onPress={() =>
                            changeCard({ parentAccountId: selected ? null : account.id })
                          }
                        />
                      );
                    })}
                  </AccountChoices>
                </>
              )}
              <FormInput
                accessibilityLabel="Statement day"
                placeholder="Statement day · optional (1–31)"
                value={String(card.statementDay ?? '')}
                keyboardType="number-pad"
                editable={!pending}
                onChangeText={(value) => changeCard({ statementDay: value ? Number(value) : null })}
              />
              <FormInput
                accessibilityLabel="Due day"
                placeholder="Due day · optional (1–31)"
                value={String(card.dueDay ?? '')}
                keyboardType="number-pad"
                editable={!pending}
                onChangeText={(value) => changeCard({ dueDay: value ? Number(value) : null })}
              />
            </>
          )}
          <Text style={{ color: colors.muted }}>{helperText}</Text>
          {error && (
            <Text selectable accessibilityRole="alert" style={{ color: colors.negative }}>
              {error}
            </Text>
          )}
          <FormButton label={submitLabel} loading={pending} onPress={onSave} />
          {onArchive && (
            <FormButton
              label={kind === 'INVESTMENT' ? 'Archive investment' : 'Archive account'}
              variant="danger"
              disabled={pending}
              onPress={onArchive}
            />
          )}
          {onDelete && (
            <FormButton
              label={kind === 'INVESTMENT' ? 'Delete investment' : 'Delete account'}
              variant="danger"
              disabled={pending}
              onPress={onDelete}
            />
          )}
          <FormButton label="Cancel" variant="secondary" disabled={pending} onPress={onClose} />
        </ScrollView>
      </SheetKeyboardAvoidingView>
    </AppSheet>
  );
}
