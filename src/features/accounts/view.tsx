import { useState, type ReactNode } from 'react';
import { Link } from 'expo-router';
import { Pressable, ScrollView, StyleSheet, Text, useWindowDimensions, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { AppSheet } from '@/components/app-sheet';
import { AccountChoices } from '@/components/entry-choices';
import { FormButton, FormInput, JoinedChoice } from '@/components/form-controls';
import { Skeleton } from '@/components/loading';
import { SheetKeyboardAvoidingView } from '@/components/sheet-keyboard-avoiding-view';
import { reverseAmountSign, type ManagedAccount } from '@/lib/accounts';
import { billPhase, type CardBill } from '@/lib/credit-cards';
import { byMainCurrency, mainCurrencyOf } from '@/lib/currency';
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
  sectionHeader: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'baseline',
    paddingHorizontal: 4,
    gap: 8,
  },
  sectionTitle: {
    color: colors.ink,
    fontSize: 15,
    fontWeight: '700',
  },
  sectionMeta: {
    color: colors.muted,
    fontSize: 12,
    fontWeight: '600',
    fontVariant: ['tabular-nums'],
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

export type AccountForm = {
  id?: number;
  name: string;
  currencyCode: string;
  openingBalance: string;
  isCreditCard?: boolean;
  isInvestment?: boolean;
  parentAccountId?: number | null;
  statementDay?: number | null;
  dueDay?: number | null;
};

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
  const active = overview.accounts.filter((account) => !account.archived);
  if (active.length === 0) return null;

  const mainCurrency = mainCurrencyOf(active);
  const currencies = [...new Set(active.map((account) => account.currencyCode))].sort(
    byMainCurrency(mainCurrency),
  );
  const liquidAccounts = active.filter((account) => !account.card && !account.isInvestment);
  const cardAccounts = active.filter((account) => !!account.card);
  const investmentAccounts = active.filter((account) => !!account.isInvestment);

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
  const showRateAction =
    rateSetting.kind === 'active' &&
    (combinedLiquid !== null || needsDisplayRate(currencies, rate));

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
              accessibilityLabel={combinedLiquid !== null ? 'Display rate' : 'Set display rate'}
              onPress={onOpenDisplayRate}
              style={({ pressed }) => [styles.rateChip, { opacity: pressed ? 0.65 : 1 }]}
            >
              <Text style={styles.rateChipText}>
                {combinedLiquid !== null ? 'Display rate ›' : 'Set rate ›'}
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

function SectionFrame({
  title,
  meta,
  metaTone = 'muted',
  children,
}: {
  title: string;
  meta?: string;
  metaTone?: 'muted' | 'warning';
  children: ReactNode;
}) {
  return (
    <View style={styles.section}>
      <View style={styles.sectionHeader}>
        <Text style={styles.sectionTitle}>{title}</Text>
        {!!meta && (
          <Text style={[styles.sectionMeta, metaTone === 'warning' && { color: colors.negative }]}>
            {meta}
          </Text>
        )}
      </View>
      <View style={styles.insetGroup}>{children}</View>
    </View>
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

export function CashAndBanksSection({
  overview,
  disabled,
  onSelect,
}: {
  overview: AccountsOverview;
  disabled: boolean;
  onSelect: (account: ManagedAccount) => void;
}) {
  const accounts = overview.accounts.filter(
    (account) => !account.archived && !account.card && !account.isInvestment,
  );
  if (accounts.length === 0) return null;
  return (
    <SectionFrame title="Cash & banks" meta={countLabel(accounts.length, 'account', 'accounts')}>
      {accounts.map((account, index) => {
        const balance = overview.balances.get(account.id) ?? 0;
        return (
          <Pressable
            key={account.id}
            accessibilityRole="button"
            accessibilityLabel={account.name}
            disabled={disabled}
            onPress={() => onSelect(account)}
            style={({ pressed }) => [
              styles.insetRow,
              index > 0 && styles.rowDivider,
              { opacity: pressableOpacity({ disabled, pressed }, { disabled: 0.5, pressed: 0.7 }) },
            ]}
          >
            <View style={styles.rowLeft}>
              <View style={styles.rowNameLine}>
                <Text style={styles.rowName}>{account.name}</Text>
                {!!account.isFavorite && <FavoriteBadge />}
              </View>
              <Text style={styles.rowSub}>{account.currencyCode}</Text>
            </View>
            <Text
              selectable
              style={[styles.rowAmount, { color: balance < 0 ? colors.negative : colors.ink }]}
            >
              {formatBalance(balance, account.currencyCode)}
            </Text>
          </Pressable>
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
  onSelect: (account: ManagedAccount) => void;
}) {
  const cards = overview.accounts.filter((account) => !account.archived && !!account.card);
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
          <Pressable
            key={account.id}
            accessibilityRole="button"
            accessibilityLabel={account.name}
            disabled={disabled}
            onPress={() => onSelect(account)}
            style={({ pressed }) => [
              styles.insetRow,
              index > 0 && styles.rowDivider,
              { opacity: pressableOpacity({ disabled, pressed }, { disabled: 0.5, pressed: 0.7 }) },
            ]}
          >
            <View style={styles.rowLeft}>
              <View style={styles.rowNameLine}>
                <Text style={styles.rowName}>{account.name}</Text>
                {!!account.isFavorite && <FavoriteBadge />}
              </View>
              <Text style={styles.rowSub}>{cardSubtitle(bill, balance, account.currencyCode)}</Text>
            </View>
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
          </Pressable>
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
      <Pressable
        accessibilityRole="link"
        style={({ pressed }) => [
          styles.insetRow,
          !first && styles.rowDivider,
          { opacity: pressed ? 0.7 : 1 },
        ]}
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
      </Pressable>
    </Link>
  );
}

export function InvestmentGroup({ overview }: { overview: AccountsOverview }) {
  const active = overview.accounts.filter((account) => !account.archived && !!account.isInvestment);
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
  const archived = overview.accounts.filter((account) => !!account.archived);
  if (archived.length === 0) return null;
  const label = `Archived (${archived.length})`;
  const kindLabel = (account: ManagedAccount) => {
    if (account.card) return 'Credit card';
    if (account.isInvestment) return 'Investment';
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
            <Pressable
              key={account.id}
              accessibilityRole="button"
              accessibilityLabel={`${account.name}, archived`}
              disabled={disabled}
              onPress={() => onSelect(account)}
              style={({ pressed }) => [
                styles.insetRow,
                styles.rowDivider,
                {
                  opacity: pressableOpacity(
                    { disabled, pressed },
                    { disabled: 0.45, pressed: 0.7 },
                  ),
                },
              ]}
            >
              <View style={styles.rowLeft}>
                <Text style={[styles.rowName, { color: colors.muted }]}>{account.name}</Text>
                <Text style={styles.rowSub}>
                  {kindLabel(account)} · {account.currencyCode}
                </Text>
              </View>
              <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
                <Text style={[styles.rowAmount, { color: colors.muted, fontSize: 14 }]}>
                  {formatBalance(balance, account.currencyCode)}
                </Text>
                <Text style={{ color: colors.muted, fontSize: 16 }}>›</Text>
              </View>
            </Pressable>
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
  onClose,
}: {
  account: ManagedAccount;
  balance: number;
  bill?: CardBill;
  pending: boolean;
  error?: string;
  onViewTransactions: () => void;
  onSettleBill?: () => void;
  onFavorite: () => void;
  onEdit: () => void;
  onArchive: () => void;
  onClose: () => void;
}) {
  const insets = useSafeAreaInsets();
  const { width } = useWindowDimensions();
  const billMinor = bill?.billMinor ?? 0;
  const summary = account.card
    ? cardSubtitle(bill, balance, account.currencyCode)
    : `${account.currencyCode} · ${formatBalance(balance, account.currencyCode)}`;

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
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="View transactions"
            disabled={pending}
            onPress={onViewTransactions}
            style={({ pressed }) => [styles.actionRow, { opacity: pressed ? 0.65 : 1 }]}
          >
            <Text style={{ color: colors.ink, fontSize: 15, fontWeight: '500' }}>
              View transactions
            </Text>
            <Text accessible={false} style={{ color: colors.muted, fontSize: 16 }}>
              ›
            </Text>
          </Pressable>

          {!!account.card && billMinor > 0 && onSettleBill && (
            <Pressable
              accessibilityRole="button"
              accessibilityLabel={`Settle bill (${formatBalance(billMinor, account.currencyCode)})`}
              disabled={pending}
              onPress={onSettleBill}
              style={({ pressed }) => [
                styles.actionRow,
                styles.rowDivider,
                { opacity: pressed ? 0.65 : 1 },
              ]}
            >
              <Text style={{ color: colors.accent, fontSize: 15, fontWeight: '600' }}>
                Settle bill ({formatBalance(billMinor, account.currencyCode)})
              </Text>
              <Text accessible={false} style={{ color: colors.accent, fontSize: 16 }}>
                ›
              </Text>
            </Pressable>
          )}

          {!account.isFavorite && !account.isInvestment && (
            <Pressable
              accessibilityRole="button"
              accessibilityLabel="Set as Quick add favorite"
              disabled={pending}
              onPress={onFavorite}
              style={({ pressed }) => [
                styles.actionRow,
                styles.rowDivider,
                {
                  opacity: pressableOpacity(
                    { disabled: pending, pressed },
                    { disabled: 0.45, pressed: 0.65 },
                  ),
                },
              ]}
            >
              <Text style={{ color: colors.ink, fontSize: 15, fontWeight: '500' }}>
                Set as Quick add favorite
              </Text>
              <Text accessible={false} style={{ color: colors.accent, fontSize: 17 }}>
                ☆
              </Text>
            </Pressable>
          )}

          <Pressable
            accessibilityRole="button"
            accessibilityLabel="Edit details"
            disabled={pending}
            onPress={onEdit}
            style={({ pressed }) => [
              styles.actionRow,
              styles.rowDivider,
              { opacity: pressed ? 0.65 : 1 },
            ]}
          >
            <Text style={{ color: colors.ink, fontSize: 15, fontWeight: '500' }}>Edit details</Text>
            <Text accessible={false} style={{ color: colors.muted, fontSize: 16 }}>
              ›
            </Text>
          </Pressable>

          <Pressable
            accessibilityRole="button"
            accessibilityLabel="Archive account"
            disabled={pending}
            onPress={onArchive}
            style={({ pressed }) => [
              styles.actionRow,
              styles.rowDivider,
              { opacity: pressed ? 0.65 : 1 },
            ]}
          >
            <Text style={{ color: colors.warning, fontSize: 15, fontWeight: '600' }}>
              Archive account
            </Text>
          </Pressable>
        </View>
      </View>
    </AppSheet>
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
  const insets = useSafeAreaInsets();
  const { width } = useWindowDimensions();
  const warnings: string[] = [];
  if (balance !== 0) {
    warnings.push(
      account.card && balance < 0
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
      </View>
    </AppSheet>
  );
}

export function ArchivedAccountSheet({
  account,
  balance,
  pending,
  error,
  onRestore,
  onViewHistory,
  onClose,
}: {
  account: ManagedAccount;
  balance: number;
  pending: boolean;
  error?: string;
  onRestore: () => void;
  onViewHistory: () => void;
  onClose: () => void;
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
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="Restore account"
            disabled={pending}
            onPress={onRestore}
            style={({ pressed }) => [
              styles.actionRow,
              {
                opacity: pressableOpacity(
                  { disabled: pending, pressed },
                  { disabled: 0.45, pressed: 0.65 },
                ),
              },
            ]}
          >
            <Text style={{ color: colors.accent, fontSize: 15, fontWeight: '600' }}>
              Restore account
            </Text>
            <Text accessible={false} style={{ color: colors.accent, fontSize: 16 }}>
              ↺
            </Text>
          </Pressable>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={
              account.isInvestment ? 'View investment history' : 'View past transactions'
            }
            disabled={pending}
            onPress={onViewHistory}
            style={({ pressed }) => [
              styles.actionRow,
              styles.rowDivider,
              { opacity: pressed ? 0.65 : 1 },
            ]}
          >
            <Text style={{ color: colors.ink, fontSize: 15, fontWeight: '500' }}>
              {account.isInvestment ? 'View investment history' : 'View past transactions'}
            </Text>
            <Text accessible={false} style={{ color: colors.muted, fontSize: 16 }}>
              ›
            </Text>
          </Pressable>
        </View>
      </View>
    </AppSheet>
  );
}

export function AddAccountSheet({
  form,
  onChange,
  pending,
  error,
  onSave,
  onArchive,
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
  onClose: () => void;
}) {
  const insets = useSafeAreaInsets();
  const { width, height } = useWindowDimensions();
  type AccountKind = 'CARD' | 'INVESTMENT' | 'ACCOUNT';
  let kind: AccountKind = 'ACCOUNT';
  if (form.isCreditCard) kind = 'CARD';
  else if (form.isInvestment) kind = 'INVESTMENT';
  const copy = {
    ACCOUNT: {
      namePlaceholder: 'Account name',
      openingLabel: 'Opening balance',
      createLabel: 'Create account',
      helperText: 'Currency is fixed after creation. Opening balance may be negative.',
    },
    CARD: {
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
  const payers = accounts.filter(
    (a) => !a.archived && !a.card && !a.isInvestment && a.id !== form.id,
  );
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
              { value: 'ACCOUNT', label: 'Account' },
              { value: 'CARD', label: 'Credit card' },
              { value: 'INVESTMENT', label: 'Investment' },
            ]}
            disabled={pending}
            onChange={(value) => {
              if (value === kind) return;
              onChange({
                ...form,
                isCreditCard: value === 'CARD',
                isInvestment: value === 'INVESTMENT',
                parentAccountId: null,
                openingBalance:
                  form.id && (value === 'CARD') !== !!form.isCreditCard
                    ? reverseAmountSign(form.openingBalance)
                    : form.openingBalance,
              });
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
          {form.isInvestment && <Text style={{ color: colors.muted }}>{openingLabel}</Text>}
          <FormInput
            accessibilityLabel={openingLabel}
            placeholder={openingLabel}
            placeholderTextColor={colors.muted}
            value={form.openingBalance}
            onChangeText={(openingBalance) => onChange({ ...form, openingBalance })}
            keyboardType="numbers-and-punctuation"
            editable={!pending}
          />
          {form.isCreditCard && (
            <>
              {payers.length > 0 && (
                <>
                  <Text style={{ color: colors.muted }}>Pays from · optional</Text>
                  <AccountChoices>
                    {payers.map((account) => {
                      const selected = account.id === form.parentAccountId;
                      return (
                        <AccountChoices.Chip
                          key={account.id}
                          account={account}
                          selected={selected}
                          disabled={pending}
                          style={{ backgroundColor: colors.raised }}
                          onPress={() =>
                            onChange({ ...form, parentAccountId: selected ? null : account.id })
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
                value={String(form.statementDay ?? '')}
                keyboardType="number-pad"
                editable={!pending}
                onChangeText={(value) =>
                  onChange({ ...form, statementDay: value ? Number(value) : null })
                }
              />
              <FormInput
                accessibilityLabel="Due day"
                placeholder="Due day · optional (1–31)"
                value={String(form.dueDay ?? '')}
                keyboardType="number-pad"
                editable={!pending}
                onChangeText={(value) =>
                  onChange({ ...form, dueDay: value ? Number(value) : null })
                }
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
              label={form.isInvestment ? 'Archive investment' : 'Archive account'}
              variant="danger"
              disabled={pending}
              onPress={onArchive}
            />
          )}
          <FormButton label="Cancel" variant="secondary" disabled={pending} onPress={onClose} />
        </ScrollView>
      </SheetKeyboardAvoidingView>
    </AppSheet>
  );
}
