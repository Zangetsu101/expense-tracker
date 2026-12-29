import type { SQLiteBindValue, SQLiteDatabase } from 'expo-sqlite';

/** The settings of a Credit Card. */
export type CreditCardSettings = {
  /** The liquid Account that pays the card by default, or null. */
  parentAccountId: number | null;
  statementDay: number | null;
  dueDay: number | null;
};

export const emptyCardSettings: CreditCardSettings = {
  parentAccountId: null,
  statementDay: null,
  dueDay: null,
};

export const isValidOptionalCardDay = (day: number | null) =>
  day === null || (Number.isInteger(day) && day >= 1 && day <= 31);

export const hasValidDays = ({ statementDay, dueDay }: CreditCardSettings) =>
  isValidOptionalCardDay(statementDay) && isValidOptionalCardDay(dueDay);

export type AccountKind =
  { kind: 'LIQUID' } | { kind: 'CREDIT_CARD'; card: CreditCardSettings } | { kind: 'INVESTMENT' };

export type AccountKindName = AccountKind['kind'];

/** An Account that holds spendable money, such as cash or a bank account. */
export type LiquidAccount = Extract<AccountKind, { kind: 'LIQUID' }>;
export type CreditCardAccount = Extract<AccountKind, { kind: 'CREDIT_CARD' }>;
export type InvestmentAccount = Extract<AccountKind, { kind: 'INVESTMENT' }>;

export const isLiquidAccount = <A extends AccountKind>(account: A): account is A & LiquidAccount =>
  account.kind === 'LIQUID';
export const isCreditCardAccount = <A extends AccountKind>(
  account: A,
): account is A & CreditCardAccount => account.kind === 'CREDIT_CARD';
export const isInvestmentAccount = <A extends AccountKind>(
  account: A,
): account is A & InvestmentAccount => account.kind === 'INVESTMENT';

export const cardSettings = (account: AccountKind): CreditCardSettings | null =>
  isCreditCardAccount(account) ? account.card : null;

/** Adds the kind to `fields`. Only a Credit Card keeps `card`. */
export function withKind<Fields extends object>(
  fields: Fields,
  kind: AccountKindName,
  card: CreditCardSettings | null = null,
): Fields & AccountKind {
  return kind === 'CREDIT_CARD'
    ? { ...fields, kind, card: card ?? emptyCardSettings }
    : { ...fields, kind };
}

/**
 * SQL for the kind name of the Account with the alias `account`. The `investments` table
 * marks an Investment (ADR 0015), and the `credit_cards` table marks a Credit Card. An
 * Account without a marker is liquid.
 */
export const accountKindSql = (account: string) =>
  `CASE WHEN EXISTS (SELECT 1 FROM investments WHERE accountId = ${account}.id) THEN 'INVESTMENT'
    WHEN EXISTS (SELECT 1 FROM credit_cards WHERE accountId = ${account}.id) THEN 'CREDIT_CARD'
    ELSE 'LIQUID' END`;

/** SQL for the `kind` and `card` columns of the Account with the alias `account`. */
const accountKindColumns = (account: string) =>
  `${accountKindSql(account)} AS kind,
  (SELECT json_object('parentAccountId', parentAccountId, 'statementDay', statementDay, 'dueDay', dueDay)
    FROM credit_cards WHERE accountId = ${account}.id) AS card`;

type AccountKindRow = { kind: AccountKindName; card: string | null };

/** Changes the `kind` and `card` columns of a row into one AccountKind value. */
function readAccountKind<Row extends AccountKindRow>({
  kind,
  card,
  ...row
}: Row): Omit<Row, keyof AccountKindRow> & AccountKind {
  if (kind !== 'CREDIT_CARD') return { ...row, kind };
  if (card === null) throw new Error('The Credit Card settings are missing.');
  return { ...row, kind, card: JSON.parse(card) as CreditCardSettings };
}

/**
 * Runs a query for Accounts and adds the kind to each row. Put `kindColumns(alias)` in the
 * SELECT list of `sql`, with the alias of the Account table.
 */
export async function queryAccounts<Fields>(
  db: Pick<SQLiteDatabase, 'getAllAsync'>,
  sql: (kindColumns: (alias: string) => string) => string,
  params: SQLiteBindValue[] = [],
): Promise<(Fields & AccountKind)[]> {
  const rows = await db.getAllAsync<Fields & AccountKindRow>(sql(accountKindColumns), params);
  return rows.map((row) => readAccountKind(row) as Fields & AccountKind);
}
