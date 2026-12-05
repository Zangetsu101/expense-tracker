import {
  accountKindColumns,
  readAccountKind,
  type AccountKind,
  type AccountKindRow,
} from './account-kind.ts';
import { defaultCurrencyCode } from './currency.ts';
import { notifyDataChanged } from './data-changes.ts';
import { openLedger } from './legs-schema.ts';
import * as SQLite from 'expo-sqlite';

export type Account = {
  id: number;
  name: string;
  currencyCode: string;
  isFavorite: number;
  archived?: number;
} & AccountKind;

/** The Account fields that a Transfer form needs. */
export type AccountSnapshot = Pick<Account, 'id' | 'name' | 'currencyCode'>;

/** SQL for the id of the favorite Account, or null. */
export const favoriteAccountIdSql =
  "(SELECT CAST(value AS INTEGER) FROM app_settings WHERE key = 'favoriteAccountId')";
/** SQL that is 1 for the favorite Account and 0 for the others. */
export const isFavoriteSql = (account: string) => `(${account}.id IS ${favoriteAccountIdSql})`;

let connection: Promise<SQLite.SQLiteDatabase> | undefined;
let failed = false;
/**
 * Opens the database. The promise resolves only after the schema is ready. All callers
 * share one promise. A failed promise stays until resetDatabase(), so a render or a
 * background task cannot open the database again on its own.
 */
export function database() {
  connection ??= SQLite.openDatabaseAsync('expense-poc.db')
    .then(async (db) => {
      await openLedger(db);
      const cash = await db.runAsync(
        "INSERT INTO accounts (name, currencyCode) SELECT 'Cash', ? WHERE NOT EXISTS (SELECT 1 FROM accounts)",
        [defaultCurrencyCode],
      );
      // The new Cash Account is the only Account, and it is the favorite.
      if (cash.changes === 1)
        await db.runAsync(
          "INSERT OR REPLACE INTO app_settings (key, value) SELECT 'favoriteAccountId', json(MAX(id)) FROM accounts",
        );
      await db.runAsync(
        "INSERT INTO categories (name, type) SELECT 'Other', 'EXPENSE' WHERE NOT EXISTS (SELECT 1 FROM categories WHERE type = 'EXPENSE')",
      );
      return db;
    })
    .catch((error) => {
      failed = true;
      throw error;
    });
  return connection;
}

/** Forgets a failed open, so that the next database() call tries again. */
export function resetDatabase() {
  if (!failed) return;
  failed = false;
  connection = undefined;
}

export async function listAccounts(options?: { includeArchived?: boolean }): Promise<Account[]> {
  const where = options?.includeArchived ? '' : 'WHERE a.archived = 0';
  const rows = await (
    await database()
  ).getAllAsync<Omit<Account, keyof AccountKind> & AccountKindRow>(
    `SELECT a.id, a.name, a.currencyCode, a.archived, ${isFavoriteSql('a')} AS isFavorite,
      ${accountKindColumns('a')}
    FROM accounts a
    ${where}
    ORDER BY a.archived ASC, isFavorite DESC, a.name, a.id`,
  );
  return rows.map(readAccountKind);
}
export async function setFavoriteAccount(accountId: number) {
  const db = await database();
  await db.withExclusiveTransactionAsync(async (tx) => {
    const account = await tx.getFirstAsync<{ id: number }>(
      'SELECT id FROM accounts WHERE id = ? AND archived = 0 AND id NOT IN (SELECT accountId FROM investments)',
      [accountId],
    );
    if (!account) throw new Error('Choose an active regular Account or Credit Card as Favorite.');
    await tx.runAsync(
      "INSERT OR REPLACE INTO app_settings (key, value) VALUES ('favoriteAccountId', json(?))",
      [accountId],
    );
  });
  notifyDataChanged();
}
export function epochDay(date: Date) {
  return Math.floor(Date.UTC(date.getFullYear(), date.getMonth(), date.getDate()) / 86400000);
}
export function dateFromEpochDay(day: number) {
  const utc = new Date(day * 86400000);
  return new Date(utc.getUTCFullYear(), utc.getUTCMonth(), utc.getUTCDate(), 12);
}
