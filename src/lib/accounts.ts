import {
  accountKindSql,
  cardSettings,
  isInvestmentAccount,
  isLiquidAccount,
  queryAccounts,
  type AccountKind,
  type AccountKindName,
  type LiquidAccount,
} from './account-kind.ts';
import { isActiveAccount, type ActiveAccount } from './account-archive.ts';
import { notifyDataChanged } from './data-changes.ts';
import { database, isFavoriteSql, setFavoriteAccount } from './database';
import { favoriteCandidateSql } from './favorite-account.ts';

export type ManagedAccount = {
  id: number;
  name: string;
  currencyCode: string;
  openingBalanceMinor: number;
  isFavorite: number;
  archived: boolean;
  isDeletable?: number;
} & AccountKind;

/** A Liquid Account that can pay a Credit Card by default. It must be active. */
export type CardPayer<A extends AccountKind & { archived: boolean }> = ActiveAccount<A> &
  LiquidAccount;

export const isCardPayer = <A extends AccountKind & { archived: boolean }>(
  account: A,
): account is CardPayer<A> => isActiveAccount(account) && isLiquidAccount(account);

/** SQL that is true when the Account with the alias `account` can pay a Credit Card. */
export const cardPayerSql = (account: string) =>
  `(${account}.archived = 0 AND ${accountKindSql(account)} = 'LIQUID')`;

export function reverseAmountSign(value: string): string {
  const amount = value.trim();
  return amount.startsWith('-') ? amount.slice(1) : `-${amount.replace(/^\+/, '')}`;
}

export function parseOpeningBalance(value: string): number {
  const text = value.trim();
  if (!/^[+-]?(?:\d+)(?:\.\d{1,2})?$/.test(text))
    throw new Error('Enter an amount with at most two decimal places.');
  const negative = text.startsWith('-');
  const [whole, fraction = ''] = text.replace(/^[+-]/, '').split('.');
  const minor = Number(whole) * 100 + Number(fraction.padEnd(2, '0'));
  if (!Number.isSafeInteger(minor)) throw new Error('Opening balance is too large.');
  return negative ? -minor : minor;
}

const isDeletableSql = (alias: string) =>
  `(NOT EXISTS (SELECT 1 FROM legs WHERE accountId = ${alias}.id)
    AND NOT EXISTS (SELECT 1 FROM investment_dividends WHERE investmentAccountId = ${alias}.id))`;

export async function listManagedAccounts(): Promise<ManagedAccount[]> {
  const accounts = await queryAccounts<
    Omit<ManagedAccount, 'kind' | 'archived'> & { archived: number }
  >(
    await database(),
    (kindColumns) => `SELECT a.id, a.name, a.currencyCode, a.openingBalanceMinor, a.archived,
      ${isFavoriteSql('a')} AS isFavorite, ${kindColumns('a')},
      ${isDeletableSql('a')} AS isDeletable
    FROM accounts a ORDER BY a.archived ASC, isFavorite DESC, a.name COLLATE NOCASE, a.id`,
  );
  return accounts.map((account) => ({ ...account, archived: account.archived === 1 }));
}

export type AccountInput = {
  name: string;
  currencyCode: string;
  openingBalance: string;
} & AccountKind;

export async function createAccount(input: AccountInput): Promise<void> {
  return saveAccount(input);
}

export async function updateAccount(id: number, input: AccountInput): Promise<void> {
  return saveAccount(input, id);
}

async function saveAccount(input: AccountInput, id?: number): Promise<void> {
  const name = input.name.trim();
  const currencyCode = input.currencyCode.trim().toUpperCase();
  if (!name || name.length > 100) throw new Error('Enter an account name (up to 100 characters).');
  if (!/^[A-Z]{3}$/.test(currencyCode)) throw new Error('Enter a three-letter currency code.');
  const openingBalanceMinor = parseOpeningBalance(input.openingBalance);
  const card = cardSettings(input);
  for (const day of [card?.statementDay, card?.dueDay])
    if (day != null && (!Number.isInteger(day) || day < 1 || day > 31))
      throw new Error('Statement and due days must be between 1 and 31.');
  const db = await database();
  await db.withExclusiveTransactionAsync(async (tx) => {
    if (id !== undefined) {
      const old = await tx.getFirstAsync<{ currencyCode: string; kind: AccountKindName }>(
        `SELECT a.currencyCode, ${accountKindSql('a')} AS kind FROM accounts a WHERE a.id = ?`,
        [id],
      );
      if (!old) throw new Error('Account not found.');
      if (old.currencyCode !== currencyCode) throw new Error('Currency cannot be changed.');
      if (isInvestmentAccount(input) && old.kind === 'CREDIT_CARD')
        throw new Error('Change this Credit Card to a regular Account first.');
    }
    const existing = await tx.getFirstAsync(
      'SELECT 1 FROM accounts WHERE name = ? COLLATE NOCASE AND id != ?',
      [name, id ?? -1],
    );
    if (existing) throw new Error('An Account with this name already exists.');
    if (!isLiquidAccount(input)) {
      const child = await tx.getFirstAsync('SELECT 1 FROM credit_cards WHERE parentAccountId = ?', [
        id ?? -1,
      ]);
      if (child)
        throw new Error('Change the cards that pay from this Account before converting it.');
      if (card?.parentAccountId != null) {
        const parent = await tx.getFirstAsync<{ currencyCode: string }>(
          `SELECT a.currencyCode FROM accounts a WHERE a.id = ? AND ${cardPayerSql('a')}`,
          [card.parentAccountId],
        );
        if (!parent || card.parentAccountId === id)
          throw new Error('Choose a different liquid Account.');
      }
    }
    let accountId = id;
    if (accountId === undefined) {
      const result = await tx.runAsync(
        'INSERT INTO accounts (name, currencyCode, openingBalanceMinor) VALUES (?, ?, ?)',
        [name, currencyCode, openingBalanceMinor],
      );
      accountId = result.lastInsertRowId;
    } else {
      await tx.runAsync('UPDATE accounts SET name = ?, openingBalanceMinor = ? WHERE id = ?', [
        name,
        openingBalanceMinor,
        accountId,
      ]);
    }
    if (!isInvestmentAccount(input))
      await tx.runAsync('DELETE FROM investments WHERE accountId = ?', [accountId]);
    if (card)
      await tx.runAsync(
        'INSERT OR REPLACE INTO credit_cards (accountId, parentAccountId, statementDay, dueDay) VALUES (?, ?, ?, ?)',
        [accountId, card.parentAccountId, card.statementDay, card.dueDay],
      );
    else await tx.runAsync('DELETE FROM credit_cards WHERE accountId = ?', [accountId]);
    if (isInvestmentAccount(input))
      await tx.runAsync('INSERT OR IGNORE INTO investments (accountId) VALUES (?)', [accountId]);
  });
  notifyDataChanged();
}

type SqlTransaction = Parameters<
  Parameters<Awaited<ReturnType<typeof database>>['withExclusiveTransactionAsync']>[0]
>[0];

async function reassignFavorite(tx: SqlTransaction): Promise<void> {
  const replacement = await tx.getFirstAsync<{ id: number }>(
    `SELECT a.id FROM accounts a
    WHERE ${favoriteCandidateSql('a')}
    ORDER BY a.name COLLATE NOCASE, a.id LIMIT 1`,
    [],
  );
  if (replacement) {
    await tx.runAsync(
      "INSERT OR REPLACE INTO app_settings (key, value) VALUES ('favoriteAccountId', json(?))",
      [replacement.id],
    );
  } else {
    await tx.runAsync("DELETE FROM app_settings WHERE key = 'favoriteAccountId'", []);
  }
}

export async function archiveAccount(id: number): Promise<void> {
  const db = await database();
  await db.withExclusiveTransactionAsync(async (tx) => {
    const account = await tx.getFirstAsync<{ id: number; isFavorite: number }>(
      `SELECT a.id, ${isFavoriteSql('a')} AS isFavorite FROM accounts a WHERE a.id = ?`,
      [id],
    );
    if (!account) throw new Error('Account not found.');
    await tx.runAsync('UPDATE accounts SET archived = 1 WHERE id = ?', [id]);
    await tx.runAsync('UPDATE credit_cards SET parentAccountId = NULL WHERE parentAccountId = ?', [
      id,
    ]);
    if (account.isFavorite) await reassignFavorite(tx);
  });
  notifyDataChanged();
}

export async function deleteAccount(id: number): Promise<void> {
  const db = await database();
  await db.withExclusiveTransactionAsync(async (tx) => {
    const account = await tx.getFirstAsync<{
      id: number;
      isFavorite: number;
      kind: AccountKindName;
      isDeletable: number;
    }>(
      `SELECT a.id, ${isFavoriteSql('a')} AS isFavorite, ${accountKindSql('a')} AS kind,
        ${isDeletableSql('a')} AS isDeletable
      FROM accounts a WHERE a.id = ?`,
      [id],
    );
    if (!account) throw new Error('Account not found.');
    if (!account.isDeletable) {
      const noun = account.kind === 'INVESTMENT' ? 'Investment' : 'Account';
      throw new Error(
        `A Transaction now uses this ${noun}, so it cannot be deleted. Archive it instead.`,
      );
    }
    await tx.runAsync('UPDATE credit_cards SET parentAccountId = NULL WHERE parentAccountId = ?', [
      id,
    ]);
    await tx.runAsync('DELETE FROM accounts WHERE id = ?', [id]);
    if (account.isFavorite) await reassignFavorite(tx);
  });
  notifyDataChanged();
}

export async function restoreAccount(id: number): Promise<void> {
  const db = await database();
  await db.withExclusiveTransactionAsync(async (tx) => {
    const restored = await tx.runAsync('UPDATE accounts SET archived = 0 WHERE id = ?', [id]);
    if (restored.changes !== 1) throw new Error('Account not found.');
    // The restored Account becomes the Favorite when no Account is the Favorite.
    await tx.runAsync(
      `INSERT INTO app_settings (key, value)
      SELECT 'favoriteAccountId', json(a.id) FROM accounts a
      WHERE a.id = ? AND ${favoriteCandidateSql('a')}
        AND NOT EXISTS (SELECT 1 FROM app_settings WHERE key = 'favoriteAccountId')`,
      [id],
    );
  });
  notifyDataChanged();
}

export { setFavoriteAccount };
