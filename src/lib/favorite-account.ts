// The rule for the Favorite Account, which Quick add opens with. The guard and the SQL fragment
// are two copies of one rule. The tests check that they agree.
import type { SQLiteDatabase } from 'expo-sqlite';
import { isActiveAccount, type ActiveAccount } from './account-archive.ts';
import {
  accountKindSql,
  isInvestmentAccount,
  type AccountKind,
  type CreditCardAccount,
  type LiquidAccount,
} from './account-kind.ts';

type AccountState = AccountKind & { archived: boolean };

/** An Account that can be the Favorite: an active Liquid Account or Credit Card. */
export type FavoriteCandidate<A extends AccountState> = ActiveAccount<A> &
  (LiquidAccount | CreditCardAccount);

export const isFavoriteCandidate = <A extends AccountState>(
  account: A,
): account is FavoriteCandidate<A> => isActiveAccount(account) && !isInvestmentAccount(account);

/** SQL that is true when the Account with the alias `account` can be the Favorite. */
export const favoriteCandidateSql = (account: string) =>
  `(${account}.archived = 0 AND ${accountKindSql(account)} != 'INVESTMENT')`;

/** Makes the Account the Favorite. Returns false when the Account cannot be the Favorite. */
export async function saveFavorite(
  tx: Pick<SQLiteDatabase, 'runAsync'>,
  accountId: number,
): Promise<boolean> {
  const result = await tx.runAsync(
    `INSERT OR REPLACE INTO app_settings (key, value)
    SELECT 'favoriteAccountId', json(a.id) FROM accounts a
    WHERE a.id = ? AND ${favoriteCandidateSql('a')}`,
    [accountId],
  );
  return result.changes === 1;
}
