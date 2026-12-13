import { act, screen, userEvent, waitFor } from '@testing-library/react-native';
import { router } from 'expo-router';
import { setFavoriteAccount } from '@/lib/accounts';
import { createPerson } from '@/lib/lending';
import { addTransfer } from '@/lib/transfers';
import {
  addCategory,
  addExpense,
  addIncome,
  liquid,
  replaceAccounts,
  type QuickAddOptions,
} from '@/test/app-data';
import {
  failQueries,
  failReadsAfterNextCommit,
  holdQueries,
  holdQueriesAfterNextCommit,
} from '@/test/expo-sqlite-stand-in';
import { freshDatabase } from '@/test/fresh-database';
import { fetchingReads, renderWithQueries } from '@/test/render-with-queries';
import { TransactionSearchScreen } from './index';

jest.mock('expo-sqlite', () => jest.requireActual('@/test/expo-sqlite-stand-in'));
const mockParams: Record<string, string | undefined> = {};
jest.mock('expo-router', () => ({
  router: { push: jest.fn() },
  useLocalSearchParams: () => mockParams,
}));

/**
 * The table that only one read of the screen uses. A test can fail or hold that one read. The
 * first test checks that no other read uses it. The search also reads the categories, so no table
 * belongs to the read of the categories only.
 */
const searchReadTables = {
  results: { table: 'legs' },
  accounts: { table: 'credit_cards' },
};

/** Today in each test. The day headers then name the year of the results. */
const now = new Date(2026, 11, 9, 12);
/** The day of each Transaction, unless a test gives another day. A Saturday. */
const day = new Date(2025, 10, 8, 12);
let cash: number;
let bank: number;
let food: number;

beforeEach(async () => {
  // A write rejects a date after today. The fake clock runs on, so waits still end.
  jest.useFakeTimers({ now, advanceTimers: true });
  for (const key of Object.keys(mockParams)) delete mockParams[key];
  jest.mocked(router.push).mockReset();
  await freshDatabase();
  [cash, bank] = await replaceAccounts(liquid('Cash'), liquid('Bank'));
  await setFavoriteAccount(cash);
  food = await addCategory('Food', 'EXPENSE');
});
afterEach(() => jest.useRealTimers());

/** Where and when a Transaction is added, unless a test gives another Account or day. */
type Placement = { accountId?: number; date?: Date };

/** Adds a $12.50 Expense for Food, from Cash on `day` unless `options` say otherwise. */
const expense = (
  note: string,
  { accountId = cash, date = day, ...options }: Placement & QuickAddOptions = {},
) => addExpense(accountId, 1250, date, { categoryId: food, note, ...options });

/** Adds the Expenses `Row <from>` to `Row <from + count - 1>`. */
async function addRows(count: number, from = 1) {
  for (let index = from; index < from + count; index++) await expense(`Row ${index}`);
}

/** The accessible name of a result row starts with its note, then its Category. */
const receipt = (note: string) => new RegExp(`^${note}, Food`);
/** Finds a result row, which can be muted while newer results load. */
const anyReceipt = (note: string) =>
  screen.queryByRole('button', { name: receipt(note), includeHiddenElements: true });

test.each([
  ['results', 'transaction-search'],
  ['accounts', 'accounts'],
] as const)('only the %s read uses its table', async (read, key) => {
  await expense('Row 1');
  const view = await renderWithQueries(<TransactionSearchScreen />);
  await screen.findByRole('button', { name: receipt('Row 1') });
  const hold = holdQueries(searchReadTables[read]);
  await act(async () => void view.client.invalidateQueries());
  await waitFor(() => expect(fetchingReads(view.client, ([name]) => name)).toEqual([key]));
  await act(async () => hold.release());
});

test('first load shows a skeleton and then the results, and the search field stays usable', async () => {
  const user = userEvent.setup();
  await expense('Row 1');
  await expense('Lunch');
  const read = holdQueries();
  await renderWithQueries(<TransactionSearchScreen />);

  expect(screen.getByLabelText('Loading results')).toBeOnTheScreen();
  await user.type(screen.getByLabelText('Search transactions'), 'Ro');
  await act(async () => read.release());

  expect(await screen.findByRole('button', { name: receipt('Row 1') })).toBeOnTheScreen();
  expect(screen.getByText('1 result · 1 USD')).toBeOnTheScreen();
  expect(screen.queryByRole('button', { name: receipt('Lunch') })).not.toBeOnTheScreen();
  expect(screen.getByLabelText('Search transactions')).toHaveDisplayValue('Ro');
  expect(screen.queryByLabelText('Loading results')).not.toBeOnTheScreen();
});

test('no results shows the empty text', async () => {
  await renderWithQueries(<TransactionSearchScreen />);

  expect(await screen.findByText('No transactions match')).toBeOnTheScreen();
  expect(screen.getByText('0 results')).toBeOnTheScreen();
});

test('a failed search shows an error, and Retry reads again with the search text kept', async () => {
  const user = userEvent.setup();
  await expense('Row 1');
  await expense('Lunch');
  const stopFailing = failQueries(new Error('Disk error'), searchReadTables.results);
  await renderWithQueries(<TransactionSearchScreen />);
  expect(await screen.findByText('Couldn’t load results')).toBeOnTheScreen();

  await user.type(screen.getByLabelText('Search transactions'), 'Row');
  expect(await screen.findByText('Couldn’t load results')).toBeOnTheScreen();
  stopFailing();
  await user.press(screen.getByRole('button', { name: 'Retry' }));

  expect(await screen.findByRole('button', { name: receipt('Row 1') })).toBeOnTheScreen();
  expect(screen.queryByRole('button', { name: receipt('Lunch') })).not.toBeOnTheScreen();
  expect(screen.getByLabelText('Search transactions')).toHaveDisplayValue('Row');
});

test('a data change shows the new results', async () => {
  await expense('Row 1');
  const view = await renderWithQueries(<TransactionSearchScreen />);
  await screen.findByRole('button', { name: receipt('Row 1') });

  const refresh = holdQueriesAfterNextCommit();
  await act(() => expense('Row 2'));
  await waitFor(() => expect(view.client.isFetching()).toBeGreaterThan(0));

  expect(screen.getByRole('button', { name: receipt('Row 1') })).toBeOnTheScreen();
  expect(screen.queryByRole('button', { name: receipt('Row 2') })).not.toBeOnTheScreen();
  expect(screen.queryByLabelText('Loading results')).not.toBeOnTheScreen();
  await act(async () => refresh.release());

  expect(await screen.findByRole('button', { name: receipt('Row 2') })).toBeOnTheScreen();
  expect(screen.getByText('2 results · 2 USD')).toBeOnTheScreen();
});

test('a failed refresh keeps the results and shows an alert with Retry', async () => {
  const user = userEvent.setup();
  await expense('Row 1');
  await renderWithQueries(<TransactionSearchScreen />);
  await screen.findByRole('button', { name: receipt('Row 1') });

  const stopFailing = failReadsAfterNextCommit(new Error('Disk error'));
  await act(() => expense('Row 2'));

  expect(await screen.findByText('Couldn’t refresh results')).toBeOnTheScreen();
  expect(screen.getByRole('button', { name: receipt('Row 1') })).toBeOnTheScreen();
  expect(screen.queryByRole('button', { name: receipt('Row 2') })).not.toBeOnTheScreen();
  stopFailing();
  await user.press(screen.getByRole('button', { name: 'Retry refresh' }));

  expect(await screen.findByRole('button', { name: receipt('Row 2') })).toBeOnTheScreen();
  expect(screen.queryByText('Couldn’t refresh results')).not.toBeOnTheScreen();
});

test('Load more reads the next page, and a failed page shows an alert with Retry', async () => {
  const user = userEvent.setup();
  await addRows(53);
  await renderWithQueries(<TransactionSearchScreen />);
  expect(await screen.findByText('50+ results · 50 USD loaded')).toBeOnTheScreen();

  const stopFailing = failQueries(new Error('Disk error'), searchReadTables.results);
  await user.press(screen.getByRole('button', { name: 'Load more' }));
  expect(await screen.findByText('Couldn’t load more results')).toBeOnTheScreen();
  expect(screen.getByText('50+ results · 50 USD loaded')).toBeOnTheScreen();

  stopFailing();
  await user.press(screen.getByRole('button', { name: 'Retry' }));

  expect(await screen.findByText('53 results · 53 USD')).toBeOnTheScreen();
  expect(screen.queryByRole('button', { name: 'Load more' })).not.toBeOnTheScreen();
  expect(screen.queryByText('Couldn’t load more results')).not.toBeOnTheScreen();
});

describe('a change of search text', () => {
  beforeEach(async () => {
    await expense('Row 1');
    await expense('Box 2');
  });

  test('keeps the previous results visible and muted until the new results arrive', async () => {
    const user = userEvent.setup();
    const view = await renderWithQueries(<TransactionSearchScreen />);
    expect(await screen.findByRole('button', { name: receipt('Row 1') })).toBeOnTheScreen();

    const read = holdQueries(searchReadTables.results);
    await user.type(screen.getByLabelText('Search transactions'), 'x');
    await waitFor(() => expect(view.client.isFetching()).toBe(1));

    expect(screen.queryByLabelText('Loading results')).not.toBeOnTheScreen();
    expect(screen.queryByRole('button', { name: receipt('Row 1') })).not.toBeOnTheScreen();
    expect(anyReceipt('Row 1')).toBeOnTheScreen();
    await act(async () => read.release());

    expect(await screen.findByRole('button', { name: receipt('Box 2') })).toBeOnTheScreen();
    expect(anyReceipt('Row 1')).not.toBeOnTheScreen();
  });

  test('during the pending first read shows only the results of the new text', async () => {
    const user = userEvent.setup();
    const read = holdQueries(searchReadTables.results);
    const view = await renderWithQueries(<TransactionSearchScreen />);
    await waitFor(() => expect(view.client.isFetching()).toBe(1));

    await user.type(screen.getByLabelText('Search transactions'), 'x');
    await waitFor(() => expect(view.client.isFetching()).toBe(2));
    await act(async () => read.release());

    expect(await screen.findByRole('button', { name: receipt('Box 2') })).toBeOnTheScreen();
    expect(anyReceipt('Row 1')).not.toBeOnTheScreen();
  });

  test('a return to failed text reads again', async () => {
    const user = userEvent.setup();
    const stopFailing = failQueries(new Error('Disk error'), searchReadTables.results);
    await renderWithQueries(<TransactionSearchScreen />);
    expect(await screen.findByText('Couldn’t load results')).toBeOnTheScreen();
    stopFailing();

    await user.type(screen.getByLabelText('Search transactions'), 'x');
    expect(await screen.findByRole('button', { name: receipt('Box 2') })).toBeOnTheScreen();
    expect(anyReceipt('Row 1')).not.toBeOnTheScreen();

    await user.clear(screen.getByLabelText('Search transactions'));
    expect(await screen.findByRole('button', { name: receipt('Row 1') })).toBeOnTheScreen();
    expect(screen.queryByText('Couldn’t load results')).not.toBeOnTheScreen();
  });
});

test('opens with the search and the Account that Home passes', async () => {
  await expense('Lunch with Rahim', { accountId: bank });
  await expense('Tea with Rahim');
  await expense('Lunch', { accountId: bank });
  mockParams.accountId = String(bank);
  mockParams.query = 'rahim';
  await renderWithQueries(<TransactionSearchScreen />);

  expect(await screen.findByRole('button', { name: /^Lunch with Rahim, Food/ })).toBeOnTheScreen();
  expect(screen.getByText('1 result · 1 USD')).toBeOnTheScreen();
  expect(screen.getByLabelText('Search transactions')).toHaveDisplayValue('rahim');
  expect(await screen.findByRole('button', { name: 'Account: Bank ×' })).toBeOnTheScreen();
});

test('opens with the Category, the dates and the type that a report row passes', async () => {
  const coffee = await addCategory('Coffee', 'EXPENSE', { parentId: food });
  await expense('Lunch', { date: new Date(2026, 10, 10, 12) });
  await expense('Latte', { categoryId: coffee, date: new Date(2026, 10, 30, 12) });
  await expense('Old lunch', { date: new Date(2026, 9, 31, 12) });
  await expense('Taxi', { categoryId: null, date: new Date(2026, 10, 10, 12) });
  mockParams.categoryId = String(food);
  mockParams.startDate = '2026-11-01';
  mockParams.endDate = '2026-11-30';
  mockParams.type = 'EXPENSE';
  await renderWithQueries(<TransactionSearchScreen />);

  expect(await screen.findByText('2 results · 2 USD')).toBeOnTheScreen();
  expect(screen.getByRole('button', { name: /^Latte, Coffee/ })).toBeOnTheScreen();
  expect(screen.getByRole('button', { name: receipt('Lunch') })).toBeOnTheScreen();
  expect(await screen.findByRole('button', { name: 'Category: Food ×' })).toBeOnTheScreen();
  expect(screen.getByRole('button', { name: 'Edit filters, 3 in use' })).toBeOnTheScreen();
});

test('ignores route filters that are not valid', async () => {
  await expense('Lunch', { categoryId: null });
  await addIncome(cash, 500, day);
  mockParams.categoryId = 'x';
  mockParams.startDate = '2026-11-31';
  mockParams.endDate = '2026-11-30';
  mockParams.type = 'LOAN';
  await renderWithQueries(<TransactionSearchScreen />);

  expect(await screen.findByText('2 results · 2 USD')).toBeOnTheScreen();
  expect(screen.getByRole('button', { name: 'Edit filters' })).toBeOnTheScreen();
});

describe('active filter chips', () => {
  beforeEach(async () => {
    await expense('Lunch');
    await expense('Groceries', { accountId: bank });
    mockParams.accountId = String(bank);
  });

  test('show "Selected" until the names load, and a chip press clears its filter', async () => {
    const user = userEvent.setup();
    const accounts = holdQueries(searchReadTables.accounts);
    await renderWithQueries(<TransactionSearchScreen />);

    expect(await screen.findByRole('button', { name: receipt('Groceries') })).toBeOnTheScreen();
    expect(screen.queryByRole('button', { name: receipt('Lunch') })).not.toBeOnTheScreen();
    expect(screen.getByRole('button', { name: 'Account: Selected ×' })).toBeOnTheScreen();
    await act(async () => accounts.release());
    expect(await screen.findByRole('button', { name: 'Account: Bank ×' })).toBeOnTheScreen();

    await user.press(screen.getByRole('button', { name: 'Account: Bank ×' }));
    expect(screen.queryByRole('button', { name: /^Account:/ })).not.toBeOnTheScreen();
    expect(await screen.findByRole('button', { name: receipt('Lunch') })).toBeOnTheScreen();
  });

  test('show "Selected" when the names fail to load, and a chip press still clears its filter', async () => {
    const user = userEvent.setup();
    failQueries(new Error('Disk error'), searchReadTables.accounts);
    await renderWithQueries(<TransactionSearchScreen />);
    await screen.findByRole('button', { name: receipt('Groceries') });

    expect(screen.getByRole('button', { name: 'Account: Selected ×' })).toBeOnTheScreen();
    await user.press(screen.getByRole('button', { name: 'Account: Selected ×' }));
    expect(screen.queryByRole('button', { name: /^Account:/ })).not.toBeOnTheScreen();
    expect(await screen.findByRole('button', { name: receipt('Lunch') })).toBeOnTheScreen();
  });
});

describe('the filter modal', () => {
  beforeEach(() => expense('Lunch'));

  test('applies the chosen account and type', async () => {
    const user = userEvent.setup();
    await expense('Groceries', { accountId: bank });
    await addIncome(bank, 500, day, { note: 'Pay' });
    await renderWithQueries(<TransactionSearchScreen />);
    await screen.findByRole('button', { name: receipt('Lunch') });

    await user.press(screen.getByRole('button', { name: 'Edit filters' }));
    await user.press(await screen.findByRole('button', { name: 'Bank' }));
    await user.press(screen.getByRole('button', { name: 'expense' }));
    await user.press(screen.getByRole('button', { name: 'Show results' }));

    expect(await screen.findByText('1 result · 1 USD')).toBeOnTheScreen();
    expect(screen.getByRole('button', { name: receipt('Groceries') })).toBeOnTheScreen();
    expect(screen.getByRole('button', { name: 'Account: Bank ×' })).toBeOnTheScreen();
    expect(screen.getByRole('button', { name: 'Type: expense ×' })).toBeOnTheScreen();
  });

  test('shows an error with Retry for the options, and the other filters stay usable', async () => {
    const user = userEvent.setup();
    const stopFailing = failQueries(new Error('Disk error'), searchReadTables.accounts);
    await renderWithQueries(<TransactionSearchScreen />);
    await screen.findByRole('button', { name: receipt('Lunch') });

    await user.press(screen.getByRole('button', { name: 'Edit filters' }));
    expect(
      await screen.findByText('Could not load tags, categories and accounts.'),
    ).toBeOnTheScreen();
    await user.press(screen.getByRole('button', { name: 'income' }));
    expect(screen.getByRole('button', { name: 'income' })).toBeSelected();

    stopFailing();
    await user.press(screen.getByRole('button', { name: 'Retry tags, categories and accounts' }));
    expect(await screen.findByRole('button', { name: 'Food · expense' })).toBeOnTheScreen();
    expect(screen.getByRole('button', { name: 'Bank' })).toBeOnTheScreen();
    expect(screen.getByRole('button', { name: 'income' })).toBeSelected();
  });

  test('shows a skeleton for the options while they load', async () => {
    const user = userEvent.setup();
    const options = holdQueries(searchReadTables.accounts);
    await renderWithQueries(<TransactionSearchScreen />);
    await screen.findByRole('button', { name: receipt('Lunch') });

    await user.press(screen.getByRole('button', { name: 'Edit filters' }));
    expect(screen.getByLabelText('Loading tags, categories and accounts')).toBeOnTheScreen();
    expect(screen.getByRole('button', { name: 'Show results' })).toBeEnabled();
    await act(async () => options.release());

    expect(await screen.findByRole('button', { name: 'Cash' })).toBeOnTheScreen();
    expect(screen.queryByLabelText('Loading tags, categories and accounts')).not.toBeOnTheScreen();
  });
});

describe('the shared row', () => {
  test('an excluded Expense leads with its note and shows what is owed and Excluded', async () => {
    const rafi = await createPerson('Rafi');
    await expense('Monitor', {
      excludeFromReport: true,
      shares: [{ personId: rafi.id, amountMinor: 500 }],
    });
    await renderWithQueries(<TransactionSearchScreen />);
    expect(
      await screen.findByRole('button', {
        name: 'Monitor, Food · Cash, −$12.50, $5.00 owed, Excluded',
      }),
    ).toBeOnTheScreen();
  });

  test('a reimbursement names the payer and the Expense it pays back', async () => {
    const coffee = await addCategory('Coffee', 'EXPENSE', { parentId: food });
    const rafi = await createPerson('Rafi');
    const coffeeId = await expense('', {
      categoryId: coffee,
      date: new Date(2025, 10, 6, 12),
      shares: [{ personId: rafi.id, amountMinor: 300 }],
    });
    await addIncome(cash, 300, day, {
      reimbursement: { expenseId: coffeeId, personId: rafi.id },
    });
    await renderWithQueries(<TransactionSearchScreen />);
    expect(
      await screen.findByRole('button', {
        name: 'Reimbursement from Rafi, for Coffee · 6 Nov · Cash, +$3.00',
      }),
    ).toBeOnTheScreen();
  });

  test('a Transfer on All accounts shows its route', async () => {
    await addTransfer({
      amountMinor: 1250,
      fromAccountId: cash,
      toAccountId: bank,
      note: null,
      date: day,
    });
    await renderWithQueries(<TransactionSearchScreen />);
    expect(
      await screen.findByRole('button', { name: 'Cash → Bank, Transfer, $12.50' }),
    ).toBeOnTheScreen();
  });

  test('day headers name the weekday, and the year of another year', async () => {
    await expense('Lunch');
    await expense('Tea', { date: new Date(2025, 10, 7, 12) });
    await renderWithQueries(<TransactionSearchScreen />);
    expect(await screen.findByRole('header', { name: '8 Nov 2025 · Sat' })).toBeOnTheScreen();
    expect(screen.getByRole('header', { name: '7 Nov 2025 · Fri' })).toBeOnTheScreen();
  });

  test('on one Account leaves out its name and gives a Transfer its direction', async () => {
    await expense('Lunch');
    await addTransfer({
      amountMinor: 1250,
      fromAccountId: cash,
      toAccountId: bank,
      note: null,
      date: day,
    });
    mockParams.accountId = String(cash);
    await renderWithQueries(<TransactionSearchScreen />);
    expect(await screen.findByRole('button', { name: 'Lunch, Food, −$12.50' })).toBeOnTheScreen();
    expect(screen.getByRole('button', { name: 'To Bank, Transfer, −$12.50' })).toBeOnTheScreen();
  });

  test('opens the receipt of the row', async () => {
    const user = userEvent.setup();
    const lunch = await expense('Lunch');
    await renderWithQueries(<TransactionSearchScreen />);
    await user.press(await screen.findByRole('button', { name: receipt('Lunch') }));
    expect(router.push).toHaveBeenCalledWith({
      pathname: '/transaction/[id]',
      params: { id: String(lunch) },
    });
  });
});

describe('clearing filters', () => {
  test('the filter button counts the filters, and Clear all removes them but keeps the text', async () => {
    const user = userEvent.setup();
    await expense('Lunch at Bank', { accountId: bank });
    await expense('Lunch anywhere');
    await expense('Tea');
    mockParams.accountId = String(bank);
    mockParams.type = 'EXPENSE';
    mockParams.query = 'lunch';
    await renderWithQueries(<TransactionSearchScreen />);
    await screen.findByRole('button', { name: receipt('Lunch at Bank') });
    expect(screen.queryByRole('button', { name: receipt('Lunch anywhere') })).not.toBeOnTheScreen();

    expect(screen.getByRole('button', { name: 'Edit filters, 2 in use' })).toBeOnTheScreen();
    await user.press(screen.getByRole('button', { name: 'Clear all filters' }));

    expect(
      await screen.findByRole('button', { name: receipt('Lunch anywhere') }),
    ).toBeOnTheScreen();
    expect(screen.getByRole('button', { name: receipt('Lunch at Bank') })).toBeOnTheScreen();
    expect(screen.queryByRole('button', { name: receipt('Tea') })).not.toBeOnTheScreen();
    expect(screen.getByRole('button', { name: 'Edit filters' })).toBeOnTheScreen();
    expect(screen.queryByRole('button', { name: 'Clear all filters' })).not.toBeOnTheScreen();
    expect(screen.getByLabelText('Search transactions')).toHaveDisplayValue('lunch');
  });

  test('an empty result with filters offers Clear filters', async () => {
    const user = userEvent.setup();
    await expense('Lunch');
    mockParams.type = 'INCOME';
    await renderWithQueries(<TransactionSearchScreen />);

    expect(await screen.findByText('Try clearing a filter.')).toBeOnTheScreen();
    await user.press(screen.getByRole('button', { name: 'Clear filters' }));

    expect(await screen.findByRole('button', { name: receipt('Lunch') })).toBeOnTheScreen();
  });

  test('an empty result with only search text offers to show all transactions', async () => {
    const user = userEvent.setup();
    await expense('Lunch');
    mockParams.query = 'zzz';
    await renderWithQueries(<TransactionSearchScreen />);

    expect(await screen.findByText('Try another search.')).toBeOnTheScreen();
    expect(screen.queryByRole('button', { name: 'Clear filters' })).not.toBeOnTheScreen();
    await user.press(screen.getByRole('button', { name: 'Show all transactions' }));

    expect(await screen.findByRole('button', { name: receipt('Lunch') })).toBeOnTheScreen();
    expect(screen.getByLabelText('Search transactions')).toHaveDisplayValue('');
  });
});
