import type { SQLiteDatabase } from 'expo-sqlite';
import { isActiveAccount, type ActiveAccount, type ArchivableAccount } from './account-archive.ts';
import {
  accountKindSql,
  isInvestmentAccount,
  type CreditCardAccount,
  type LiquidAccount,
} from './account-kind.ts';

export type FavoriteCandidate<A extends ArchivableAccount> = ActiveAccount<A> &
  (LiquidAccount | CreditCardAccount);

export const isFavoriteCandidate = <A extends ArchivableAccount>(
  account: A,
): account is FavoriteCandidate<A> => isActiveAccount(account) && !isInvestmentAccount(account);

export const favoriteCandidateSql = (account: string) =>
  `(${account}.archived = 0 AND ${accountKindSql(account)} != 'INVESTMENT')`;

const writeFavoriteSql = (mode: 'replace' | 'ifNone') =>
  `INSERT ${mode === 'replace' ? 'OR REPLACE' : ''} INTO app_settings (key, value)
  SELECT 'favoriteAccountId', json(a.id) FROM accounts a
  WHERE a.id = ? AND ${favoriteCandidateSql('a')}
  ${mode === 'ifNone' ? "AND NOT EXISTS (SELECT 1 FROM app_settings WHERE key = 'favoriteAccountId')" : ''}`;

/** Returns false when the Account cannot be the Favorite. */
export async function saveFavorite(
  tx: Pick<SQLiteDatabase, 'runAsync'>,
  accountId: number,
): Promise<boolean> {
  const result = await tx.runAsync(writeFavoriteSql('replace'), [accountId]);
  return result.changes === 1;
}

export async function saveFavoriteIfNone(
  tx: Pick<SQLiteDatabase, 'runAsync'>,
  accountId: number,
): Promise<void> {
  await tx.runAsync(writeFavoriteSql('ifNone'), [accountId]);
}
