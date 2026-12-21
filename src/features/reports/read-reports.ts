import type { ArchiveRow } from '@/lib/account-archive';
import { isInvestmentAccount, queryAccounts } from '@/lib/account-kind';
import { mainCurrencyOf } from '@/lib/currency';
import { database, isFavoriteSql } from '@/lib/database';
import { lendingEntryRows } from '@/lib/ledger-store';
import { investmentBalances } from '@/lib/investments';
import { getDisplayRate } from '@/lib/display-rate-store';
import type { DayRange } from '@/lib/periods';
import {
  readRepeatChoices,
  removeRepeatChoice,
  saveRepeatChoice,
  type RepeatChoice,
  type RepeatDecision,
} from '@/lib/repeat-store';
import { ownMonthShift, reportRange, type Repeat, type RepeatExpense } from '@/lib/repeats';
import { parsePeriodSetting } from '../home/period.ts';
import type { NetWorthAccount, NetWorthInput } from './net-worth.ts';
import { parseFiscalStart, type RangeSettings, type ReportRange } from './range.ts';
import type { MonthlySummary } from '@/lib/reports';

const fiscalStartKey = 'reportFiscalStart';

/** The start day of the month that Home sets, and the first month of the fiscal year. */
export async function reportSettings(): Promise<RangeSettings> {
  const db = await database();
  const rows = await db.getAllAsync<{ key: string; value: string }>(
    'SELECT key, value FROM app_settings WHERE key IN (?, ?)',
    ['homePeriod', fiscalStartKey],
  );
  const value = (key: string) => rows.find((row) => row.key === key)?.value;
  return {
    monthStart: parsePeriodSetting(value('homePeriod')).monthStart,
    fiscalStart: parseFiscalStart(value(fiscalStartKey)),
  };
}

export async function saveFiscalStart(month: number): Promise<void> {
  if (!Number.isInteger(month) || month < 0 || month > 11) throw new Error('Invalid month.');
  const db = await database();
  await db.runAsync('INSERT OR REPLACE INTO app_settings (key, value) VALUES (?, ?)', [
    fiscalStartKey,
    String(month),
  ]);
}

/**
 * The Accounts, their change in each calendar month up to today, and the lending entries.
 * For one Account, lending is empty, so the chart shows only that Account.
 */
export async function netWorthData(
  accountId: number | null,
  today: number,
): Promise<NetWorthInput> {
  const db = await database();
  const accountsRead = queryAccounts<
    ArchiveRow<Omit<NetWorthAccount, 'kind' | 'investment'>> & { isFavorite: number }
  >(
    db,
    (kindColumns) => `SELECT a.id, a.name, a.currencyCode, a.openingBalanceMinor, a.archived,
      ${isFavoriteSql('a')} AS isFavorite, ${kindColumns('a')}
      FROM accounts a ${accountId === null ? '' : 'WHERE a.id = ?'} ORDER BY a.name, a.id`,
    accountId === null ? [] : [accountId],
  ).then(async (accounts) => {
    return {
      accounts,
      investments: accounts.some(isInvestmentAccount) ? await investmentBalances(today) : [],
    };
  });
  const [{ accounts, investments }, changes, lending, rate] = await Promise.all([
    accountsRead,
    db.getAllAsync<NetWorthInput['changes'][number]>(
      `SELECT l.accountId,
      CAST(strftime('%Y', t.date * 86400, 'unixepoch') AS INTEGER) * 12
        + CAST(strftime('%m', t.date * 86400, 'unixepoch') AS INTEGER) - 1 AS month,
      SUM(l.amountMinor) AS changeMinor
      FROM legs l JOIN transactions t ON t.id = l.transactionId
      WHERE l.accountId IS NOT NULL AND t.date <= ? GROUP BY l.accountId, month`,
      [today],
    ),
    accountId === null
      ? db.getAllAsync<NetWorthInput['lending'][number]>(
          `SELECT personId, kind, currencyCode, amountMinor, date FROM (${lendingEntryRows})
          WHERE date <= ?`,
          [today],
        )
      : Promise.resolve([]),
    getDisplayRate(),
  ]);
  return {
    accounts: accounts.map(({ isFavorite: _, ...account }) => ({
      ...account,
      archived: account.archived === 1,
      investment: investments.find(({ id }) => id === account.id),
    })),
    changes,
    lending,
    rate,
    mainCurrency: mainCurrencyOf(accounts),
    today,
  };
}

export async function firstTransactionDay(): Promise<number | null> {
  const db = await database();
  const row = await db.getFirstAsync<{ first: number | null }>(
    'SELECT MIN(date) AS first FROM transactions',
  );
  return row?.first ?? null;
}

/** The total of the Accounts in each Currency at the end of each day. */
export type WorthAtDay = { day: number; currencyCode: string; amountMinor: number };

export async function worthAtDays(days: number[]): Promise<WorthAtDay[]> {
  const db = await database();
  return db.getAllAsync<WorthAtDay>(
    `WITH worth_days(day) AS (SELECT value FROM json_each(?))
    SELECT d.day, a.currencyCode, SUM(a.openingBalanceMinor + COALESCE((
      SELECT SUM(l.amountMinor) FROM legs l JOIN transactions t ON t.id = l.transactionId
      WHERE l.accountId = a.id AND t.date <= d.day), 0)) AS amountMinor
    FROM worth_days d CROSS JOIN accounts a GROUP BY d.day, a.currencyCode ORDER BY d.day`,
    [JSON.stringify(days)],
  );
}

/** Income and spending in each Currency for each range, keyed by the start of the range. */
export type RangeSavings = { start: number; currencyCode: string } & Omit<
  MonthlySummary,
  'currencyCode' | 'investedMinor'
>;

export async function savingsByRange(
  ranges: ReportRange[],
  accountId: number | undefined,
): Promise<RangeSavings[]> {
  if (ranges.length === 0) return [];
  const db = await database();
  return db.getAllAsync<RangeSavings>(
    `WITH savings_ranges(start, end) AS (
      SELECT json_extract(value, '$.start'), json_extract(value, '$.end') FROM json_each(?))
    SELECT r.start, a.currencyCode, SUM(t.incomeMinor) AS incomeMinor,
      COALESCE(SUM(t.spendingMinor), 0) AS expenseMinor
    FROM savings_ranges r JOIN report_transactions t ON t.date >= r.start AND t.date < r.end
    JOIN accounts a ON a.id = t.accountId
    ${accountId === undefined ? '' : 'WHERE t.accountId = ?'}
    GROUP BY r.start, a.currencyCode`,
    accountId === undefined ? [JSON.stringify(ranges)] : [JSON.stringify(ranges), accountId],
  );
}

/**
 * The Expenses of the repeat rule in the month of the page and the months `before` it, with the
 * days around them that the own months of a repeat can reach, and the repeats that the user
 * chose. With an Account, only the Expenses of that Account.
 */
export type RegularReport = {
  month: DayRange;
  before: DayRange[];
  expenses: RepeatExpense[];
  choices: RepeatChoice[];
  accountId: number | null;
};

export async function regularReport(
  month: DayRange,
  before: DayRange[],
  accountId: number | null,
): Promise<RegularReport> {
  const db = await database();
  const [expenses, choices] = await Promise.all([
    db.getAllAsync<RepeatExpense>(
      `SELECT t.date, tx.categoryId, c.name AS categoryName, tx.note, a.currencyCode,
        t.spendingMinor AS amountMinor
      FROM report_transactions t JOIN transactions tx ON tx.id = t.id AND tx.kind = 'EXPENSE'
      JOIN accounts a ON a.id = t.accountId
      LEFT JOIN categories c ON c.id = tx.categoryId
      WHERE t.date >= ? AND t.date < ? ${accountId === null ? '' : 'AND t.accountId = ?'}
      ORDER BY t.date, t.id`,
      [
        reportRange({ month, before }).start - ownMonthShift,
        month.end + ownMonthShift,
        ...(accountId === null ? [] : [accountId]),
      ],
    ),
    readRepeatChoices(db),
  ]);
  return { month, before, expenses, choices, accountId };
}

/** Confirms or dismisses a repeat. With `null`, it removes the choice. */
export async function chooseRepeat(repeat: Repeat, choice: RepeatDecision) {
  const db = await database();
  if (choice) await saveRepeatChoice(db, repeat, choice);
  else await removeRepeatChoice(db, repeat);
}
