import { accountKindSql, type AccountKindName } from './account-kind.ts';

/**
 * A role that an Account can fill. The kind of the Account and its archive state decide
 * if the Account can fill the role. The SQLite triggers stay the last guard (ADR 0015).
 */
export type AccountRole = keyof typeof roles;

type RoleRule = {
  kinds: readonly AccountKindName[];
  /** True when an archived Account can also fill the role. */
  keepsArchived: boolean;
};

const roles = {
  /** The Favorite Account that Quick add opens with. */
  favorite: { kinds: ['LIQUID', 'CREDIT_CARD'], keepsArchived: false },
  /** An Account that the Home deck shows. */
  homeDeck: { kinds: ['LIQUID', 'CREDIT_CARD'], keepsArchived: false },
  /** The Liquid Account that pays a Credit Card by default. */
  cardPayer: { kinds: ['LIQUID'], keepsArchived: false },
  /** The Liquid Account that the Investment screen suggests for money in and out. */
  investmentCash: { kinds: ['LIQUID'], keepsArchived: false },
  /**
   * The Account of an Expense or an Income. A saved Transaction can stay on an archived
   * Account. The Account list of a new entry hides archived Accounts.
   */
  entryAccount: { kinds: ['LIQUID', 'CREDIT_CARD'], keepsArchived: true },
  /** The Liquid Account that receives a Dividend. */
  dividendDestination: { kinds: ['LIQUID'], keepsArchived: true },
  /** An Account whose Transactions the Home list shows. */
  homeActivity: { kinds: ['LIQUID', 'CREDIT_CARD'], keepsArchived: true },
} satisfies Record<string, RoleRule>;

/** Returns true when the Account can fill the role. An Account without `archived` is active. */
export function canFillRole(
  role: AccountRole,
  account: { kind: AccountKindName; archived?: number | boolean },
): boolean {
  const rule: RoleRule = roles[role];
  return (rule.keepsArchived || !account.archived) && rule.kinds.includes(account.kind);
}

/** SQL that is true when the Account with the id `accountId` can fill the role. */
export function accountRoleSql(role: AccountRole, accountId: string): string {
  const rule: RoleRule = roles[role];
  const kinds = rule.kinds.map((kind) => `'${kind}'`).join(', ');
  const active = rule.keepsArchived ? '' : 'role_account.archived = 0 AND ';
  return `${accountId} IN (SELECT role_account.id FROM accounts role_account
    WHERE ${active}${accountKindSql('role_account')} IN (${kinds}))`;
}
