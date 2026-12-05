import type { AccountKind } from './account-kind.ts';
import type { Account } from './database';

/** The archive state that each Account read sets. */
type ArchiveState = { archived: boolean };

/** An Account with its kind and its archive state. The Account rules take this shape. */
export type ArchivableAccount = AccountKind & ArchiveState;

/**
 * An Account that is not archived. A read of active Accounts gives this type, and a prop
 * that must never show an archived Account takes it.
 */
export type ActiveAccount<A extends ArchiveState = Account> = A & { archived: false };

export const isActiveAccount = <A extends ArchiveState>(account: A): account is ActiveAccount<A> =>
  !account.archived;

/** A row in which SQLite gives `archived` as 0 or 1. */
export type ArchiveRow<Row> = Omit<Row, 'archived'> & { archived: number };
