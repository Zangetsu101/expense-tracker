import { useState, type ReactNode } from 'react';
import NativeDatePicker from '@expo/ui/community/datetime-picker';
import { Stack } from 'expo-router';
import { Pressable, ScrollView, Text, useWindowDimensions, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { AppSheet } from '@/components/app-sheet';
import { FormButton } from '@/components/form-controls';
import { Skeleton } from '@/components/loading';
import type { ManagedAccount } from '@/lib/accounts';
import { dateFromEpochDay, epochDay } from '@/lib/database';
import {
  hasChildren,
  isAboveUsual,
  savingsRate,
  type CategoryShare,
  type CurrencyTotals,
} from '@/lib/report-presentation';
import { formatBalance } from '@/lib/transaction-format';
import type { AgainstUsual } from '@/lib/usual-spending';
import { pressableOpacity, theme } from '@/theme';
import { dayParts, monthNames } from '@/lib/periods';
import {
  matchingShortcut,
  shortcutRange,
  shortcuts,
  type RangeSettings,
  type ReportRange,
} from './range.ts';

export const c = theme.colors;

export function scopeLabel(account: ManagedAccount | undefined) {
  return account ? `${account.name} · ${account.currencyCode}` : 'All accounts';
}

export function Note({ children }: { children: ReactNode }) {
  return (
    <Text style={{ color: c.muted, fontSize: theme.type.caption, lineHeight: 18 }}>{children}</Text>
  );
}
export function Heading({ children }: { children: ReactNode }) {
  return (
    <Text
      accessibilityRole="header"
      style={{ color: c.text, fontSize: theme.type.heading, fontWeight: '700' }}
    >
      {children}
    </Text>
  );
}
export function Card({ children, gap = theme.spacing.md }: { children: ReactNode; gap?: number }) {
  return (
    <View
      style={{
        gap,
        backgroundColor: c.surface,
        padding: theme.spacing.lg,
        borderRadius: theme.radius.group,
        borderCurve: 'continuous',
      }}
    >
      {children}
    </View>
  );
}

/** A scrolling page with the theme background and a header title. */
export function ReportPage({
  title,
  headerTitle,
  sheet,
  children,
}: {
  title: string;
  headerTitle?: ReactNode;
  sheet?: ReactNode;
  children: ReactNode;
}) {
  const insets = useSafeAreaInsets();
  return (
    <View style={{ flex: 1, backgroundColor: c.background }}>
      <Stack.Screen
        options={{
          title,
          ...(headerTitle ? { headerTitle: () => headerTitle } : {}),
          headerStyle: { backgroundColor: c.background },
          headerTintColor: c.text,
        }}
      />
      <ScrollView
        contentInsetAdjustmentBehavior="automatic"
        contentContainerStyle={{
          padding: theme.spacing.xl,
          paddingBottom: insets.bottom + theme.spacing.xl,
          gap: theme.spacing.lg,
        }}
      >
        {children}
      </ScrollView>
      {sheet}
    </View>
  );
}

/** The label above a group of cards. */
export function SectionLabel({ children }: { children: ReactNode }) {
  return (
    <Text accessibilityRole="header" style={{ color: c.muted, fontSize: 13, fontWeight: '600' }}>
      {children}
    </Text>
  );
}

const longDay = (day: number) => {
  const { year, month, date } = dayParts(day);
  return `${date} ${monthNames[month].slice(0, 3)} ${year}`;
};

function DateField({
  label,
  day,
  open,
  onOpen,
}: {
  label: string;
  day: number;
  open: boolean;
  onOpen: () => void;
}) {
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={`${label}, ${longDay(day)}`}
      accessibilityState={{ expanded: open }}
      onPress={onOpen}
      style={({ pressed }) => ({
        flex: 1,
        minHeight: 56,
        justifyContent: 'center',
        paddingHorizontal: theme.spacing.md,
        borderWidth: 1,
        borderColor: open ? c.accent : c.line,
        borderRadius: theme.radius.control,
        borderCurve: 'continuous',
        opacity: pressed ? 0.65 : 1,
      })}
    >
      <Note>{label}</Note>
      <Text style={{ color: c.text, fontWeight: '700', fontVariant: ['tabular-nums'] }}>
        {longDay(day)}
      </Text>
    </Pressable>
  );
}

export function Chip({
  label,
  selected,
  onPress,
}: {
  label: string;
  selected: boolean;
  onPress: () => void;
}) {
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={label}
      accessibilityState={{ selected }}
      onPress={onPress}
      style={({ pressed }) => ({
        minHeight: 40,
        justifyContent: 'center',
        paddingHorizontal: theme.spacing.md,
        borderWidth: 1,
        borderColor: selected ? c.accent : c.line,
        borderRadius: 20,
        opacity: pressed ? 0.65 : 1,
      })}
    >
      <Text style={{ color: selected ? c.accent : c.text, fontSize: theme.type.detail }}>
        {label}
      </Text>
    </Pressable>
  );
}

export function StepButton({
  label,
  text,
  disabled = false,
  onPress,
}: {
  label: string;
  text: string;
  disabled?: boolean;
  onPress: () => void;
}) {
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={label}
      accessibilityState={{ disabled }}
      disabled={disabled}
      onPress={onPress}
      style={({ pressed }) => ({
        width: theme.controlHeight,
        height: theme.controlHeight,
        borderRadius: 24,
        backgroundColor: c.raised,
        alignItems: 'center',
        justifyContent: 'center',
        opacity: pressableOpacity({ disabled, pressed }, { disabled: 0.3, pressed: 0.65 }),
      })}
    >
      <Text style={{ color: c.text, fontSize: 20 }}>{text}</Text>
    </Pressable>
  );
}

/**
 * The From and To dates are the main control. A shortcut fills both dates and closes the sheet.
 * The first month of the fiscal year is set here, as Home sets the start day of the month in its sheet.
 */
export function RangeSheet({
  range,
  today,
  settings,
  onChange,
  onFiscalStart,
  savingFiscalStart,
  onClose,
}: {
  range: ReportRange;
  today: number;
  settings: RangeSettings;
  onChange: (range: ReportRange) => void;
  onFiscalStart: (month: number) => void;
  savingFiscalStart: boolean;
  onClose: () => void;
}) {
  const { width } = useWindowDimensions();
  const insets = useSafeAreaInsets();
  const [picking, setPicking] = useState<'from' | 'to' | null>(null);
  const selected = matchingShortcut(range, today, settings);
  const last = range.end - 1;
  const pick = (date: Date) => {
    const day = epochDay(date);
    if (picking === 'from') onChange({ start: day, end: Math.max(day, last) + 1 });
    else onChange({ start: Math.min(range.start, day), end: day + 1 });
    setPicking(null);
  };
  return (
    <AppSheet pending={false} onDismiss={onClose}>
      <View
        style={{
          width,
          backgroundColor: c.surface,
          padding: theme.spacing.xl,
          paddingBottom: insets.bottom + theme.spacing.indent,
          gap: theme.spacing.lg,
          borderTopLeftRadius: 24,
          borderTopRightRadius: 24,
        }}
      >
        <View style={{ flexDirection: 'row', alignItems: 'center' }}>
          <View style={{ flex: 1 }}>
            <Heading>Range</Heading>
          </View>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="Done"
            onPress={onClose}
            style={{ minHeight: theme.controlHeight, justifyContent: 'center' }}
          >
            <Text style={{ color: c.accent, fontSize: theme.type.body }}>Done</Text>
          </Pressable>
        </View>
        <View style={{ flexDirection: 'row', gap: theme.spacing.sm }}>
          <DateField
            label="From"
            day={range.start}
            open={picking === 'from'}
            onOpen={() => setPicking('from')}
          />
          <DateField
            label="To"
            day={last}
            open={picking === 'to'}
            onOpen={() => setPicking('to')}
          />
        </View>
        {picking && (
          <View style={{ gap: theme.spacing.sm }}>
            <NativeDatePicker
              value={dateFromEpochDay(picking === 'from' ? range.start : last)}
              mode="date"
              display={process.env.EXPO_OS === 'ios' ? 'inline' : 'default'}
              presentation={process.env.EXPO_OS === 'android' ? 'dialog' : 'inline'}
              accentColor={c.accent}
              {...(process.env.EXPO_OS === 'ios' ? { themeVariant: 'dark' as const } : {})}
              onValueChange={(_, date) => pick(date)}
              onDismiss={() => setPicking(null)}
            />
            {process.env.EXPO_OS !== 'android' && (
              <FormButton
                variant="secondary"
                label="Close date picker"
                onPress={() => setPicking(null)}
              />
            )}
          </View>
        )}
        <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: theme.spacing.sm }}>
          {shortcuts.map(({ key, label }) => (
            <Chip
              key={key}
              label={label}
              selected={selected === key}
              onPress={() => {
                onChange(shortcutRange(key, today, settings));
                onClose();
              }}
            />
          ))}
        </View>
        <View
          style={{
            flexDirection: 'row',
            alignItems: 'center',
            gap: theme.spacing.md,
            borderTopWidth: 1,
            borderColor: c.line,
            paddingTop: theme.spacing.md,
          }}
        >
          <View style={{ flex: 1 }}>
            <Text style={{ color: c.text }}>Fiscal year starts in</Text>
            <Note>The month that your year begins</Note>
          </View>
          <StepButton
            label="Earlier month"
            text="−"
            disabled={savingFiscalStart}
            onPress={() => onFiscalStart((settings.fiscalStart + 11) % 12)}
          />
          <Text style={{ color: c.text, fontWeight: '700', minWidth: 84, textAlign: 'center' }}>
            {monthNames[settings.fiscalStart]}
          </Text>
          <StepButton
            label="Later month"
            text="+"
            disabled={savingFiscalStart}
            onPress={() => onFiscalStart((settings.fiscalStart + 1) % 12)}
          />
        </View>
      </View>
    </AppSheet>
  );
}

/** All choices stay in view, so one tap changes the choice. */
export function SegmentedSwitch<T extends string | number>({
  options,
  selected,
  onSelect,
  fontSize = theme.type.body,
}: {
  options: { value: T; text: string; label: string }[];
  selected: T;
  onSelect: (value: T) => void;
  fontSize?: number;
}) {
  return (
    <View
      accessibilityRole="radiogroup"
      style={{
        flexDirection: 'row',
        backgroundColor: c.surface,
        borderRadius: theme.radius.control,
        padding: 3,
      }}
    >
      {options.map((option) => (
        <Pressable
          key={option.value}
          accessibilityRole="radio"
          accessibilityLabel={option.label}
          accessibilityState={{ checked: option.value === selected }}
          onPress={() => onSelect(option.value)}
          style={{
            flex: 1,
            minHeight: 40,
            alignItems: 'center',
            justifyContent: 'center',
            borderRadius: 9,
            backgroundColor: option.value === selected ? c.selected : 'transparent',
          }}
        >
          <Text
            style={{
              color: c.text,
              fontSize,
              fontWeight: option.value === selected ? '700' : '400',
            }}
          >
            {option.text}
          </Text>
        </Pressable>
      ))}
    </View>
  );
}

function SummaryLine({
  label,
  amount,
  currency,
}: {
  label: string;
  amount: number;
  currency: string;
}) {
  const net = label === 'Net';
  const text = formatBalance(amount, currency);
  return (
    <View
      style={{
        flexDirection: 'row',
        flexWrap: 'wrap',
        justifyContent: 'space-between',
        gap: theme.spacing.sm,
        ...(net ? { borderTopWidth: 1, borderColor: c.line, paddingTop: theme.spacing.sm } : {}),
      }}
    >
      <Text style={{ color: net ? c.text : c.muted, fontWeight: net ? '700' : '400' }}>
        {label}
      </Text>
      <Text
        selectable
        accessibilityLabel={`${label}, ${text}`}
        style={{
          color: label === 'Income' ? c.accent : c.text,
          fontVariant: ['tabular-nums'],
          fontWeight: net ? '700' : '500',
        }}
      >
        {text}
      </Text>
    </View>
  );
}

export type SavingsMonth = {
  name: string;
  incomeMinor: number;
  expenseMinor: number;
  isPageMonth: boolean;
};

const clampPercent = (percent: number) => Math.min(100, Math.max(0, percent));

const rateText = (rate: number | null, noIncome = 'No Income') =>
  rate === null ? noIncome : `${rate < 0 ? '−' : ''}${Math.abs(rate)}%`;

function SavingsBars({ savingsMonths }: { savingsMonths: SavingsMonth[] }) {
  const rates = savingsMonths.map((month) => savingsRate(month.incomeMinor, month.expenseMinor));
  const fullBarRate = Math.max(1, ...rates.map((rate) => clampPercent(rate ?? 0)));
  const label = savingsMonths
    .map((month, index) => `${month.name} ${rateText(rates[index], 'no Income')}`)
    .join(', ');
  return (
    <View
      accessible
      accessibilityLabel={`Savings rate by month: ${label}`}
      style={{ flexDirection: 'row', alignItems: 'flex-end', gap: 3, height: 24 }}
    >
      {rates.map((rate, index) => (
        <View
          key={savingsMonths[index].name}
          style={{
            width: 7,
            height: (clampPercent(rate ?? 0) / fullBarRate) * 24,
            borderRadius: 1.5,
            backgroundColor: c.accent,
            opacity: savingsMonths[index].isPageMonth ? 1 : 0.4,
          }}
        />
      ))}
    </View>
  );
}

function SavingsLine({
  totals,
  savingsMonths,
}: {
  totals: CurrencyTotals;
  savingsMonths: SavingsMonth[] | null;
}) {
  const rate = savingsRate(totals.incomeMinor, totals.expenseMinor);
  const text = rateText(rate);
  return (
    <View
      style={{
        flexDirection: 'row',
        justifyContent: 'space-between',
        alignItems: 'center',
        gap: theme.spacing.sm,
      }}
    >
      <Text style={{ color: c.muted }}>Savings rate</Text>
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: theme.spacing.sm }}>
        {savingsMonths && rate !== null && <SavingsBars savingsMonths={savingsMonths} />}
        <Text
          accessibilityLabel={`Savings rate, ${text}`}
          style={{
            color: rate === null ? c.muted : c.accent,
            fontWeight: rate === null ? '400' : '700',
            fontVariant: ['tabular-nums'],
          }}
        >
          {text}
        </Text>
      </View>
    </View>
  );
}

/** A parent and its own Expenses can have the same id, so each level has its own map. */
export type Marks = {
  parents: Map<number | null, AgainstUsual>;
  children: Map<number | null, AgainstUsual>;
};
export const categoryName = (name: string | null) => name ?? 'Uncategorized';

const markStyle = { color: c.warning, fontSize: theme.type.caption };

export function AboveUsualArrow() {
  return (
    <Text accessibilityLabel="above usual month" style={markStyle}>
      {' ▲'}
    </Text>
  );
}

/** The empty track of a thin bar. Its children are the parts of the bar. */
export function BarTrack({ children }: { children: ReactNode }) {
  return <View style={{ height: 6, borderRadius: 6, backgroundColor: c.raised }}>{children}</View>;
}

export function ShareBar({ percent, quiet = false }: { percent: number; quiet?: boolean }) {
  return (
    <BarTrack>
      <View
        style={{
          width: `${clampPercent(percent)}%`,
          height: 6,
          borderRadius: theme.radius.elbow,
          backgroundColor: quiet ? c.selected : c.accent,
        }}
      />
    </BarTrack>
  );
}

/** Spending so far against the usual full period. The tick is the usual amount. */
export function Meter({
  nowMinor,
  usualMinor,
  warning = isAboveUsual({ nowMinor, usualMinor }),
}: AgainstUsual & { warning?: boolean }) {
  const scale = Math.max(nowMinor, usualMinor, 1);
  const percent = (minor: number) => `${(Math.max(0, minor) / scale) * 100}%` as const;
  return (
    <BarTrack>
      <View
        style={{
          position: 'absolute',
          left: 0,
          top: 0,
          bottom: 0,
          borderRadius: 6,
          width: percent(nowMinor),
          backgroundColor: warning ? c.warning : c.accent,
        }}
      />
      {usualMinor > 0 && (
        <View
          style={{
            position: 'absolute',
            left: percent(usualMinor),
            top: -4,
            bottom: -4,
            width: 2,
            marginLeft: -1,
            borderRadius: 1,
            backgroundColor: c.text,
          }}
        />
      )}
    </BarTrack>
  );
}

function AboveUsualLine({ mark, currency }: { mark: AgainstUsual; currency: string }) {
  const above = formatBalance(mark.nowMinor - mark.usualMinor, currency);
  return (
    <Text style={markStyle}>
      {mark.usualMinor <= 0
        ? 'Usually nothing in a month'
        : `${above} above your usual month of ${formatBalance(mark.usualMinor, currency)}`}
    </Text>
  );
}

export function ShareRow({
  row,
  currency,
  top,
  mark,
  toggle,
  small = false,
}: {
  row: CategoryShare;
  currency: string;
  top: number;
  mark: AgainstUsual | null;
  toggle?: { open: boolean };
  small?: boolean;
}) {
  const name = categoryName(row.name);
  return (
    <View style={{ gap: theme.spacing.sm }}>
      <View
        style={{ flexDirection: 'row', justifyContent: 'space-between', gap: theme.spacing.sm }}
      >
        <Text style={{ color: c.text, flex: 1, fontSize: small ? theme.type.detail : undefined }}>
          {name}
          {toggle && <Text style={{ color: c.accent }}>{toggle.open ? ' ▾' : ' ▸'}</Text>}
          {mark && <AboveUsualArrow />}
        </Text>
        <Text
          style={{
            color: c.text,
            fontVariant: ['tabular-nums'],
            fontSize: small ? theme.type.detail : undefined,
          }}
        >
          {formatBalance(row.amountMinor, currency)}
          {!toggle && row.id !== null && <Text style={{ color: c.accent }}> ›</Text>}
        </Text>
      </View>
      <ShareBar percent={top === 0 ? 0 : (row.amountMinor / Math.abs(top)) * 100} />
      {mark && <AboveUsualLine mark={mark} currency={currency} />}
    </View>
  );
}

/**
 * A tap on a parent Category opens it. A tap on a child Category, or on a Category with no
 * children, opens its Transactions. An open parent links to all of its Transactions.
 */
type TreeRow = { id: number | null; name: string | null; amountMinor: number };
type RowOptions = { toggle?: { open: boolean }; small: boolean };

/** A row that opens the Transactions of its Category. A row with no Category has no link. */
function CategoryLink({
  label,
  id,
  onOpenTransactions,
  children,
}: {
  label: string;
  id: number | null;
  onOpenTransactions: (categoryId: number) => void;
  children: ReactNode;
}) {
  if (id === null) return <View>{children}</View>;
  return (
    <Pressable
      accessibilityRole="link"
      accessibilityLabel={label}
      accessibilityHint="Shows its Transactions"
      onPress={() => onOpenTransactions(id)}
      style={({ pressed }) => ({ opacity: pressed ? 0.65 : 1 })}
    >
      {children}
    </Pressable>
  );
}

/** A parent Category that opens to show its children and a link to all of its Transactions. */
function ParentRow<R extends TreeRow>({
  row,
  label,
  renderRow,
  linkLabel,
  onOpenTransactions,
}: {
  row: R & { children: R[] };
  label: string;
  renderRow: (row: R, options: RowOptions) => ReactNode;
  linkLabel: (row: R) => string;
  onOpenTransactions: (categoryId: number) => void;
}) {
  const [open, setOpen] = useState(false);
  const id = row.id;
  return (
    <View style={{ gap: theme.spacing.md }}>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={label}
        accessibilityState={{ expanded: open }}
        onPress={() => setOpen((old) => !old)}
        style={({ pressed }) => ({ opacity: pressed ? 0.65 : 1 })}
      >
        {renderRow(row, { toggle: { open }, small: false })}
      </Pressable>
      {open && (
        <View
          style={{
            gap: theme.spacing.md,
            marginLeft: theme.spacing.md,
            paddingLeft: theme.spacing.md,
            borderLeftWidth: 2,
            borderColor: c.line,
          }}
        >
          {row.children.map((child) => (
            <CategoryLink
              key={child.id ?? 'none'}
              label={linkLabel(child)}
              id={child.id}
              onOpenTransactions={onOpenTransactions}
            >
              {renderRow(child, { small: true })}
            </CategoryLink>
          ))}
          {id !== null && (
            <Pressable
              accessibilityRole="link"
              onPress={() => onOpenTransactions(id)}
              style={{ minHeight: 40, justifyContent: 'center' }}
            >
              <Text style={{ color: c.accent, fontSize: theme.type.detail }}>
                All {categoryName(row.name)} Transactions ›
              </Text>
            </Pressable>
          )}
        </View>
      )}
    </View>
  );
}

/**
 * A tap on a parent Category opens it. A tap on a child Category, or on a Category with no
 * children, opens its Transactions. An open parent links to all of its Transactions.
 */
export function CategoryTree<R extends TreeRow>({
  rows,
  currency,
  renderRow,
  onOpenTransactions,
}: {
  rows: (R & { children: R[] })[];
  currency: string;
  /** Draws the inside of a row. Spending by category shows a bar; Movers shows the change. */
  renderRow: (row: R, options: RowOptions) => ReactNode;
  onOpenTransactions: (categoryId: number) => void;
}) {
  const label = (row: R) =>
    `${categoryName(row.name)}, ${formatBalance(row.amountMinor, currency)}`;
  return (
    <View style={{ gap: theme.spacing.lg }}>
      {rows.map((row) =>
        hasChildren(row) ? (
          <ParentRow
            key={row.id ?? 'none'}
            row={row}
            label={label(row)}
            renderRow={renderRow}
            linkLabel={label}
            onOpenTransactions={onOpenTransactions}
          />
        ) : (
          <CategoryLink
            key={row.id ?? 'none'}
            label={label(row)}
            id={row.id}
            onOpenTransactions={onOpenTransactions}
          >
            {renderRow(row, { small: false })}
          </CategoryLink>
        ),
      )}
    </View>
  );
}

export function SummaryView({
  totals,
  savingsMonths,
  muted,
  children,
}: {
  totals: CurrencyTotals;
  savingsMonths: SavingsMonth[] | null;
  muted: boolean;
  children: ReactNode;
}) {
  const currency = totals.currencyCode;
  return (
    <View
      accessibilityElementsHidden={muted}
      importantForAccessibility={muted ? 'no-hide-descendants' : 'auto'}
      style={{ gap: theme.spacing.lg, opacity: muted ? 0.4 : 1 }}
    >
      <Card>
        <Heading>Summary</Heading>
        <SummaryLine label="Income" amount={totals.incomeMinor} currency={currency} />
        <SummaryLine label="Expense" amount={totals.expenseMinor} currency={currency} />
        <SummaryLine label="Net" amount={totals.netMinor} currency={currency} />
        <SavingsLine totals={totals} savingsMonths={savingsMonths} />
        {!!totals.investedMinor && (
          <View
            style={{ borderTopWidth: 1, borderStyle: 'dashed', borderColor: c.line, paddingTop: 8 }}
          >
            <SummaryLine
              label={totals.investedMinor > 0 ? 'Invested' : 'Withdrawn from investments'}
              amount={Math.abs(totals.investedMinor)}
              currency={currency}
            />
          </View>
        )}
      </Card>
      {children}
    </View>
  );
}

export function TotalsSkeleton() {
  return (
    <View
      accessibilityRole="progressbar"
      accessibilityLabel="Loading reports"
      style={{ gap: theme.spacing.lg }}
    >
      <Card>
        <Heading>Summary</Heading>
        {['Income', 'Expense', 'Net', 'Savings rate'].map((label) => (
          <View key={label} style={{ flexDirection: 'row', justifyContent: 'space-between' }}>
            <Text style={{ color: c.muted }}>{label}</Text>
            <Skeleton width={72} />
          </View>
        ))}
      </Card>
      <Card gap={theme.spacing.lg}>
        <Heading>Spending by category</Heading>
        {[0, 1].map((row) => (
          <View key={row} style={{ gap: theme.spacing.sm }}>
            <Skeleton width="45%" />
            <Skeleton width="100%" height={6} borderRadius={theme.radius.elbow} />
          </View>
        ))}
      </Card>
    </View>
  );
}

export function ExcludedNote() {
  return (
    <Note>
      Transfers and Transactions marked Exclude report are left out of Income, Expense and spending.
    </Note>
  );
}

export function LoadError({ message, retry }: { message: string; retry: () => void }) {
  return (
    <View style={{ gap: theme.spacing.md }}>
      <Text selectable accessibilityRole="alert" style={{ color: c.warning }}>
        {message}
      </Text>
      <FormButton variant="secondary" label="Retry" onPress={retry} />
    </View>
  );
}

type Read = { error: Error | null; isFetching: boolean; refetch: () => Promise<unknown> };

/** A line with Retry when the refresh of one of `reads` failed. Retry reads each failed one again. */
export function ReadsRefreshAlert({ title, reads }: { title: string; reads: Read[] }) {
  const failed = reads.filter((read) => read.error && !read.isFetching);
  if (failed.length === 0) return null;
  const retry = () => {
    for (const read of failed) void read.refetch();
  };
  return <RefreshAlert message={`Could not refresh ${title}.`} retry={retry} />;
}

export function RefreshAlert({
  message,
  retry,
  retryLabel,
}: {
  message: string;
  retry: () => void;
  /** The name of the Retry button, when the screen has more than one. */
  retryLabel?: string;
}) {
  return (
    <View style={{ flexDirection: 'row', alignItems: 'center', gap: theme.spacing.md }}>
      <Text accessibilityRole="alert" style={{ flex: 1, color: c.warning }}>
        {message}
      </Text>
      <FormButton
        variant="secondary"
        label="Retry"
        accessibilityLabel={retryLabel}
        onPress={retry}
      />
    </View>
  );
}
