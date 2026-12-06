import {
  accountKindSql,
  isLiquidAccount,
  type AccountKind,
  type LiquidAccount,
} from './account-kind.ts';

/** A saved Dividend can stay on an archived Account, so the rule does not check the archive state. */
export type DividendDestination<A extends AccountKind> = A & LiquidAccount;

export const isDividendDestination = <A extends AccountKind>(
  account: A,
): account is DividendDestination<A> => isLiquidAccount(account);

export const dividendDestinationSql = (account: string) =>
  `(${accountKindSql(account)} = 'LIQUID')`;
