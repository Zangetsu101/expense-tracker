import { creditCardBills } from '@/lib/credit-cards';
import { accountKindSql, isCreditCardAccount, queryAccounts } from '@/lib/account-kind';
import { database, isFavoriteSql } from '@/lib/database';
import { accountTransactions, listRecordSql, textMatchSql } from '@/lib/ledger-store';
import { listRow, type ListRecord, type ListRow } from '@/lib/transaction-list';
import type { DisplayRate } from '@/lib/display-rate';
import { getDisplayRate } from '@/lib/display-rate-store';
import type { DeckAccount, DeckAccountFields } from './deck.ts';
import type { PaceRow } from './pace.ts';
import { parsePeriodSetting, type HomePeriod, type PeriodSetting } from './period.ts';
import { periodBack, type ListPeriod, type PeriodRows } from './list.ts';

const listSql = listRecordSql();
const readRows = (extraColumn = '') =>
  `SELECT ${extraColumn}${listSql.columns} FROM ${accountTransactions} t ${listSql.joins}`;
const listRead = readRows();
const listOrder = 'ORDER BY t.date DESC, t.id DESC';
/** SQL that is true when Home shows the Transactions of the Account with the id `accountId`. */
const showsOnHomeSql = (accountId: string) =>
  `EXISTS (SELECT 1 FROM accounts a WHERE a.id = ${accountId}
    AND ${accountKindSql('a')} <> 'INVESTMENT')`;
const scopeFilter = (accountId: number | null) =>
  accountId === null
    ? {
        sql: `(${showsOnHomeSql('t.accountId')} OR ${showsOnHomeSql('t.transferAccountId')})`,
        params: [],
      }
    : { sql: '(t.accountId = ? OR t.transferAccountId = ?)', params: [accountId, accountId] };

export type HomeListPage = {
  periods: PeriodRows[];
  /** The date of the oldest Transaction in scope, or `null` when the scope has none. */
  firstDay: number | null;
  /** The steps back to the next older period, or `null` when no older Transactions exist. */
  next: number | null;
};

function firstDayQuery(accountId: number | null) {
  if (accountId === null) {
    return {
      sql: `SELECT t.date AS firstDay FROM transactions t
        WHERE t.kind <> 'VALUATION'
          AND EXISTS (
            SELECT 1 FROM legs l
            JOIN accounts a ON a.id = l.accountId
            WHERE l.transactionId = t.id
              AND l.accountId IS NOT NULL
              AND ${accountKindSql('a')} <> 'INVESTMENT'
          )
        ORDER BY t.date ASC LIMIT 1`,
      params: [] as number[],
    };
  }
  return {
    sql: `SELECT MIN(t.date) AS firstDay FROM legs l
      JOIN transactions t ON t.id = l.transactionId
      WHERE l.accountId = ? AND t.kind <> 'VALUATION'`,
    params: [accountId],
  };
}

/**
 * Reads the period `steps` back from the range of the cards. When the range of
 * the cards has no Transactions but older ones exist, the page also has the period before it.
 */
export async function homeListPage(
  accountId: number | null,
  setting: PeriodSetting,
  today: number,
  steps: number,
): Promise<HomeListPage> {
  const db = await database();
  const scope = scopeFilter(accountId);
  const firstQuery = firstDayQuery(accountId);
  const first = await db.getFirstAsync<{ firstDay: number | null }>(
    firstQuery.sql,
    firstQuery.params,
  );
  const firstDay = first?.firstDay ?? null;
  const olderExists = (period: ListPeriod) => firstDay !== null && firstDay < period.start;
  const periods: PeriodRows[] = [];
  for (let step = steps; ; step++) {
    const period = periodBack(setting, today, step);
    const rows = await db.getAllAsync<ListRecord>(
      `${listRead} WHERE ${scope.sql} AND t.date >= ? AND t.date < ? ${listOrder}`,
      [...scope.params, period.start, period.end],
    );
    periods.push({ period, rows: rows.map(listRow) });
    if (step > 0 || rows.length || !olderExists(period)) break;
  }
  const last = periods.at(-1)!;
  return { periods, firstDay, next: olderExists(last.period) ? steps + periods.length : null };
}

/** Transactions in scope on any date that match the search. */
export async function homeSearch(accountId: number | null, query: string): Promise<ListRow[]> {
  const db = await database();
  const scope = scopeFilter(accountId);
  const match = textMatchSql(query);
  const rows = await db.getAllAsync<ListRecord>(
    `${listRead} WHERE ${scope.sql} AND (${match.clauses.join(' OR ')}) ${listOrder}`,
    [...scope.params, ...match.params],
  );
  return rows.map(listRow);
}

export async function expensesForReimbursement() {
  const rows = await (
    await database()
  ).getAllAsync<ListRecord>(`${listRead} WHERE t.kind = 'EXPENSE' ${listOrder}`);
  return rows.map(listRow);
}

export type ShareProgress = {
  personId: number;
  name: string;
  amountMinor: number;
  paidMinor: number;
  leftMinor: number;
};

function readShares(db: Awaited<ReturnType<typeof database>>, expenseId: number) {
  return db.getAllAsync<ShareProgress>(
    `SELECT s.personId, s.amountMinor, s.paidMinor, s.leftMinor, p.name
     FROM split_share_progress s
     JOIN people p ON p.id = s.personId WHERE s.expenseId = ? ORDER BY p.name, p.id`,
    [expenseId],
  );
}

export async function expenseReimbursements(expenseId: number) {
  const db = await database();
  const [shares, payments] = await Promise.all([
    readShares(db, expenseId),
    db.getAllAsync<ListRecord>(`${listRead} WHERE r.expenseId = ? ${listOrder}`, [expenseId]),
  ]);
  return { shares, payments: payments.map(listRow) };
}

export async function reimbursementReceipt(id: number, type: 'EXPENSE' | 'INCOME') {
  if (type === 'EXPENSE') {
    const { shares, payments } = await expenseReimbursements(id);
    return { shares, payments, expense: null, payer: null };
  }
  const db = await database();
  const linked = await db.getFirstAsync<ListRecord & { payer: string | null }>(
    `${readRows('personWhoPaid.name AS payer, ')}
    JOIN reimbursements payment ON payment.expenseId = t.id
    LEFT JOIN people personWhoPaid ON personWhoPaid.id = payment.personId
    WHERE payment.transactionId = ?`,
    [id],
  );
  if (!linked) return { shares: [], payments: [], expense: null, payer: null };
  const { payer, ...expense } = linked;
  const shares = await readShares(db, expense.id);
  return { shares, payments: [], expense: listRow(expense), payer };
}

const periodSettingKey = 'homePeriod';

/** Accounts with their balance as of `today` and the last local date that a Transaction used them. */
export async function homeDeckData(today: number): Promise<{
  accounts: DeckAccount[];
  allCurrencies: string[];
  displayRate: DisplayRate | null;
  period: PeriodSetting;
}> {
  const db = await database();
  const [accounts, allCurrencies, displayRate, setting] = await Promise.all([
    queryAccounts<Omit<DeckAccountFields, 'archived'>>(
      db,
      (kindColumns) => `SELECT a.id, a.name, a.currencyCode, ${isFavoriteSql('a')} AS isFavorite,
      ${kindColumns('a')},
      a.openingBalanceMinor
        + COALESCE(SUM(CASE WHEN t.date <= ? THEN l.amountMinor END), 0) AS balanceMinor,
      MAX(CASE WHEN t.date <= ? THEN t.date END) AS lastUsedDay
      FROM accounts a
      LEFT JOIN legs l ON l.accountId = a.id
      LEFT JOIN transactions t ON t.id = l.transactionId
      WHERE a.archived = 0 AND ${accountKindSql('a')} <> 'INVESTMENT'
      GROUP BY a.id ORDER BY a.name, a.id`,
      [today, today],
    ),
    db.getAllAsync<{ currencyCode: string }>(
      'SELECT DISTINCT currencyCode FROM accounts WHERE archived = 0 ORDER BY currencyCode',
    ),
    getDisplayRate(),
    db.getFirstAsync<{ value: string }>('SELECT value FROM app_settings WHERE key = ?', [
      periodSettingKey,
    ]),
  ]);
  const bills = await creditCardBills(today);
  return {
    // A card that stops being a card after the Account read has no Bill. It waits for the next read.
    accounts: accounts.flatMap((row): DeckAccount[] => {
      const account = { ...row, archived: false } satisfies { archived: false };
      if (!isCreditCardAccount(account)) return [account];
      const bill = bills.find(({ accountId }) => accountId === account.id);
      return bill ? [{ ...account, bill }] : [];
    }),
    allCurrencies: allCurrencies.map((row) => row.currencyCode),
    displayRate,
    period: parsePeriodSetting(setting?.value),
  };
}

export async function savePeriodSetting(setting: PeriodSetting): Promise<void> {
  const db = await database();
  await db.runAsync('INSERT OR REPLACE INTO app_settings (key, value) VALUES (?, ?)', [
    periodSettingKey,
    JSON.stringify(setting),
  ]);
}

/** The end-of-day balance of one Account for each day from `start - 1` to `today`. */
export async function homeTrend(
  accountId: number,
  start: number,
  today: number,
): Promise<number[]> {
  const db = await database();
  const [opening, days] = await Promise.all([
    db.getFirstAsync<{ balanceMinor: number }>(
      `SELECT a.openingBalanceMinor + COALESCE((SELECT SUM(l.amountMinor) FROM legs l
        JOIN transactions t ON t.id = l.transactionId
        WHERE l.accountId = a.id AND t.date < ?), 0) AS balanceMinor
      FROM accounts a WHERE a.id = ?`,
      [start, accountId],
    ),
    db.getAllAsync<{ date: number; changeMinor: number }>(
      `SELECT t.date, SUM(l.amountMinor) AS changeMinor FROM legs l
      JOIN transactions t ON t.id = l.transactionId
      WHERE l.accountId = ? AND t.date >= ? AND t.date <= ? GROUP BY t.date`,
      [accountId, start, today],
    ),
  ]);
  const changes = new Map(days.map((row) => [row.date, row.changeMinor]));
  let balance = opening?.balanceMinor ?? 0;
  const points = [balance];
  for (let date = start; date <= today; date++) {
    balance += changes.get(date) ?? 0;
    points.push(balance);
  }
  return points;
}

/** Reportable Expenses for each Currency in the period, up to the same point before, and in all of the previous period. */
export async function homePace(
  accountId: number | null,
  period: Pick<HomePeriod, 'start' | 'end' | 'previousStart' | 'previousSameEnd'>,
): Promise<PaceRow[]> {
  const db = await database();
  const { start, end, previousStart, previousSameEnd } = period;
  return db.getAllAsync<PaceRow>(
    `SELECT a.currencyCode,
    COALESCE(SUM(CASE WHEN t.date >= ? AND t.date < ? THEN t.spendingMinor END), 0) AS spentMinor,
    COALESCE(SUM(CASE WHEN t.date >= ? AND t.date < ? THEN t.spendingMinor END), 0) AS sameMinor,
    COALESCE(SUM(CASE WHEN t.date >= ? AND t.date < ? THEN t.spendingMinor END), 0) AS previousMinor
    FROM report_transactions t JOIN accounts a ON a.id = t.accountId
    WHERE t.spendingMinor IS NOT NULL
    AND ((t.date >= ? AND t.date < ?) OR (t.date >= ? AND t.date < ?))
    ${accountId === null ? '' : 'AND t.accountId = ?'}
    GROUP BY a.currencyCode ORDER BY a.currencyCode`,
    [
      start,
      end,
      previousStart,
      previousSameEnd,
      previousStart,
      start,
      start,
      end,
      previousStart,
      start,
      ...(accountId === null ? [] : [accountId]),
    ],
  );
}
