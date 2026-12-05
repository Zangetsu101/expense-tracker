import type { AccountKind } from './account-kind.ts';
import type { Account } from './database';

type ArchiveState = { archived: boolean };

export type ArchivableAccount = AccountKind & ArchiveState;

export type ActiveAccount<A extends ArchiveState = Account> = A & { archived: false };

export const isActiveAccount = <A extends ArchiveState>(account: A): account is ActiveAccount<A> =>
  !account.archived;

/** A row in which SQLite gives `archived` as 0 or 1. */
export type ArchiveRow<Row> = Omit<Row, 'archived'> & { archived: number };
