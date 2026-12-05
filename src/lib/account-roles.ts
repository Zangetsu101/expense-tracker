import { accountKindSql, type AccountKindName } from './account-kind.ts';

/**
 * A role that an Account can fill. The kind of the Account and its archive state decide
 * if the Account can fill the role. The SQLite triggers in `legs-schema.ts` also reject
 * an Account of the wrong kind (ADR 0013).
 */
export type AccountRole = keyof typeof roles;

type RoleRule = {
  kinds: readonly AccountKindName[];
  includesArchived: boolean;
};

const roles = {
  /** The Favorite Account that Quick add opens with. */
  favorite: { kinds: ['LIQUID', 'CREDIT_CARD'], includesArchived: false },
  /** An Account that the Home deck shows. */
  homeDeck: { kinds: ['LIQUID', 'CREDIT_CARD'], includesArchived: false },
  /** The Liquid Account that pays a Credit Card by default. */
  cardPayer: { kinds: ['LIQUID'], includesArchived: false },
  /** The Liquid Account that the Investment screen suggests for money in and out. */
  investmentCash: { kinds: ['LIQUID'], includesArchived: false },
  /** An Account that a Transaction form offers as a choice. */
  formChoice: { kinds: ['LIQUID', 'CREDIT_CARD', 'INVESTMENT'], includesArchived: false },
  /**
   * The Account of an Expense or an Income. A saved Transaction can stay on an archived
   * Account. A form offers only the Accounts that can fill both this role and formChoice.
   */
  entryAccount: { kinds: ['LIQUID', 'CREDIT_CARD'], includesArchived: true },
  /** The Liquid Account that receives a Dividend. */
  dividendDestination: { kinds: ['LIQUID'], includesArchived: true },
  /** An Account whose Transactions the Home list shows. */
  homeActivity: { kinds: ['LIQUID', 'CREDIT_CARD'], includesArchived: true },
  /** An Account whose Currency the Display Rate covers. */
  displayRate: { kinds: ['LIQUID', 'CREDIT_CARD', 'INVESTMENT'], includesArchived: false },
  /** An Account that the Account picker of Reports shows. */
  reportsAccount: { kinds: ['LIQUID', 'CREDIT_CARD', 'INVESTMENT'], includesArchived: false },
} satisfies Record<string, RoleRule>;

/** Returns true when the Account can fill the role. An Account without `archived` is active. */
export function canFillRole(
  role: AccountRole,
  account: { kind: AccountKindName; archived?: number | boolean },
): boolean {
  const rule: RoleRule = roles[role];
  return (rule.includesArchived || !account.archived) && rule.kinds.includes(account.kind);
}

/** SQL that is true when the Account with the id that `accountIdSql` gives can fill the role. */
export function accountRoleSql(role: AccountRole, accountIdSql: string): string {
  const rule: RoleRule = roles[role];
  const kinds = rule.kinds.map((kind) => `'${kind}'`).join(', ');
  const active = rule.includesArchived ? '' : 'role_account.archived = 0 AND ';
  return `${accountIdSql} IN (SELECT role_account.id FROM accounts role_account
    WHERE ${active}${accountKindSql('role_account')} IN (${kinds}))`;
}
