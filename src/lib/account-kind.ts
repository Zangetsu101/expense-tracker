/** The settings of a Credit Card. Only a Credit Card has them. */
export type CreditCardSettings = {
  /** The liquid Account that pays the card by default, or null. */
  parentAccountId: number | null;
  statementDay: number | null;
  dueDay: number | null;
};

/**
 * The kind of an Account. An Account has exactly one kind. Only the Credit Card variant
 * carries the Credit Card settings. A read can give a wider `card` value, such as a Bill.
 */
export type AccountKind<Card extends CreditCardSettings = CreditCardSettings> =
  { kind: 'LIQUID' } | { kind: 'CREDIT_CARD'; card: Card } | { kind: 'INVESTMENT' };

export type AccountKindName = AccountKind['kind'];

/**
 * SQL for the kind name of the Account with the alias `account`. The `investments` and
 * `credit_cards` tables mark the kind (ADR 0015). An Account without a marker is liquid.
 */
export const accountKindSql = (account: string) =>
  `CASE WHEN EXISTS (SELECT 1 FROM investments WHERE accountId = ${account}.id) THEN 'INVESTMENT'
    WHEN EXISTS (SELECT 1 FROM credit_cards WHERE accountId = ${account}.id) THEN 'CREDIT_CARD'
    ELSE 'LIQUID' END`;

/** SQL for the `kind` and `card` columns of the Account with the alias `account`. Give each row to readAccountKind(). */
export const accountKindColumns = (account: string) =>
  `${accountKindSql(account)} AS kind,
  (SELECT json_object('parentAccountId', parentAccountId, 'statementDay', statementDay, 'dueDay', dueDay)
    FROM credit_cards WHERE accountId = ${account}.id) AS card`;

export type AccountKindRow = { kind: AccountKindName; card: string | null };

/** Changes the `kind` and `card` columns of a row into one AccountKind value. */
export function readAccountKind<Row extends AccountKindRow>({
  kind,
  card,
  ...row
}: Row): Omit<Row, keyof AccountKindRow> & AccountKind {
  if (kind !== 'CREDIT_CARD') return { ...row, kind };
  if (card === null) throw new Error('The Credit Card settings are missing.');
  return { ...row, kind, card: JSON.parse(card) as CreditCardSettings };
}
