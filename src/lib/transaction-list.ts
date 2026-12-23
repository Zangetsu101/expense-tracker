import { dayMs, shortDay } from './periods.ts';
import { reimbursementTitle, type ShareProgress } from './reimbursements.ts';
import {
  formatMoney,
  transactionTitle,
  transferAmounts,
  type LendingLabel,
} from './transaction-format.ts';

/**
 * A Transaction in a list of Transactions. `categoryEmoji` is the emoji of its Category, or of
 * the parent Category. `excludeFromReport` is 1 for a lending Transaction, and for a
 * reimbursement of an Expense that reports leave out. `tags` is absent when it has no tags.
 */
export type ListRow = LendingLabel & {
  id: number;
  type: 'EXPENSE' | 'INCOME' | 'TRANSFER';
  receivedAmountMinor?: number | null;
  destinationCurrencyCode?: string | null;
  amountMinor: number;
  date: number;
  accountId: number;
  transferAccountId: number | null;
  accountName: string;
  transferAccountName: string | null;
  currencyCode: string;
  categoryName: string | null;
  categoryPath?: string | null;
  parentCategoryName: string | null;
  categoryEmoji: string | null;
  note: string | null;
  excludeFromReport: number;
  owedMinor?: number | null;
  reimbursement?: {
    expenseId: number;
    expenseDate: number;
    personName: string | null;
    categoryPath: string | null;
  };
  tags?: string[];
};

export type ReimbursementDetails = { shares: ShareProgress[]; payments: ListRow[] } & (
  { expense: ListRow; payer: string | null } | { expense: null; payer: null }
);

/**
 * A ListRow as SQL reads it, with the reimbursement in flat columns and the tag names in a
 * JSON array.
 */
export type ListRecord = Omit<ListRow, 'reimbursement' | 'tags'> & {
  tags?: string | null;
  reimbursementExpenseId: number | null;
  reimbursementExpenseDate: number | null;
  reimbursementPerson: string | null;
  reimbursementCategoryPath: string | null;
};

export function listRow({
  reimbursementExpenseId: expenseId,
  reimbursementExpenseDate: expenseDate,
  reimbursementPerson: personName,
  reimbursementCategoryPath: categoryPath,
  tags: tagsJson,
  ...fields
}: ListRecord): ListRow {
  const tags: string[] = tagsJson ? JSON.parse(tagsJson) : [];
  const row: ListRow = tags.length ? { ...fields, tags } : fields;
  return expenseId !== null && expenseDate !== null
    ? { ...row, reimbursement: { expenseId, expenseDate, personName, categoryPath } }
    : row;
}

/**
 * Where a list shows. `accountId` is the one Account in view, or `null` for All accounts.
 * Only a Pace card greys the amounts of rows that its totals leave out. A `plain` list,
 * such as search results, has no totals.
 */
export type RowScope = { face: 'pace' | 'trend' | 'plain'; accountId: number | null };
type Tone = 'normal' | 'income' | 'muted';
export type TotalPart = { text: string; tone: Tone };
export type RowIcon = { kind: 'transfer' } | { kind: 'category'; text: string };
export type RowView = {
  title: string;
  /** `null` when the row has no second line. */
  detail: string | null;
  amount: string;
  otherAmount?: string;
  owed?: string;
  tone: Tone;
  icon: RowIcon;
  /** Reports leave out the row by choice. Lending rows are always left out, so they are not marked. */
  excluded: boolean;
  tags: string[];
};

export type ListItem =
  | { kind: 'row'; row: ListRow }
  | { kind: 'divider'; label: string; totals: TotalPart[] }
  | { kind: 'message'; text: string };
/** A day has a header that sticks while it scrolls. Other sections have no header. */
export type ListSection = {
  key: string;
  date: number | null;
  totals: TotalPart[];
  data: ListItem[];
};

export function categoryPath(row: ListRow) {
  return (
    row.categoryPath ||
    [row.parentCategoryName, row.categoryName].filter(Boolean).join(' › ') ||
    (row.type === 'INCOME' ? 'Income' : 'Expense')
  );
}

/** The last name in a Category path: "Food › Coffee" gives "Coffee". */
const childOf = (path: string | null | undefined) => path?.split(' › ').at(-1) || null;

/** A row names only its child Category. The parents are in the search and the picker. */
function childCategory(row: ListRow) {
  return (
    row.categoryName || childOf(row.categoryPath) || (row.type === 'INCOME' ? 'Income' : 'Expense')
  );
}

export function expenseDetail(row: ListRow) {
  return [row.note, shortDay(row.date), row.accountName].filter(Boolean).join(' · ');
}

const joinDetail = (parts: (string | null | undefined | false)[]) =>
  parts.filter(Boolean).join(' · ') || null;

/** On All accounts a Transfer shows its route. On one Account it says where the money went. */
function transferFace(
  row: ListRow,
  accountId: number | null,
): Pick<RowView, 'title' | 'amount' | 'otherAmount' | 'tone'> {
  const amounts = transferAmounts(row, accountId);
  if (accountId === null)
    return { ...amounts, title: `${row.accountName} → ${row.transferAccountName}`, tone: 'muted' };
  if (row.transferAccountId === accountId)
    return { ...amounts, title: `From ${row.accountName}`, tone: 'income' };
  return { ...amounts, title: `To ${row.transferAccountName}`, tone: 'normal' };
}

function amountTone(row: ListRow, scope: RowScope): Tone {
  if (scope.face === 'pace' && row.excludeFromReport) return 'muted';
  return row.type === 'INCOME' ? 'income' : 'normal';
}

export function rowView(row: ListRow, scope: RowScope): RowView {
  const account = scope.accountId === null ? row.accountName : null;
  const excluded = !!row.excludeFromReport && !row.lendingKind;
  const { reimbursement, tags = [] } = row;
  if (reimbursement)
    return {
      title: reimbursementTitle(reimbursement.personName),
      detail: joinDetail([
        `for ${childOf(reimbursement.categoryPath) ?? 'Expense'}`,
        shortDay(reimbursement.expenseDate),
        account,
      ]),
      amount: formatMoney('INCOME', row.amountMinor, row.currencyCode),
      tone: amountTone(row, scope),
      icon: { kind: 'category', text: '↩' },
      excluded,
      tags,
    };
  if (row.type === 'TRANSFER')
    return {
      ...transferFace(row, scope.accountId),
      detail: row.note || 'Transfer',
      icon: { kind: 'transfer' },
      excluded: false,
      tags,
    };
  const note = row.note?.trim();
  let title: string;
  let detail: string | null;
  if (row.lendingKind) {
    title = transactionTitle(row);
    detail = joinDetail([account, note]);
  } else {
    const category = childCategory(row);
    title = note || category;
    detail = joinDetail([note && category, account]);
  }
  return {
    title,
    detail,
    amount: formatMoney(row.type, row.amountMinor, row.currencyCode),
    ...(row.owedMinor
      ? { owed: `${formatMoney('TRANSFER', row.owedMinor, row.currencyCode)} owed` }
      : {}),
    tone: amountTone(row, scope),
    icon: {
      kind: 'category',
      text:
        row.categoryEmoji ||
        [...(row.categoryName ?? transactionTitle(row))][0].toLocaleUpperCase(),
    },
    excluded,
    tags,
  };
}

/** A row with no day header above it names its day in its detail. */
export function withDay(view: RowView, day: number): RowView {
  return { ...view, detail: joinDetail([view.detail, shortDay(day)]) };
}

/** "Today · Tue", "4 Dec · Fri", or "14 Nov 2025 · Fri" for a day in another year. */
export function dayLabel(day: number, now: Date): string {
  const today = Math.floor(Date.UTC(now.getFullYear(), now.getMonth(), now.getDate()) / dayMs);
  const date = new Date(day * dayMs);
  const weekday = date.toLocaleDateString('en', { weekday: 'short', timeZone: 'UTC' });
  let name = shortDay(day);
  if (day === today) name = 'Today';
  else if (day === today - 1) name = 'Yesterday';
  else if (date.getUTCFullYear() !== now.getFullYear()) name = `${name} ${date.getUTCFullYear()}`;
  return `${name} · ${weekday}`;
}

/** One section for each day, newest day first. In a day, the rows keep their order. */
export function daySections(
  rows: readonly ListRow[],
  totals: (rows: ListRow[]) => TotalPart[],
): ListSection[] {
  const days = new Map<number, ListRow[]>();
  for (const row of rows) days.set(row.date, [...(days.get(row.date) ?? []), row]);
  return [...days]
    .sort(([a], [b]) => b - a)
    .map(([date, dayRows]) => ({
      key: `d${date}`,
      date,
      totals: totals(dayRows),
      data: dayRows.map((row) => ({ kind: 'row', row })),
    }));
}

/** The index in the section of the row of the Transaction `id`, or -1. */
export function rowIndex(section: ListSection, id: number): number {
  return section.data.findIndex((item) => item.kind === 'row' && item.row.id === id);
}

/** Search results have day headers with no totals. A sum of part of a day would mislead. */
export function searchSections(rows: readonly ListRow[]): ListSection[] {
  return daySections(rows, () => []);
}

const searchFields = (row: ListRow) => [
  row.note,
  row.categoryName,
  row.parentCategoryName,
  row.categoryPath,
  row.accountName,
  row.transferAccountName,
  row.personName,
  row.reimbursement?.personName,
  row.reimbursement?.categoryPath,
];

/** Search text that starts with "#" matches tag names only. */
export const isTagQuery = (query: string) => query.trim().startsWith('#');

/** The search text without the "#" that limits it to tag names. */
export const searchText = (query: string) => query.trim().replace(/^#/, '');

export function matchesSearch(row: ListRow, query: string): boolean {
  const needle = searchText(query).toLocaleLowerCase();
  const fields = isTagQuery(query) ? [] : searchFields(row);
  return [...fields, ...(row.tags ?? [])].some((field) =>
    field?.toLocaleLowerCase().includes(needle),
  );
}

/** A row shows at most this many tags, then "+N". */
const shownTags = 2;

/**
 * The tags that a row shows, and the count of the others. The tags that match the search
 * text or the tag filter come first, so that "+N" never hides a match.
 */
export function rowTags(
  tags: readonly string[],
  query: string,
  filterTag?: string,
): { shown: string[]; more: number } {
  const needle = searchText(query).toLocaleLowerCase();
  const rank = (tag: string) => {
    if (tag === filterTag) return 0;
    return needle && tag.toLocaleLowerCase().includes(needle) ? 1 : 2;
  };
  const ordered = tags
    .map((tag, index) => ({ tag, index }))
    .sort((a, b) => rank(a.tag) - rank(b.tag) || a.index - b.index)
    .map(({ tag }) => tag);
  return {
    shown: ordered.slice(0, shownTags),
    more: Math.max(0, ordered.length - shownTags),
  };
}

/** Splits `text` into the parts that match `query` and the parts that do not. */
export function markMatches(text: string, query: string): { text: string; match: boolean }[] {
  const needle = query.trim().toLocaleLowerCase();
  if (!needle) return [{ text, match: false }];
  const lower = text.toLocaleLowerCase();
  const parts: { text: string; match: boolean }[] = [];
  let from = 0;
  for (let at = lower.indexOf(needle); at !== -1; at = lower.indexOf(needle, from)) {
    if (at > from) parts.push({ text: text.slice(from, at), match: false });
    parts.push({ text: text.slice(at, at + needle.length), match: true });
    from = at + needle.length;
  }
  if (from < text.length) parts.push({ text: text.slice(from), match: false });
  return parts;
}
