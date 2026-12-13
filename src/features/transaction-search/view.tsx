import { useState, type ReactNode } from 'react';
import { router } from 'expo-router';
import {
  KeyboardAvoidingView,
  Modal,
  Pressable,
  ScrollView,
  Text,
  TextInput,
  View,
  type ViewStyle,
} from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { Skeleton } from '@/components/loading';
import { SearchField } from '@/components/search-field';
import { ListError, TransactionList, TransactionListSkeleton } from '@/components/transaction-list';
import { listGutter } from '@/components/transaction-row';
import type { ManagedCategory } from '@/lib/categories';
import type { Account } from '@/lib/database';
import { listRow, searchSections, type ListRecord } from '@/lib/transaction-list';
import {
  parseAmountMinor,
  validDate,
  type CurrencySum,
  type SearchFilters,
  type SearchTotals,
} from '@/lib/transaction-search';
import { countLabel, formatMoney, formatUnsignedMoney } from '@/lib/transaction-format';
import { shortDay } from '@/lib/periods';
import type { TagCount } from '@/lib/tag-entry';
import { theme } from '@/theme';

const colors = theme.colors;
export const initialFilters: SearchFilters = {
  query: '',
  type: 'ALL',
  accountId: null,
  categoryId: null,
  tagId: null,
  datePreset: 'ANY',
  startDate: '',
  endDate: '',
  amountMode: 'ANY',
  amount: '',
  maximum: '',
};
const dates: { value: SearchFilters['datePreset']; label: string }[] = [
  { value: 'ANY', label: 'Any date' },
  { value: 'TODAY', label: 'Today' },
  { value: 'LAST_7_DAYS', label: 'Last 7 days' },
  { value: 'THIS_MONTH', label: 'This month' },
  { value: 'CUSTOM', label: 'Custom range' },
];
const modes: { value: SearchFilters['amountMode']; label: string }[] = [
  { value: 'ANY', label: 'Any' },
  { value: 'EQUAL', label: 'Equal' },
  { value: 'GREATER', label: 'Greater than' },
  { value: 'LESS', label: 'Less than' },
  { value: 'BETWEEN', label: 'Between' },
];
const types: SearchFilters['type'][] = ['ALL', 'EXPENSE', 'INCOME', 'TRANSFER'];
const inputStyle = {
  backgroundColor: colors.raised,
  color: colors.text,
  padding: 12,
  borderRadius: theme.radius.control,
} as const;

function Choice({
  label,
  detail,
  selected,
  onPress,
}: {
  label: string;
  /** A muted count after the label. */
  detail?: string;
  selected: boolean;
  onPress: () => void;
}) {
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={[label, detail].filter(Boolean).join(', ')}
      accessibilityState={{ selected }}
      onPress={onPress}
      style={{
        paddingHorizontal: 13,
        paddingVertical: 10,
        borderRadius: theme.radius.control,
        backgroundColor: selected ? colors.selected : colors.raised,
      }}
    >
      <Text style={{ color: selected ? colors.onSelected : colors.text }}>
        {label}
        {detail && (
          <Text style={{ color: selected ? colors.onSelected : colors.muted }}> {detail}</Text>
        )}
      </Text>
    </Pressable>
  );
}

function RetryRow({
  message,
  label = 'Retry',
  retry,
}: {
  message: string;
  label?: string;
  retry: () => void;
}) {
  return (
    <View style={{ gap: 8 }}>
      <Text accessibilityRole="alert" selectable style={{ color: colors.warning }}>
        {message}
      </Text>
      <View style={{ flexDirection: 'row' }}>
        <Choice label={label} selected={false} onPress={retry} />
      </View>
    </View>
  );
}

export function SearchLayout({ children }: { children: ReactNode }) {
  return <View style={{ flex: 1, backgroundColor: colors.background }}>{children}</View>;
}

/** The fixed header above the results. It stays mounted while the results load or fail. */
export function SearchHeader({
  query,
  filterCount,
  onQuery,
  onEditFilters,
  chips,
}: {
  query: string;
  filterCount: number;
  onQuery: (query: string) => void;
  onEditFilters: () => void;
  chips: ReactNode;
}) {
  return (
    <View style={{ gap: 10, paddingHorizontal: listGutter, paddingTop: 12, paddingBottom: 4 }}>
      <SearchField
        value={query}
        label="Search transactions"
        placeholder="Search note, category, account or tag"
        filterLabel="Edit filters"
        filterCount={filterCount}
        onChange={onQuery}
        onOpenFilters={onEditFilters}
      />
      {chips}
    </View>
  );
}

function pathOf(categories: ManagedCategory[], category: ManagedCategory) {
  const byId = new Map(categories.map((item) => [item.id, item]));
  const names = [category.name];
  const seen = new Set([category.id]);
  let parent = category.parentId == null ? undefined : byId.get(category.parentId);
  while (parent && !seen.has(parent.id)) {
    names.unshift(parent.name);
    seen.add(parent.id);
    parent = parent.parentId == null ? undefined : byId.get(parent.parentId);
  }
  return names.join(' › ');
}

/** The name of the tag that filters the results, or `undefined` until the tags are ready. */
export const filterTagName = (filters: SearchFilters, tags?: TagCount[]) =>
  tags?.find((tag) => tag.id === filters.tagId)?.name;

/**
 * The filters in use, apart from the search text. A tag, category or account shows
 * "Selected" until its list is ready.
 */
export function activeFilters(
  filters: SearchFilters,
  accounts?: Account[],
  categories?: ManagedCategory[],
  tags?: TagCount[],
): { label: string; clear: Partial<SearchFilters> }[] {
  const active: { label: string; clear: Partial<SearchFilters> }[] = [];
  if (filters.tagId != null)
    active.push({
      label: `Tag: ${filterTagName(filters, tags) ?? 'Selected'}`,
      clear: { tagId: null },
    });
  if (filters.datePreset !== 'ANY')
    active.push({
      label: `Date: ${dates.find((d) => d.value === filters.datePreset)?.label}`,
      clear: { datePreset: 'ANY', startDate: '', endDate: '' },
    });
  if (filters.categoryId != null) {
    const category = categories?.find((item) => item.id === filters.categoryId);
    active.push({
      label: `Category: ${category ? pathOf(categories!, category) : 'Selected'}`,
      clear: { categoryId: null },
    });
  }
  if (filters.accountId !== null)
    active.push({
      label: `Account: ${accounts?.find((a) => a.id === filters.accountId)?.name ?? 'Selected'}`,
      clear: { accountId: null },
    });
  if (filters.type !== 'ALL')
    active.push({ label: `Type: ${filters.type.toLowerCase()}`, clear: { type: 'ALL' } });
  if (filters.amountMode !== 'ANY')
    active.push({
      label: `Amount: ${modes.find((m) => m.value === filters.amountMode)?.label} ${filters.amount}${filters.amountMode === 'BETWEEN' ? `–${filters.maximum}` : ''}`,
      clear: { amountMode: 'ANY', amount: '', maximum: '' },
    });
  return active;
}

/** Each chip removes its filter. */
export function ActiveFilterChips({
  active,
  onClear,
}: {
  active: ReturnType<typeof activeFilters>;
  onClear: (clear: Partial<SearchFilters>) => void;
}) {
  if (active.length === 0) return null;
  return (
    <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 7 }}>
      {active.map(({ label, clear }) => (
        <Choice key={label} label={`${label} ×`} selected onPress={() => onClear(clear)} />
      ))}
    </View>
  );
}

/** "50+ results · 44 BDT · 6 USD loaded" */
export function countText(rows: ListRecord[], hasMore: boolean) {
  const count = countLabel(rows.length, 'result', 'results', hasMore);
  if (rows.length === 0) return count;
  const currencies = [...new Set(rows.map((r) => r.currencyCode))].map(
    (currency) => `${rows.filter((r) => r.currencyCode === currency).length} ${currency}`,
  );
  return `${count} · ${currencies.join(' · ')}${hasMore ? ' loaded' : ''}`;
}

/** The count of the results, with an optional action at its end. */
export function CountBar({ children }: { children: ReactNode }) {
  return (
    <View
      style={{
        flexDirection: 'row',
        alignItems: 'center',
        justifyContent: 'space-between',
        gap: 8,
        minHeight: 44,
        paddingHorizontal: listGutter,
      }}
    >
      {children}
    </View>
  );
}

export function CountText({ children }: { children: string }) {
  return (
    <Text style={{ color: colors.muted, fontSize: 13, fontVariant: ['tabular-nums'] }}>
      {children}
    </Text>
  );
}

const sumText = (sums: CurrencySum[], format: (minor: number, currency: string) => string) =>
  sums.map((sum) => format(sum.amountMinor, sum.currencyCode)).join(' · ');

/** Old totals are dim and hidden from screen readers, as the old rows are. */
function OldTotals({
  stale,
  style,
  children,
}: {
  stale: boolean;
  style?: ViewStyle;
  children: ReactNode;
}) {
  return (
    <View
      style={[style, { opacity: stale ? 0.4 : 1 }]}
      accessibilityElementsHidden={stale}
      importantForAccessibility={stale ? 'no-hide-descendants' : 'auto'}
    >
      {children}
    </View>
  );
}

/**
 * The count bar of a tag filter: the count of all results and their date span, then the sum
 * of the Expenses and of the Incomes in each Currency. It dims with the rows while it is old.
 */
export function TagTotals({
  totals,
  stale,
  action,
}: {
  totals: SearchTotals;
  stale: boolean;
  action: ReactNode;
}) {
  const { count, firstDate, lastDate, spent, received } = totals;
  let span = '';
  if (firstDate !== null && lastDate !== null)
    span =
      firstDate === lastDate
        ? ` · ${shortDay(firstDate)}`
        : ` · ${shortDay(firstDate)} – ${shortDay(lastDate)}`;
  const text = { color: colors.muted, fontSize: 13, fontVariant: ['tabular-nums'] } as const;
  return (
    <View style={{ paddingBottom: 4 }}>
      <CountBar>
        <OldTotals stale={stale} style={{ flexShrink: 1 }}>
          <CountText>{`${countLabel(count, 'result', 'results')}${span}`}</CountText>
        </OldTotals>
        {action}
      </CountBar>
      {(spent.length > 0 || received.length > 0) && (
        <OldTotals
          stale={stale}
          style={{
            flexDirection: 'row',
            flexWrap: 'wrap',
            columnGap: 14,
            paddingHorizontal: listGutter,
          }}
        >
          {spent.length > 0 && (
            <Text style={text}>
              Spent{' '}
              <Text style={{ color: colors.text, fontWeight: '700' }}>
                {sumText(spent, formatUnsignedMoney)}
              </Text>
            </Text>
          )}
          {received.length > 0 && (
            <Text style={text}>
              Received{' '}
              <Text style={{ color: colors.accent, fontWeight: '700' }}>
                {sumText(received, (minor, currency) => formatMoney('INCOME', minor, currency))}
              </Text>
            </Text>
          )}
        </OldTotals>
      )}
    </View>
  );
}

export function ClearAllLink({ onPress }: { onPress: () => void }) {
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel="Clear all filters"
      onPress={onPress}
      style={{ minHeight: 44, justifyContent: 'center' }}
    >
      <Text style={{ color: colors.accent, fontWeight: '600', fontSize: 13 }}>Clear all</Text>
    </Pressable>
  );
}

const openReceipt = (id: number) =>
  router.push({ pathname: '/transaction/[id]', params: { id: String(id) } });

/**
 * The results under day headers with no totals, because a page or a filter holds only part
 * of a day.
 */
export function ResultsList({
  rows,
  filters,
  filterTag,
  stale,
  header,
  footer,
  onEndReached,
}: {
  rows: ListRecord[];
  filters: SearchFilters;
  /** The name of the tag that filters the results. */
  filterTag?: string;
  stale: boolean;
  header: ReactNode;
  footer: ReactNode;
  onEndReached: () => void;
}) {
  return (
    <TransactionList
      sections={searchSections(rows.map(listRow))}
      scope={{ face: 'plain', accountId: filters.accountId }}
      now={new Date()}
      query={filters.query}
      filterTag={filterTag}
      stale={stale}
      onOpen={openReceipt}
      keyboardShouldPersistTaps="handled"
      keyboardDismissMode="on-drag"
      contentContainerStyle={{ paddingBottom: 32 }}
      onEndReached={onEndReached}
      onEndReachedThreshold={0.5}
      header={header}
      footer={footer}
    />
  );
}

export function ResultsSkeleton() {
  return (
    <View>
      <CountBar>
        <Skeleton width={140} height={12} />
      </CountBar>
      <TransactionListSkeleton label="Loading results" />
    </View>
  );
}

export function ResultsError({ retry }: { retry: () => void }) {
  return <ListError message="Couldn’t load results" retry={retry} />;
}

function Section({ title, children }: { title: string; children: ReactNode }) {
  return (
    <View style={{ gap: 8, marginBottom: 16 }}>
      <Text style={{ color: colors.muted, fontWeight: '700' }}>{title}</Text>
      {children}
    </View>
  );
}

type DraftProps = {
  draft: SearchFilters;
  changeDraft: (patch: Partial<SearchFilters>) => void;
};

export function CategoryChoices({
  categories,
  draft,
  changeDraft,
  query,
  onQuery,
}: DraftProps & {
  categories: ManagedCategory[];
  query: string;
  onQuery: (query: string) => void;
}) {
  const [categoryWidth, setCategoryWidth] = useState(0);
  const [chipWidths, setChipWidths] = useState<Record<string, number>>({});
  const all = [{ id: null, name: 'All categories', type: '' }, ...categories];
  const choices = all.filter((c) =>
    (c.id === null ? c.name : pathOf(categories, c))
      .toLowerCase()
      .includes(query.trim().toLowerCase()),
  );
  const label = (c: (typeof all)[number]) =>
    c.id !== null ? `${pathOf(categories, c)} · ${c.type.toLowerCase()}` : c.name;
  const rows: (typeof all)[] = [[], []];
  let used = 0;
  let row = 0;
  for (const category of choices) {
    const width = chipWidths[String(category.id)];
    if (!categoryWidth || !width) continue;
    if (used && used + 8 + width > categoryWidth) {
      row++;
      used = 0;
    }
    if (row > 1) break;
    rows[row].push(category);
    used += (used ? 8 : 0) + width;
  }
  const overflow = choices.length > rows[0].length + rows[1].length;
  const chip = (c: (typeof all)[number]) => (
    <Choice
      key={String(c.id)}
      label={label(c)}
      selected={draft.categoryId === c.id}
      onPress={() => changeDraft({ categoryId: c.id })}
    />
  );
  return (
    <Section title="Category">
      <TextInput
        accessibilityLabel="Search categories"
        placeholder="Search categories"
        placeholderTextColor={colors.muted}
        value={query}
        onChangeText={onQuery}
        style={inputStyle}
      />
      <View onLayout={(event) => setCategoryWidth(event.nativeEvent.layout.width)}>
        <View
          pointerEvents="none"
          style={{ position: 'absolute', opacity: 0, flexDirection: 'row' }}
        >
          {all.map((c) => (
            <View
              key={String(c.id)}
              onLayout={(event) => {
                const width = event.nativeEvent.layout.width;
                setChipWidths((old) =>
                  old[String(c.id)] === width ? old : { ...old, [String(c.id)]: width },
                );
              }}
            >
              {chip(c)}
            </View>
          ))}
        </View>
        <View style={{ gap: 8 }}>
          {rows.map((items, index) => (
            <View key={index} style={{ flexDirection: 'row', gap: 8 }}>
              {items.map(chip)}
            </View>
          ))}
        </View>
        {choices.length === 0 && (
          <Text style={{ color: colors.muted, padding: 12 }}>No matching categories</Text>
        )}
        {overflow && (
          <Text style={{ color: colors.muted, fontSize: 12, paddingTop: 4 }}>
            Refine search to see more
          </Text>
        )}
      </View>
    </Section>
  );
}

/** One chip for each tag, with its count. The sheet leaves out the section when there are no tags. */
export function TagChoices({ tags, draft, changeDraft }: DraftProps & { tags: TagCount[] }) {
  if (!tags.length) return null;
  return (
    <Section title="Tag">
      <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}>
        {tags.map((tag) => (
          <Choice
            key={tag.id}
            label={`#${tag.name}`}
            detail={String(tag.count)}
            selected={draft.tagId === tag.id}
            onPress={() => changeDraft({ tagId: draft.tagId === tag.id ? null : tag.id })}
          />
        ))}
      </View>
    </Section>
  );
}

export function AccountChoices({
  accounts,
  draft,
  changeDraft,
}: DraftProps & { accounts: Account[] }) {
  return (
    <Section title="Account">
      <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}>
        <Choice
          label="All accounts"
          selected={draft.accountId === null}
          onPress={() => changeDraft({ accountId: null })}
        />
        {accounts.map((a) => (
          <Choice
            key={a.id}
            label={a.name}
            selected={draft.accountId === a.id}
            onPress={() => changeDraft({ accountId: a.id })}
          />
        ))}
      </View>
    </Section>
  );
}

function ChipSkeletons({ count }: { count: number }) {
  return (
    <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}>
      {Array.from({ length: count }, (_, key) => (
        <Skeleton key={key} width={88} height={40} borderRadius={12} />
      ))}
    </View>
  );
}

export function OptionsSkeleton() {
  return (
    <View
      accessibilityRole="progressbar"
      accessibilityLabel="Loading tags, categories and accounts"
    >
      <Section title="Category">
        <TextInput
          editable={false}
          accessible={false}
          placeholder="Search categories"
          placeholderTextColor={colors.muted}
          style={[inputStyle, { opacity: 0.55 }]}
        />
        <ChipSkeletons count={6} />
      </Section>
      <Section title="Account">
        <ChipSkeletons count={3} />
      </Section>
    </View>
  );
}

export function OptionsError({ retry }: { retry: () => void }) {
  return (
    <View style={{ marginBottom: 16 }}>
      <RetryRow
        message="Could not load tags, categories and accounts."
        label="Retry tags, categories and accounts"
        retry={retry}
      />
    </View>
  );
}

export function FilterModal({
  open,
  draft,
  changeDraft,
  options,
  onApply,
  onClearAll,
  onClose,
}: DraftProps & {
  open: boolean;
  options: ReactNode;
  onApply: () => void;
  onClearAll: () => void;
  onClose: () => void;
}) {
  const insets = useSafeAreaInsets();
  const dateValid =
    draft.datePreset !== 'CUSTOM' ||
    (validDate(draft.startDate ?? '') &&
      validDate(draft.endDate ?? '') &&
      draft.startDate! <= draft.endDate!);
  const firstAmount = parseAmountMinor(draft.amount ?? '');
  const maximum = parseAmountMinor(draft.maximum ?? '');
  const amountValid =
    draft.amountMode === 'ANY' ||
    (firstAmount !== null &&
      (draft.amountMode !== 'BETWEEN' || (maximum !== null && firstAmount <= maximum)));
  const valid = dateValid && amountValid;
  return (
    <Modal
      visible={open}
      transparent
      animationType="slide"
      statusBarTranslucent
      navigationBarTranslucent
      onRequestClose={onClose}
    >
      <KeyboardAvoidingView
        behavior={process.env.EXPO_OS === 'ios' ? 'padding' : 'height'}
        style={{ flex: 1, justifyContent: 'flex-end', backgroundColor: colors.scrim }}
      >
        <Pressable
          accessibilityLabel="Dismiss filters"
          accessibilityRole="button"
          onPress={onClose}
          style={{ flex: 1 }}
        />
        <View
          style={{
            backgroundColor: colors.surface,
            borderTopLeftRadius: 24,
            borderTopRightRadius: 24,
            maxHeight: '85%',
          }}
        >
          <ScrollView
            keyboardShouldPersistTaps="handled"
            keyboardDismissMode="on-drag"
            contentContainerStyle={{ padding: 20, paddingBottom: Math.max(insets.bottom, 16) }}
          >
            <Text style={{ color: colors.text, fontSize: 20, fontWeight: '700', marginBottom: 16 }}>
              Filter transactions
            </Text>
            <Section title="Date">
              <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}>
                {dates.map(({ value, label }) => (
                  <Choice
                    key={value}
                    label={label}
                    selected={draft.datePreset === value}
                    onPress={() => changeDraft({ datePreset: value })}
                  />
                ))}
              </View>
              {draft.datePreset === 'CUSTOM' && (
                <>
                  <Text style={{ color: colors.muted }}>YYYY-MM-DD</Text>
                  <View style={{ flexDirection: 'row', gap: 8 }}>
                    <TextInput
                      accessibilityLabel="Start date"
                      placeholder="Start YYYY-MM-DD"
                      placeholderTextColor={colors.muted}
                      value={draft.startDate}
                      onChangeText={(startDate) => changeDraft({ startDate })}
                      style={[inputStyle, { flex: 1, minWidth: 0 }]}
                    />
                    <TextInput
                      accessibilityLabel="End date"
                      placeholder="End YYYY-MM-DD"
                      placeholderTextColor={colors.muted}
                      value={draft.endDate}
                      onChangeText={(endDate) => changeDraft({ endDate })}
                      style={[inputStyle, { flex: 1, minWidth: 0 }]}
                    />
                  </View>
                  {!dateValid && (
                    <Text style={{ color: colors.warning }}>
                      Enter valid dates with start on or before end.
                    </Text>
                  )}
                </>
              )}
            </Section>
            {options}
            <Section title="Type">
              <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}>
                {types.map((type) => (
                  <Choice
                    key={type}
                    label={type === 'ALL' ? 'All types' : type.toLowerCase()}
                    selected={draft.type === type}
                    onPress={() => changeDraft({ type })}
                  />
                ))}
              </View>
            </Section>
            <Section title="Amount">
              <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}>
                {modes.map(({ value, label }) => (
                  <Choice
                    key={value}
                    label={label}
                    selected={draft.amountMode === value}
                    onPress={() => changeDraft({ amountMode: value })}
                  />
                ))}
              </View>
              <Text style={{ color: colors.muted, fontSize: 12 }}>
                Compared in each account&apos;s currency
              </Text>
              <View style={{ flexDirection: 'row', gap: 8 }}>
                <TextInput
                  accessibilityLabel={draft.amountMode === 'BETWEEN' ? 'Minimum' : 'Amount'}
                  accessibilityState={{ disabled: draft.amountMode === 'ANY' }}
                  editable={draft.amountMode !== 'ANY'}
                  placeholder={draft.amountMode === 'BETWEEN' ? 'Minimum' : 'Amount'}
                  placeholderTextColor={colors.muted}
                  keyboardType="decimal-pad"
                  value={draft.amount}
                  onChangeText={(amount) => changeDraft({ amount })}
                  style={[
                    inputStyle,
                    { flex: 1, minWidth: 0, opacity: draft.amountMode === 'ANY' ? 0.55 : 1 },
                  ]}
                />
                {draft.amountMode === 'BETWEEN' ? (
                  <TextInput
                    accessibilityLabel="Maximum"
                    placeholder="Maximum"
                    placeholderTextColor={colors.muted}
                    keyboardType="decimal-pad"
                    value={draft.maximum}
                    onChangeText={(value) => changeDraft({ maximum: value })}
                    style={[inputStyle, { flex: 1, minWidth: 0 }]}
                  />
                ) : (
                  <View style={{ flex: 1 }} />
                )}
              </View>
              {!amountValid && (
                <Text style={{ color: colors.warning }}>
                  {draft.amountMode === 'BETWEEN' && firstAmount !== null && maximum !== null
                    ? 'Minimum must not exceed maximum.'
                    : 'Enter an amount (up to 2 decimals).'}
                </Text>
              )}
            </Section>
            <View
              style={{ gap: 10, paddingTop: 12, borderTopWidth: 1, borderTopColor: colors.line }}
            >
              <Pressable
                accessibilityRole="button"
                accessibilityLabel="Show results"
                accessibilityState={{ disabled: !valid }}
                disabled={!valid}
                onPress={onApply}
                style={{
                  alignItems: 'center',
                  padding: 14,
                  borderRadius: 12,
                  backgroundColor: valid ? colors.accent : colors.raised,
                }}
              >
                <Text
                  style={{ color: valid ? colors.background : colors.muted, fontWeight: '700' }}
                >
                  Show results
                </Text>
              </Pressable>
              <View style={{ flexDirection: 'row', gap: 10 }}>
                <Pressable
                  accessibilityRole="button"
                  onPress={onClose}
                  style={{
                    flex: 1,
                    alignItems: 'center',
                    padding: 12,
                    borderRadius: 12,
                    borderWidth: 1,
                    borderColor: colors.line,
                  }}
                >
                  <Text style={{ color: colors.text }}>Cancel</Text>
                </Pressable>
                <Pressable
                  accessibilityRole="button"
                  onPress={onClearAll}
                  style={{
                    flex: 1,
                    alignItems: 'center',
                    padding: 12,
                    borderRadius: 12,
                    borderWidth: 1,
                    borderColor: colors.warning,
                  }}
                >
                  <Text style={{ color: colors.warning }}>Clear all</Text>
                </Pressable>
              </View>
            </View>
          </ScrollView>
        </View>
      </KeyboardAvoidingView>
    </Modal>
  );
}
