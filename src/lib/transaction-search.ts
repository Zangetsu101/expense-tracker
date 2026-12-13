import type { SQLiteDatabase } from 'expo-sqlite';
import { database } from './database';
import {
  accountTransactions,
  excludedSql,
  hasTagSql,
  listRecordSql,
  textMatchSql,
} from './ledger-store.ts';
import { isTagQuery, type ListRecord } from './transaction-list.ts';

export type AmountMode = 'ANY' | 'EQUAL' | 'GREATER' | 'LESS' | 'BETWEEN';
export type DatePreset = 'ANY' | 'TODAY' | 'LAST_7_DAYS' | 'THIS_MONTH' | 'CUSTOM';
export type SearchFilters = {
  query: string;
  type: 'ALL' | 'EXPENSE' | 'INCOME' | 'TRANSFER';
  accountId: number | null;
  categoryId?: number | null;
  /** The one tag that the results must have. */
  tagId?: number | null;
  datePreset?: DatePreset;
  startDate?: string;
  endDate?: string;
  amountMode?: AmountMode;
  amount?: string;
  maximum?: string;
  reportSpending?: boolean;
  month?: string; // Legacy callers.
};
export const PAGE_SIZE = 50;

export function validDate(value: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const day = Date.parse(`${value}T00:00:00Z`);
  return Number.isFinite(day) && new Date(day).toISOString().slice(0, 10) === value;
}

export function parseAmountMinor(text: string): number | null {
  const cleaned = text.trim().replace(/,/g, '');
  if (!/^\d+(?:\.\d{1,2})?$/.test(cleaned)) return null;
  const [whole, fraction = ''] = cleaned.split('.');
  const minor = Number(whole) * 100 + Number(fraction.padEnd(2, '0'));
  return Number.isSafeInteger(minor) ? minor : null;
}

function queryCurrency(compact: string): 'BDT' | 'USD' | null {
  if (/^(?:৳|bdt)/.test(compact)) return 'BDT';
  if (/^(?:\$|usd)/.test(compact)) return 'USD';
  return null;
}

function dateBounds(filters: SearchFilters, now: Date): [number, number] | null {
  const preset = filters.datePreset ?? 'ANY';
  const today = Date.UTC(now.getFullYear(), now.getMonth(), now.getDate()) / 86400000;
  if (preset === 'TODAY') return [today, today + 1];
  if (preset === 'LAST_7_DAYS') return [today - 6, today + 1];
  if (preset === 'THIS_MONTH')
    return [
      Date.UTC(now.getFullYear(), now.getMonth(), 1) / 86400000,
      Date.UTC(now.getFullYear(), now.getMonth() + 1, 1) / 86400000,
    ];
  if (preset === 'CUSTOM') {
    if (
      !validDate(filters.startDate ?? '') ||
      !validDate(filters.endDate ?? '') ||
      filters.startDate! > filters.endDate!
    )
      throw new Error('Enter valid dates with start on or before end.');
    return [
      Date.parse(`${filters.startDate}T00:00:00Z`) / 86400000,
      Date.parse(`${filters.endDate}T00:00:00Z`) / 86400000 + 1,
    ];
  }
  if (preset !== 'ANY') throw new Error('Invalid date preset');
  if (!filters.month) return null;
  if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(filters.month)) throw new Error('Invalid month');
  const [year, month] = filters.month.split('-').map(Number);
  return [Date.UTC(year, month - 1, 1) / 86400000, Date.UTC(year, month, 1) / 86400000];
}

/** The FROM and WHERE parts that the results and their totals share. */
function searchScope(filters: SearchFilters, now: Date) {
  const clauses: string[] = [];
  const params: (string | number)[] = [];
  const spending = filters.reportSpending && filters.type === 'EXPENSE';
  const category = spending ? 'report.categoryId' : 't.categoryId';
  const query = filters.query.trim();
  if (query) {
    const match = textMatchSql(query, category);
    const text = [...match.clauses];
    const compact = query.toLowerCase().replace(/[\s,]/g, '');
    const currency = queryCurrency(compact);
    const amountText = compact.replace(/^(?:৳|bdt|\$|usd)/, '');
    const sign = /^[+\-−]/.exec(amountText)?.[0];
    const number = sign ? amountText.slice(1) : amountText;
    const numeric = !isTagQuery(query) && /^\d+(?:\.\d{0,2})?$/.test(number);
    if (numeric) {
      // Compare the decimal rendering of each row's stored minor units, never a converted value.
      const normalized = number.endsWith('.') ? number.slice(0, -1) : number;
      const expression =
        "(CAST(t.amountMinor / 100 AS TEXT) || '.' || printf('%02d', t.amountMinor % 100))";
      text.push(
        `(${expression} LIKE ?${currency ? ' AND a.currencyCode = ?' : ''}${sign ? ' AND t.type = ?' : ''})`,
      );
      params.push(...match.params, `%${normalized}%`);
      if (currency) params.push(currency);
      if (sign) params.push(sign === '+' ? 'INCOME' : 'EXPENSE');
    } else params.push(...match.params);
    clauses.push(`(${text.join(' OR ')})`);
  }
  if (!spending && filters.type !== 'ALL') {
    clauses.push('t.type = ?');
    params.push(filters.type);
  }
  if (filters.accountId !== null) {
    clauses.push('(t.accountId = ? OR t.transferAccountId = ?)');
    params.push(filters.accountId, filters.accountId);
  }
  if (filters.categoryId != null) {
    clauses.push(`${category} IN (WITH RECURSIVE descendants(id, type) AS (
      SELECT id, type FROM categories WHERE id = ?
      UNION ALL SELECT child.id, child.type FROM categories child JOIN descendants parent ON child.parentId = parent.id WHERE child.type = parent.type
    ) SELECT id FROM descendants)`);
    params.push(filters.categoryId);
  }
  if (filters.tagId != null) {
    clauses.push(hasTagSql);
    params.push(filters.tagId);
  }
  const bounds = dateBounds(filters, now);
  if (bounds) {
    clauses.push('t.date >= ? AND t.date < ?');
    params.push(...bounds);
  }
  const mode = filters.amountMode ?? 'ANY';
  if (mode !== 'ANY') {
    const first = parseAmountMinor(filters.amount ?? '');
    if (first === null) throw new Error('Enter an amount (up to 2 decimals).');
    if (mode === 'BETWEEN') {
      const second = parseAmountMinor(filters.maximum ?? '');
      if (second === null || first > second)
        throw new Error('Enter a maximum at least as large as the minimum.');
      clauses.push('t.amountMinor BETWEEN ? AND ?');
      params.push(first, second);
    } else {
      const operator = { EQUAL: '=', GREATER: '>', LESS: '<' }[mode];
      if (!operator) throw new Error('Invalid amount mode');
      clauses.push(`t.amountMinor ${operator} ?`);
      params.push(first);
    }
  }
  const list = listRecordSql(category);
  return {
    columns: list.columns,
    from: `${accountTransactions} t
      ${spending ? 'JOIN report_transactions report ON report.id = t.id AND report.spendingMinor IS NOT NULL' : ''}
      ${list.joins}
      ${clauses.length ? `WHERE ${clauses.join(' AND ')}` : ''}`,
    params,
  };
}

export function searchStatement(filters: SearchFilters, offset = 0, now = new Date()) {
  if (!Number.isSafeInteger(offset) || offset < 0) throw new Error('Invalid offset');
  const scope = searchScope(filters, now);
  return {
    sql: `SELECT ${scope.columns} FROM ${scope.from} ORDER BY t.date DESC, t.id DESC LIMIT ? OFFSET ?`,
    params: [...scope.params, PAGE_SIZE, offset],
  };
}

export async function searchTransactions(filters: SearchFilters, offset = 0) {
  const { sql, params } = searchStatement(filters, offset);
  return (await database()).getAllAsync<ListRecord>(sql, params);
}

/** A sum for one Currency, with no conversion. */
export type CurrencySum = { currencyCode: string; amountMinor: number };
/**
 * The totals of all the results of a search, not only the loaded pages. `spent` sums the
 * Expenses and `received` the Incomes. Transfers and the rows that reports leave out count as
 * results but have no sum. The sums then use the same rows as the reports.
 */
export type SearchTotals = {
  count: number;
  firstDate: number | null;
  lastDate: number | null;
  spent: CurrencySum[];
  received: CurrencySum[];
};
type TotalsRow = {
  type: 'EXPENSE' | 'INCOME' | 'TRANSFER';
  currencyCode: string;
  count: number;
  /** Null when reports leave out every row of the group. */
  amountMinor: number | null;
  firstDate: number;
  lastDate: number;
};

/** SQL for one row of totals for each type and Currency of the results. */
function searchTotalsStatement(filters: SearchFilters, now = new Date()) {
  const scope = searchScope(filters, now);
  return {
    sql: `SELECT t.type, a.currencyCode, COUNT(*) AS count,
      SUM(CASE WHEN ${excludedSql} = 0 THEN t.amountMinor END) AS amountMinor,
      MIN(t.date) AS firstDate, MAX(t.date) AS lastDate
      FROM ${scope.from} GROUP BY t.type, a.currencyCode ORDER BY a.currencyCode`,
    params: scope.params,
  };
}

function searchTotalsOf(rows: TotalsRow[]): SearchTotals {
  const sums = (type: TotalsRow['type']) =>
    rows
      .filter((row) => row.type === type)
      .flatMap(({ currencyCode, amountMinor }) =>
        amountMinor === null ? [] : [{ currencyCode, amountMinor }],
      );
  return {
    count: rows.reduce((count, row) => count + row.count, 0),
    firstDate: rows.length ? Math.min(...rows.map((row) => row.firstDate)) : null,
    lastDate: rows.length ? Math.max(...rows.map((row) => row.lastDate)) : null,
    spent: sums('EXPENSE'),
    received: sums('INCOME'),
  };
}

export async function searchTotals(
  db: Pick<SQLiteDatabase, 'getAllAsync'>,
  filters: SearchFilters,
  now = new Date(),
): Promise<SearchTotals> {
  const { sql, params } = searchTotalsStatement(filters, now);
  return searchTotalsOf(await db.getAllAsync<TotalsRow>(sql, params));
}
