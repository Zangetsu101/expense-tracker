import type { Account } from './database';

/** The archive state that each Account read sets. */
type ArchiveState = { archived: boolean };

/**
 * An Account that is not archived. A read of active Accounts gives this type, and a prop
 * that must never show an archived Account takes it.
 */
export type ActiveAccount<A extends ArchiveState = Account> = A & { archived: false };

export const isActiveAccount = <A extends ArchiveState>(account: A): account is ActiveAccount<A> =>
  !account.archived;
