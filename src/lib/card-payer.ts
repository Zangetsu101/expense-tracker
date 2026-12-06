import { isActiveAccount, type ActiveAccount, type ArchivableAccount } from './account-archive.ts';
import { accountKindSql, isLiquidAccount, type LiquidAccount } from './account-kind.ts';

export type CardPayer<A extends ArchivableAccount> = ActiveAccount<A> & LiquidAccount;

export const isCardPayer = <A extends ArchivableAccount>(account: A): account is CardPayer<A> =>
  isActiveAccount(account) && isLiquidAccount(account);

export const cardPayerSql = (account: string) =>
  `(${account}.archived = 0 AND ${accountKindSql(account)} = 'LIQUID')`;
