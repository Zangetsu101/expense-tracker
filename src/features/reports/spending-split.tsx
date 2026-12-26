import { Text, View } from 'react-native';
import type { SpendingEntry } from '@/lib/reports';
import { shortDay } from '@/lib/periods';
import type { CategoryShare, CurrencyTotals } from '@/lib/report-presentation';
import { formatBalance } from '@/lib/transaction-format';
import { theme } from '@/theme';
import {
  c,
  Card,
  CategoryTree,
  categoryName,
  Heading,
  Note,
  ShareBar,
  ShareRow,
  type Marks,
} from './view.tsx';

export type SpendingSplit = 'category' | 'tag' | 'size';

export const splitOptions: { value: SpendingSplit; text: string; label: string }[] = [
  { value: 'category', text: 'Category', label: 'Split by Category' },
  { value: 'tag', text: 'Tag', label: 'Split by Tag' },
  { value: 'size', text: 'Size', label: 'Split by Size' },
];

type TagSpending = { name: string; untagged: boolean; amountMinor: number; categories: string[] };

const noExpensesText = 'No Expenses in this range.';
const shownTickets = 5;
const smallExpenseShare = 0.01;
const shownSmallCategories = 3;
const shownTagCategories = 3;

const sumOf = <T,>(items: T[], value: (item: T) => number) =>
  items.reduce((sum, item) => sum + value(item), 0);
const amountOf = (item: { amountMinor: number }) => item.amountMinor;

/** Spending for each Tag, the largest first, and the Expenses with no Tag last. */
function tagSpending(entries: SpendingEntry[]): TagSpending[] {
  const tags = new Map<string | null, Map<string, number>>();
  for (const entry of entries) {
    for (const name of entry.tags.length > 0 ? entry.tags : [null]) {
      const categories = tags.get(name) ?? new Map<string, number>();
      const category = categoryName(entry.topName);
      categories.set(category, (categories.get(category) ?? 0) + entry.amountMinor);
      tags.set(name, categories);
    }
  }
  const rows = [...tags].map(([name, categories]) => ({
    name: name ?? 'No tag',
    untagged: name === null,
    amountMinor: sumOf([...categories.values()], (amount) => amount),
    categories: [...categories]
      .filter(([, amount]) => amount > 0)
      .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))
      .slice(0, shownTagCategories)
      .map(([category]) => category),
  }));
  return rows
    .filter((row) => row.amountMinor !== 0)
    .sort(
      (a, b) =>
        Number(a.untagged) - Number(b.untagged) ||
        b.amountMinor - a.amountMinor ||
        a.name.localeCompare(b.name),
    );
}

/** A reimbursement lowers its Expense only when both are in the range. */
function netExpenses(entries: SpendingEntry[]): SpendingEntry[] {
  const repaid = new Map<number, number>();
  for (const entry of entries)
    if (entry.expenseId !== null)
      repaid.set(entry.expenseId, (repaid.get(entry.expenseId) ?? 0) - entry.amountMinor);
  return entries
    .filter((entry) => entry.expenseId === null)
    .map((entry) => ({ ...entry, amountMinor: entry.amountMinor - (repaid.get(entry.id) ?? 0) }))
    .filter((entry) => entry.amountMinor > 0);
}

/** The largest of 1, 2 or 5 times a power of ten that is not more than `minor`. */
function roundDownToStep(minor: number): number {
  if (minor < 1) return 0;
  const power = 10 ** Math.floor(Math.log10(minor));
  const step = [5, 2, 1].find((value) => value * power <= minor) ?? 1;
  return step * power;
}

type SmallGroup = { name: string; count: number; amountMinor: number };

function smallStuff(expenses: SpendingEntry[], spendingMinor: number) {
  const limitMinor = roundDownToStep(spendingMinor * smallExpenseShare);
  const small = expenses.filter((entry) => entry.amountMinor < limitMinor);
  const groups = new Map<string, SmallGroup>();
  for (const entry of small) {
    const name = categoryName(entry.categoryName);
    const group = groups.get(name) ?? { name, count: 0, amountMinor: 0 };
    group.count += 1;
    group.amountMinor += entry.amountMinor;
    groups.set(name, group);
  }
  const sorted = [...groups.values()].sort(
    (a, b) => b.amountMinor - a.amountMinor || a.name.localeCompare(b.name),
  );
  const other = sorted.slice(shownSmallCategories);
  const otherHasTwoOrMore = other.length > 1;
  return {
    limitMinor,
    count: small.length,
    amountMinor: sumOf(small, amountOf),
    groups: otherHasTwoOrMore
      ? [
          ...sorted.slice(0, shownSmallCategories),
          {
            name: 'Other',
            count: sumOf(other, (group) => group.count),
            amountMinor: sumOf(other, amountOf),
          },
        ]
      : sorted,
  };
}

export function CategorySplit({
  totals,
  marks,
  onOpenTransactions,
}: {
  totals: CurrencyTotals;
  marks: Marks | null;
  onOpenTransactions: (categoryId: number) => void;
}) {
  const currency = totals.currencyCode;
  return (
    <Card gap={theme.spacing.lg}>
      {totals.categories.length === 0 ? (
        <Note>{noExpensesText}</Note>
      ) : (
        <CategoryTree<CategoryShare>
          rows={totals.categories}
          currency={currency}
          renderRow={(row, options) => (
            <ShareRow
              row={row}
              currency={currency}
              top={totals.categories[0]?.amountMinor ?? 0}
              mark={marks?.[options.small ? 'children' : 'parents'].get(row.id) ?? null}
              {...options}
            />
          )}
          onOpenTransactions={onOpenTransactions}
        />
      )}
      {marks && marks.parents.size + marks.children.size > 0 && (
        <Note>▲ shows a Category that is already a fifth or more above its usual full month.</Note>
      )}
    </Card>
  );
}

const plural = (count: number, word: string) => `${count} ${word}${count === 1 ? '' : 's'}`;
const addUp = (count: number) => (count === 1 ? 'adds up' : 'add up');
const rowLabel = (parts: string[]) => parts.filter(Boolean).join(', ');

function EntryRow({
  kind,
  name,
  detail,
  amount,
}: {
  kind: string;
  name: string;
  detail: string;
  amount: string;
}) {
  return (
    <View
      accessible
      accessibilityLabel={rowLabel([kind, name, amount, detail])}
      style={{ flexDirection: 'row', justifyContent: 'space-between', gap: theme.spacing.sm }}
    >
      <View style={{ flex: 1 }}>
        <Text style={{ color: c.text }}>{name}</Text>
        {!!detail && <Text style={{ color: c.muted, fontSize: theme.type.detail }}>{detail}</Text>}
      </View>
      <Text style={{ color: c.text, fontVariant: ['tabular-nums'] }}>{amount}</Text>
    </View>
  );
}

function TagRow({
  row,
  currency,
  largestMinor,
}: {
  row: TagSpending;
  currency: string;
  largestMinor: number;
}) {
  const amount = formatBalance(row.amountMinor, currency);
  const detail = row.untagged ? '' : row.categories.join(', ');
  return (
    <View
      accessible
      accessibilityLabel={rowLabel([row.name, amount, detail])}
      style={{ gap: theme.spacing.sm }}
    >
      <View
        style={{ flexDirection: 'row', justifyContent: 'space-between', gap: theme.spacing.sm }}
      >
        <Text style={{ color: c.text, flex: 1 }}>
          {row.name}
          {!!detail && (
            <Text style={{ color: c.muted, fontSize: theme.type.detail }}> · {detail}</Text>
          )}
        </Text>
        <Text style={{ color: c.text, fontVariant: ['tabular-nums'] }}>{amount}</Text>
      </View>
      <ShareBar percent={(row.amountMinor / largestMinor) * 100} quiet={row.untagged} />
    </View>
  );
}

export function TagSplit({ entries, currency }: { entries: SpendingEntry[]; currency: string }) {
  const inCurrency = entries.filter((entry) => entry.currencyCode === currency);
  const rows = tagSpending(inCurrency);
  const largestMinor = Math.max(1, ...rows.map((row) => row.amountMinor));
  const hasMultiTag = rows.length > 0 && inCurrency.some((entry) => entry.tags.length > 1);
  let content;
  if (rows.length === 0) content = <Note>{noExpensesText}</Note>;
  else
    content = rows.map((row) => (
      <TagRow key={row.name} row={row} currency={currency} largestMinor={largestMinor} />
    ));
  return (
    <Card gap={theme.spacing.lg}>
      {hasMultiTag && <Note>An Expense with two Tags counts in each.</Note>}
      {content}
    </Card>
  );
}

export function SizeSplit({ entries, currency }: { entries: SpendingEntry[]; currency: string }) {
  const money = (minor: number) => formatBalance(minor, currency);
  const expenses = netExpenses(entries.filter((entry) => entry.currencyCode === currency));
  if (expenses.length === 0)
    return (
      <Card>
        <Heading>Big tickets</Heading>
        <Note>{noExpensesText}</Note>
      </Card>
    );
  const spendingMinor = sumOf(expenses, amountOf);
  const tickets = [...expenses]
    .sort((a, b) => b.amountMinor - a.amountMinor || a.date - b.date || a.id - b.id)
    .slice(0, shownTickets);
  const ticketsMinor = sumOf(tickets, amountOf);
  const subject = tickets.length === 1 ? 'This Expense is' : `These ${tickets.length} Expenses are`;
  const share = Math.round((ticketsMinor / spendingMinor) * 100);
  const small = smallStuff(expenses, spendingMinor);
  return (
    <>
      <Card gap={theme.spacing.lg}>
        <Heading>Big tickets</Heading>
        <Note>{`${subject} ${share}% of spending (${money(ticketsMinor)}).`}</Note>
        {tickets.map((entry) => {
          const category = categoryName(entry.categoryName);
          return (
            <EntryRow
              key={entry.id}
              kind="Big ticket"
              name={entry.note || category}
              detail={[entry.note ? category : null, shortDay(entry.date)]
                .filter(Boolean)
                .join(' · ')}
              amount={money(entry.amountMinor)}
            />
          );
        })}
      </Card>
      {small.limitMinor > 0 && (
        <Card gap={theme.spacing.lg}>
          <Heading>Small stuff</Heading>
          <Note>
            {small.count === 0
              ? `No Expenses under ${money(small.limitMinor)}.`
              : `${plural(small.count, 'Expense')} under ${money(small.limitMinor)} ${addUp(small.count)} to ${money(small.amountMinor)}.`}
          </Note>
          {small.groups.map((group) => (
            <EntryRow
              key={group.name}
              kind="Small stuff"
              name={group.name}
              detail={plural(group.count, 'Expense')}
              amount={money(group.amountMinor)}
            />
          ))}
        </Card>
      )}
    </>
  );
}
