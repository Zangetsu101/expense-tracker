import {
  createAccount,
  deleteAccount,
  listManagedAccounts,
  type AccountInput,
} from '@/lib/accounts';
import { emptyCardSettings } from '@/lib/account-kind';
import { subscribeDataChanges } from '@/lib/data-changes';
import { saveLendingEntry, type LendingInput } from '@/lib/lending';

export const liquid = (name: string, openingBalance = '0', currencyCode = 'USD'): AccountInput => ({
  name,
  currencyCode,
  openingBalance,
  kind: 'LIQUID',
});

export const creditCard = (
  name: string,
  parentAccountId: number | null,
  openingBalance = '0',
): AccountInput => ({
  name,
  currencyCode: 'USD',
  openingBalance,
  kind: 'CREDIT_CARD',
  card: { ...emptyCardSettings, parentAccountId },
});

export const investment = (name: string, openingBalance = '0'): AccountInput => ({
  name,
  currencyCode: 'USD',
  openingBalance,
  kind: 'INVESTMENT',
});

/** Creates the Accounts in order, and returns the id of each one. */
export async function addAccounts(...inputs: AccountInput[]) {
  for (const input of inputs) await createAccount(input);
  const accounts = await listManagedAccounts();
  return inputs.map((input) => accounts.find((account) => account.name === input.name)!.id);
}

/** Replaces the Cash Account of a new install with these Accounts, and returns the new ids. */
export async function replaceAccounts(...inputs: AccountInput[]) {
  for (const { id } of await listManagedAccounts()) await deleteAccount(id);
  return addAccounts(...inputs);
}

/** Reads the Account with this name through the app, or `undefined`. */
export async function storedAccount(name: string) {
  return (await listManagedAccounts()).find((account) => account.name === name);
}

/** Runs a write that adds one Transaction, and returns the id that the write announces. */
export async function addedId(write: () => Promise<unknown>) {
  let id: number | undefined;
  const stop = subscribeDataChanges((saved) => (id = saved?.id));
  try {
    await write();
  } finally {
    stop();
  }
  if (id === undefined) throw new Error('The write did not announce a new Transaction.');
  return id;
}

/** Saves a lending Transaction or a Write-off that needs no confirmation, and returns its id. */
export async function addLending(input: LendingInput) {
  const result = await saveLendingEntry(input);
  if (result.status !== 'saved') throw new Error(`The lending entry needs ${result.status}.`);
  return result.id;
}
