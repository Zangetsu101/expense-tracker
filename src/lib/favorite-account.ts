// The rule for the Favorite Account, which Quick add opens with. The guard and the SQL fragment
// are two copies of one rule. The tests check that they agree.
import type { SQLiteDatabase } from 'expo-sqlite';
import { isActiveAccount, type ActiveAccount, type ArchivableAccount } from './account-archive.ts';
import {
  accountKindSql,
  isInvestmentAccount,
  type CreditCardAccount,
  type LiquidAccount,
} from './account-kind.ts';

/** An Account that can be the Favorite: an active Liquid Account or Credit Card. */
export type FavoriteCandidate<A extends ArchivableAccount> = ActiveAccount<A> &
  (LiquidAccount | CreditCardAccount);

export const isFavoriteCandidate = <A extends ArchivableAccount>(
  account: A,
): account is FavoriteCandidate<A> => isActiveAccount(account) && !isInvestmentAccount(account);

/** SQL that is true when the Account with the alias `account` can be the Favorite. */
export const favoriteCandidateSql = (account: string) =>
  `(${account}.archived = 0 AND ${accountKindSql(account)} != 'INVESTMENT')`;

/**
 * SQL that writes the Account with the id `?` as the Favorite, if it can be the Favorite. With
 * `ifNone`, it writes only when no Account is the Favorite.
 */
const writeFavoriteSql = (mode: 'replace' | 'ifNone') =>
  `INSERT ${mode === 'replace' ? 'OR REPLACE' : ''} INTO app_settings (key, value)
  SELECT 'favoriteAccountId', json(a.id) FROM accounts a
  WHERE a.id = ? AND ${favoriteCandidateSql('a')}
  ${mode === 'ifNone' ? "AND NOT EXISTS (SELECT 1 FROM app_settings WHERE key = 'favoriteAccountId')" : ''}`;

/** Makes the Account the Favorite. Returns false when the Account cannot be the Favorite. */
export async function saveFavorite(
  tx: Pick<SQLiteDatabase, 'runAsync'>,
  accountId: number,
): Promise<boolean> {
  const result = await tx.runAsync(writeFavoriteSql('replace'), [accountId]);
  return result.changes === 1;
}

/** Makes the Account the Favorite when no Account is the Favorite and the Account can be one. */
export async function saveFavoriteIfNone(
  tx: Pick<SQLiteDatabase, 'runAsync'>,
  accountId: number,
): Promise<void> {
  await tx.runAsync(writeFavoriteSql('ifNone'), [accountId]);
}
