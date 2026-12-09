import {
  createAccount,
  deleteAccount,
  listManagedAccounts,
  type AccountInput,
} from '@/lib/accounts';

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
