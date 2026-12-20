import {
  createAccount,
  deleteAccount,
  listManagedAccounts,
  type AccountInput,
} from '@/lib/accounts';
import type { CreditCardSettings } from '@/lib/account-kind';
import {
  createCategory,
  listManagedCategories,
  type CategoryType,
  type CreateCategoryInput,
} from '@/lib/categories';
import { subscribeDataChanges } from '@/lib/data-changes';
import { addQuickTransaction, type QuickAddInput } from '@/lib/quick-add-tags';
import { listPeople, saveLendingEntry, type LendingInput } from '@/lib/lending';
import { accountBalances } from '@/lib/reports';
import { loadEditableTransaction } from '@/lib/transaction-edit';
import { addTransfer, loadTransfer } from '@/lib/transfers';
import { sqlite } from './expo-sqlite-stand-in';
import { required } from './required';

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
  {
    currencyCode = 'USD',
    statementDay = null,
    dueDay = null,
  }: Partial<Omit<CreditCardSettings, 'parentAccountId'>> & { currencyCode?: string } = {},
): AccountInput => ({
  name,
  currencyCode,
  openingBalance,
  kind: 'CREDIT_CARD',
  card: { parentAccountId, statementDay, dueDay },
});

export const investment = (
  name: string,
  openingBalance = '0',
  currencyCode = 'USD',
): AccountInput => ({
  name,
  currencyCode,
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

/** Reads the Category with this name through the app, or `undefined`. */
export async function storedCategory(name: string) {
  return (await listManagedCategories()).find((category) => category.name === name);
}

/** Reads the person with this name through the app, or `undefined`. */
export async function storedPerson(name: string) {
  return (await listPeople()).find((person) => person.name === name);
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

/**
 * Records the id of each Transaction that a write announces from now on, such as a save on a
 * screen. Call `stop` when the test ends.
 */
export function recordAddedIds() {
  const ids: number[] = [];
  const stop = subscribeDataChanges((saved) => {
    if (saved) ids.push(saved.id);
  });
  return { ids, stop };
}

export type QuickAddOptions = Partial<
  Pick<
    QuickAddInput,
    'categoryId' | 'note' | 'excludeFromReport' | 'shares' | 'reimbursement' | 'investmentAccountId'
  >
> & {
  /** The Tags as the user types them, for example "trip, work". */
  tags?: string;
};

/** Adds an Expense or an Income with no Category, no note and no Tags, unless `options` give them. */
const addQuick = (
  type: QuickAddInput['type'],
  accountId: number,
  amountMinor: number,
  date: Date,
  { tags = '', ...options }: QuickAddOptions = {},
) =>
  addedId(() =>
    addQuickTransaction(
      { type, amountMinor, accountId, categoryId: null, date, note: null, ...options },
      tags,
    ),
  );

/** Adds an Expense, and returns its id. */
export const addExpense = (
  accountId: number,
  amountMinor: number,
  date: Date,
  options?: QuickAddOptions,
) => addQuick('EXPENSE', accountId, amountMinor, date, options);

/** Adds the same Expense on each of these days. */
export async function addExpenses(
  accountId: number,
  amountMinor: number,
  options: QuickAddOptions,
  ...days: Date[]
) {
  for (const date of days) await addExpense(accountId, amountMinor, date, options);
}

/** Adds an Income, and returns its id. */
export const addIncome = (
  accountId: number,
  amountMinor: number,
  date: Date,
  options?: QuickAddOptions,
) => addQuick('INCOME', accountId, amountMinor, date, options);

/** Moves the same amount between two Accounts in one Currency on `date`. */
export const moveMoney = (
  fromAccountId: number,
  toAccountId: number,
  amountMinor: number,
  date: Date,
) => addTransfer({ fromAccountId, toAccountId, amountMinor, note: null, date });

/** Saves a lending Transaction or a Write-off that needs no confirmation, and returns its id. */
export async function addLending(input: LendingInput) {
  const result = await saveLendingEntry(input);
  if (result.status !== 'saved') throw new Error(`The lending entry needs ${result.status}.`);
  return result.id;
}

/** Creates a Category, and returns its id. */
export async function addCategory(
  name: string,
  type: CategoryType,
  options: Pick<CreateCategoryInput, 'parentId' | 'emoji'> = {},
) {
  await createCategory({ name, type, ...options });
  return (await listManagedCategories()).find((category) => category.name === name)!.id;
}

/** Reads the balance of each Account through the app, by Account name. */
export async function balancesByName() {
  return Object.fromEntries((await accountBalances()).map((a) => [a.name, a.balanceMinor]));
}

/** Reads the names of all tags. No read of the app lists the tags that no Transaction uses. */
export function storedTagNames() {
  return sqlite
    .prepare('SELECT name FROM tags ORDER BY id')
    .all()
    .map((tag) => String(tag.name));
}

/** Reads the Transaction for the edit screen, and fails the test if the app cannot edit it. */
export const editableTransaction = async (id: number) =>
  required(await loadEditableTransaction(id), 'editable Transaction');

/** Reads the Transfer, and fails the test if it does not exist. */
export const storedTransfer = async (id: number) => required(await loadTransfer(id), 'Transfer');
