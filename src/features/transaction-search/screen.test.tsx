import { act, screen, userEvent, waitFor } from '@testing-library/react-native';
import { router } from 'expo-router';
import { listManagedCategories, type ManagedCategory } from '@/lib/categories';
import { notifyDataChanged } from '@/lib/data-changes';
import { listAccounts, type Account } from '@/lib/database';
import type { ListRecord } from '@/lib/transaction-list';
import { searchTransactions, type SearchFilters } from '@/lib/transaction-search';
import { renderWithQueries } from '@/test/render-with-queries';
import { TransactionSearchScreen } from './index';

const mockParams: Record<string, string | undefined> = {};
jest.mock('expo-router', () => ({
  router: { push: jest.fn() },
  useLocalSearchParams: () => mockParams,
}));
jest.mock('expo-symbols', () => ({ SymbolView: () => null }));
jest.mock('react-native-safe-area-context', () => ({
  useSafeAreaInsets: () => ({ top: 0, right: 0, bottom: 0, left: 0 }),
}));
jest.mock('@/lib/database', () => ({ listAccounts: jest.fn() }));
jest.mock('@/lib/categories', () => ({ listManagedCategories: jest.fn() }));
jest.mock('@/lib/transaction-search', () => ({
  ...jest.requireActual('@/lib/transaction-search'),
  searchTransactions: jest.fn(),
}));

const cash: Account = {
  id: 1,
  name: 'Cash',
  currencyCode: 'USD',
  isFavorite: 1,
  archived: false,
  kind: 'LIQUID',
};
const bank: Account = {
  id: 2,
  name: 'Bank',
  currencyCode: 'USD',
  isFavorite: 0,
  archived: false,
  kind: 'LIQUID',
};
const food: ManagedCategory = {
  id: 5,
  name: 'Food',
  type: 'EXPENSE',
  parentId: null,
  parentName: null,
  emoji: null,
};
const row = (id: number, note: string, patch: Partial<ListRecord> = {}): ListRecord => ({
  id,
  type: 'EXPENSE',
  amountMinor: 1250,
  date: 20400,
  note,
  accountId: 1,
  transferAccountId: null,
  accountName: 'Cash',
  transferAccountName: null,
  categoryName: 'Food',
  parentCategoryName: null,
  categoryPath: 'Food',
  categoryEmoji: null,
  excludeFromReport: 0,
  reimbursementExpenseId: null,
  reimbursementExpenseDate: null,
  reimbursementPerson: null,
  reimbursementCategoryPath: null,
  currencyCode: 'USD',
  ...patch,
});
const rows = (count: number, from = 1) =>
  Array.from({ length: count }, (_, index) => row(from + index, `Row ${from + index}`));
/** The accessible name of a result row starts with its note, then its Category. */
const receipt = (note: string) => new RegExp(`^${note}, Food`);

beforeEach(() => {
  for (const key of Object.keys(mockParams)) delete mockParams[key];
  jest.mocked(listAccounts).mockReset().mockResolvedValue([cash, bank]);
  jest.mocked(listManagedCategories).mockReset().mockResolvedValue([food]);
  jest.mocked(searchTransactions).mockReset();
});

async function renderScreen() {
  const view = await renderWithQueries(<TransactionSearchScreen />);
  return view;
}

/** Each search gets a deferred result that the test resolves or rejects. */
function searches() {
  const reads: {
    filters: SearchFilters;
    offset: number | undefined;
    read: PromiseWithResolvers<ListRecord[]>;
  }[] = [];
  jest.mocked(searchTransactions).mockImplementation((filters, offset) => {
    const read = Promise.withResolvers<ListRecord[]>();
    reads.push({ filters, offset, read });
    return read.promise;
  });
  return reads;
}

test('first load shows a skeleton and then the results, and the search field stays usable', async () => {
  const user = userEvent.setup();
  const reads = searches();
  await renderScreen();

  expect(screen.getByLabelText('Loading results')).toBeOnTheScreen();
  await user.type(screen.getByLabelText('Search transactions'), 'Ro');
  await waitFor(() => expect(reads.at(-1)?.filters.query).toBe('Ro'));
  await act(async () => reads.at(-1)!.read.resolve([row(1, 'Row 1')]));

  expect(await screen.findByRole('button', { name: receipt('Row 1') })).toBeOnTheScreen();
  expect(screen.getByText('1 result · 1 USD')).toBeOnTheScreen();
  expect(screen.getByLabelText('Search transactions')).toHaveDisplayValue('Ro');
  expect(screen.queryByLabelText('Loading results')).not.toBeOnTheScreen();
  // Settle the reads of the old text. A read that never settles keeps Jest running.
  await act(async () => reads.forEach(({ read }) => read.resolve([])));
});

test('no results shows the empty text', async () => {
  jest.mocked(searchTransactions).mockResolvedValue([]);
  await renderScreen();

  expect(await screen.findByText('No transactions match')).toBeOnTheScreen();
  expect(screen.getByText('0 results')).toBeOnTheScreen();
});

test('a failed search shows an error, and Retry reads again with the search text kept', async () => {
  const user = userEvent.setup();
  jest.mocked(searchTransactions).mockRejectedValue(new Error('Disk error'));
  await renderScreen();
  expect(await screen.findByText('Couldn’t load results')).toBeOnTheScreen();

  await user.type(screen.getByLabelText('Search transactions'), 'Row');
  expect(await screen.findByText('Couldn’t load results')).toBeOnTheScreen();
  jest.mocked(searchTransactions).mockResolvedValue([row(1, 'Row 1')]);
  await user.press(screen.getByRole('button', { name: 'Retry' }));

  expect(await screen.findByRole('button', { name: receipt('Row 1') })).toBeOnTheScreen();
  expect(screen.getByLabelText('Search transactions')).toHaveDisplayValue('Row');
  expect(searchTransactions).toHaveBeenLastCalledWith(expect.objectContaining({ query: 'Row' }), 0);
});

test('a data change shows the new results', async () => {
  jest.mocked(searchTransactions).mockResolvedValueOnce([row(1, 'Row 1')]);
  await renderScreen();
  await screen.findByRole('button', { name: receipt('Row 1') });

  const refresh = Promise.withResolvers<ListRecord[]>();
  jest.mocked(searchTransactions).mockReturnValueOnce(refresh.promise);
  await act(async () => notifyDataChanged());
  await waitFor(() => expect(searchTransactions).toHaveBeenCalledTimes(2));

  expect(screen.getByRole('button', { name: receipt('Row 1') })).toBeOnTheScreen();
  expect(screen.queryByLabelText('Loading results')).not.toBeOnTheScreen();
  await act(async () => refresh.resolve([]));

  expect(await screen.findByText('No transactions match')).toBeOnTheScreen();
});

test('a failed refresh keeps the results and shows an alert with Retry', async () => {
  const user = userEvent.setup();
  jest.mocked(searchTransactions).mockResolvedValueOnce([row(1, 'Row 1')]);
  await renderScreen();
  await screen.findByRole('button', { name: receipt('Row 1') });

  jest.mocked(searchTransactions).mockRejectedValueOnce(new Error('Disk error'));
  await act(async () => notifyDataChanged());

  expect(await screen.findByText('Couldn’t refresh results')).toBeOnTheScreen();
  expect(screen.getByRole('button', { name: receipt('Row 1') })).toBeOnTheScreen();
  jest.mocked(searchTransactions).mockResolvedValueOnce([row(2, 'Row 2')]);
  await user.press(screen.getByRole('button', { name: 'Retry refresh' }));

  expect(await screen.findByRole('button', { name: receipt('Row 2') })).toBeOnTheScreen();
  expect(screen.queryByText('Couldn’t refresh results')).not.toBeOnTheScreen();
});

test('Load more reads the next page, and a failed page shows an alert with Retry', async () => {
  const user = userEvent.setup();
  jest.mocked(searchTransactions).mockResolvedValueOnce(rows(50));
  await renderScreen();
  expect(await screen.findByText('50+ results · 50 USD loaded')).toBeOnTheScreen();

  jest.mocked(searchTransactions).mockRejectedValueOnce(new Error('Disk error'));
  await user.press(screen.getByRole('button', { name: 'Load more' }));
  expect(await screen.findByText('Couldn’t load more results')).toBeOnTheScreen();
  expect(searchTransactions).toHaveBeenLastCalledWith(expect.anything(), 50);
  expect(screen.getByText('50+ results · 50 USD loaded')).toBeOnTheScreen();

  jest.mocked(searchTransactions).mockResolvedValueOnce(rows(3, 51));
  await user.press(screen.getByRole('button', { name: 'Retry' }));

  expect(await screen.findByText('53 results · 53 USD')).toBeOnTheScreen();
  expect(screen.queryByRole('button', { name: 'Load more' })).not.toBeOnTheScreen();
  expect(screen.queryByText('Couldn’t load more results')).not.toBeOnTheScreen();
});

describe('a change of search text', () => {
  test('keeps the previous results visible and muted until the new results arrive', async () => {
    const user = userEvent.setup();
    const reads = searches();
    await renderScreen();
    await act(async () => reads[0].read.resolve([row(1, 'Row 1')]));
    expect(await screen.findByRole('button', { name: receipt('Row 1') })).toBeOnTheScreen();

    await user.type(screen.getByLabelText('Search transactions'), 'x');
    await waitFor(() => expect(reads).toHaveLength(2));

    expect(screen.queryByLabelText('Loading results')).not.toBeOnTheScreen();
    expect(screen.queryByRole('button', { name: receipt('Row 1') })).not.toBeOnTheScreen();
    expect(
      screen.getByRole('button', { name: receipt('Row 1'), includeHiddenElements: true }),
    ).toBeOnTheScreen();
    await act(async () => reads[1].read.resolve([row(2, 'Row 2')]));

    expect(await screen.findByRole('button', { name: receipt('Row 2') })).toBeOnTheScreen();
    expect(
      screen.queryByRole('button', { name: receipt('Row 1'), includeHiddenElements: true }),
    ).not.toBeOnTheScreen();
  });

  test('during a pending read shows only the results of the new text', async () => {
    const user = userEvent.setup();
    const reads = searches();
    await renderScreen();
    await waitFor(() => expect(reads).toHaveLength(1));

    await user.type(screen.getByLabelText('Search transactions'), 'x');
    await waitFor(() => expect(reads).toHaveLength(2));
    await act(async () => reads[1].read.resolve([row(2, 'Row 2')]));
    expect(await screen.findByRole('button', { name: receipt('Row 2') })).toBeOnTheScreen();

    await act(async () => reads[0].read.resolve([row(1, 'Row 1')]));
    expect(screen.getByRole('button', { name: receipt('Row 2') })).toBeOnTheScreen();
    expect(
      screen.queryByRole('button', { name: receipt('Row 1'), includeHiddenElements: true }),
    ).not.toBeOnTheScreen();
  });

  test('a return to failed text reads again', async () => {
    const user = userEvent.setup();
    const reads = searches();
    await renderScreen();
    await act(async () => reads[0].read.reject(new Error('Disk error')));
    expect(await screen.findByText('Couldn’t load results')).toBeOnTheScreen();

    await user.type(screen.getByLabelText('Search transactions'), 'x');
    await waitFor(() => expect(reads).toHaveLength(2));
    await act(async () => reads[1].read.resolve([row(2, 'Row 2')]));
    expect(await screen.findByRole('button', { name: receipt('Row 2') })).toBeOnTheScreen();

    await user.clear(screen.getByLabelText('Search transactions'));
    await waitFor(() => expect(reads).toHaveLength(3));
    expect(reads[2].filters.query).toBe('');
    await act(async () => reads[2].read.resolve([row(1, 'Row 1')]));
    expect(await screen.findByRole('button', { name: receipt('Row 1') })).toBeOnTheScreen();
  });
});

test('opens with the search and the Account that Home passes', async () => {
  mockParams.accountId = '2';
  mockParams.query = 'rahim';
  jest.mocked(searchTransactions).mockResolvedValue([row(1, 'Lunch with Rahim')]);
  await renderScreen();
  await waitFor(() =>
    expect(searchTransactions).toHaveBeenCalledWith(
      expect.objectContaining({ accountId: 2, query: 'rahim' }),
      0,
    ),
  );
});

test('opens with the Category, the dates and the type that a report row passes', async () => {
  mockParams.categoryId = '5';
  mockParams.startDate = '2026-11-01';
  mockParams.endDate = '2026-11-30';
  mockParams.type = 'EXPENSE';
  jest.mocked(searchTransactions).mockResolvedValue([row(1, 'Lunch')]);
  await renderScreen();
  await waitFor(() =>
    expect(searchTransactions).toHaveBeenCalledWith(
      expect.objectContaining({
        categoryId: 5,
        datePreset: 'CUSTOM',
        startDate: '2026-11-01',
        endDate: '2026-11-30',
        type: 'EXPENSE',
        accountId: null,
      }),
      0,
    ),
  );
  expect(await screen.findByRole('button', { name: 'Category: Food ×' })).toBeOnTheScreen();
});

test('ignores route filters that are not valid', async () => {
  mockParams.categoryId = 'x';
  mockParams.startDate = '2026-11-31';
  mockParams.endDate = '2026-11-30';
  mockParams.type = 'LOAN';
  jest.mocked(searchTransactions).mockResolvedValue([]);
  await renderScreen();
  await waitFor(() =>
    expect(searchTransactions).toHaveBeenCalledWith(
      expect.objectContaining({ categoryId: null, datePreset: 'ANY', type: 'ALL' }),
      0,
    ),
  );
});

describe('active filter chips', () => {
  test('show "Selected" until the names load, and a chip press clears its filter', async () => {
    const user = userEvent.setup();
    mockParams.accountId = '2';
    const accounts = Promise.withResolvers<Account[]>();
    jest.mocked(listAccounts).mockReturnValue(accounts.promise);
    jest.mocked(searchTransactions).mockResolvedValue([row(1, 'Row 1')]);
    await renderScreen();

    expect(screen.getByRole('button', { name: 'Account: Selected ×' })).toBeOnTheScreen();
    expect(searchTransactions).toHaveBeenCalledWith(expect.objectContaining({ accountId: 2 }), 0);
    await act(async () => accounts.resolve([cash, bank]));
    expect(await screen.findByRole('button', { name: 'Account: Bank ×' })).toBeOnTheScreen();

    await user.press(screen.getByRole('button', { name: 'Account: Bank ×' }));
    expect(screen.queryByRole('button', { name: /^Account:/ })).not.toBeOnTheScreen();
    await waitFor(() =>
      expect(searchTransactions).toHaveBeenLastCalledWith(
        expect.objectContaining({ accountId: null }),
        0,
      ),
    );
  });

  test('show "Selected" when the names fail to load, and a chip press still clears its filter', async () => {
    const user = userEvent.setup();
    mockParams.accountId = '2';
    jest.mocked(listAccounts).mockRejectedValue(new Error('Disk error'));
    jest.mocked(searchTransactions).mockResolvedValue([row(1, 'Row 1')]);
    await renderScreen();
    await screen.findByRole('button', { name: receipt('Row 1') });

    expect(screen.getByRole('button', { name: 'Account: Selected ×' })).toBeOnTheScreen();
    await user.press(screen.getByRole('button', { name: 'Account: Selected ×' }));
    expect(screen.queryByRole('button', { name: /^Account:/ })).not.toBeOnTheScreen();
  });
});

describe('the filter modal', () => {
  test('applies the chosen account and type', async () => {
    const user = userEvent.setup();
    jest.mocked(searchTransactions).mockResolvedValue([row(1, 'Row 1')]);
    await renderScreen();
    await screen.findByRole('button', { name: receipt('Row 1') });

    await user.press(screen.getByRole('button', { name: 'Edit filters' }));
    await user.press(await screen.findByRole('button', { name: 'Bank' }));
    await user.press(screen.getByRole('button', { name: 'expense' }));
    await user.press(screen.getByRole('button', { name: 'Show results' }));

    await waitFor(() =>
      expect(searchTransactions).toHaveBeenLastCalledWith(
        expect.objectContaining({ accountId: 2, type: 'EXPENSE' }),
        0,
      ),
    );
    expect(screen.getByRole('button', { name: 'Account: Bank ×' })).toBeOnTheScreen();
    expect(screen.getByRole('button', { name: 'Type: expense ×' })).toBeOnTheScreen();
  });

  test('shows an error with Retry for the options, and the other filters stay usable', async () => {
    const user = userEvent.setup();
    jest.mocked(listManagedCategories).mockRejectedValue(new Error('Disk error'));
    jest.mocked(searchTransactions).mockResolvedValue([row(1, 'Row 1')]);
    await renderScreen();
    await screen.findByRole('button', { name: receipt('Row 1') });

    await user.press(screen.getByRole('button', { name: 'Edit filters' }));
    expect(await screen.findByText('Could not load categories and accounts.')).toBeOnTheScreen();
    await user.press(screen.getByRole('button', { name: 'income' }));
    expect(screen.getByRole('button', { name: 'income' })).toBeSelected();

    jest.mocked(listManagedCategories).mockResolvedValue([food]);
    await user.press(screen.getByRole('button', { name: 'Retry categories and accounts' }));
    expect(await screen.findByRole('button', { name: 'Food · expense' })).toBeOnTheScreen();
    expect(screen.getByRole('button', { name: 'income' })).toBeSelected();
  });

  test('shows a skeleton for the options while they load', async () => {
    const user = userEvent.setup();
    const categories = Promise.withResolvers<ManagedCategory[]>();
    jest.mocked(listManagedCategories).mockReturnValue(categories.promise);
    jest.mocked(searchTransactions).mockResolvedValue([row(1, 'Row 1')]);
    await renderScreen();
    await screen.findByRole('button', { name: receipt('Row 1') });

    await user.press(screen.getByRole('button', { name: 'Edit filters' }));
    expect(screen.getByLabelText('Loading categories and accounts')).toBeOnTheScreen();
    expect(screen.getByRole('button', { name: 'Show results' })).toBeEnabled();
    await act(async () => categories.resolve([food]));

    expect(await screen.findByRole('button', { name: 'Cash' })).toBeOnTheScreen();
    expect(screen.queryByLabelText('Loading categories and accounts')).not.toBeOnTheScreen();
  });
});

describe('the shared row', () => {
  /** Renders the results with a fixed today, so that day headers name the year. */
  async function renderResults(results: ListRecord[]) {
    jest.useFakeTimers({ now: new Date(2026, 11, 9), doNotFake: ['setImmediate', 'nextTick'] });
    jest.mocked(searchTransactions).mockResolvedValue(results);
    await renderScreen();
  }
  afterEach(() => jest.useRealTimers());

  test('an excluded Expense leads with its note and shows what is owed and Excluded', async () => {
    await renderResults([row(1, 'Monitor', { excludeFromReport: 1, owedMinor: 500 })]);
    expect(
      await screen.findByRole('button', {
        name: 'Monitor, Food · Cash, −$12.50, $5.00 owed, Excluded',
      }),
    ).toBeOnTheScreen();
  });

  test('a reimbursement names the payer and the Expense it pays back', async () => {
    await renderResults([
      row(2, '', {
        type: 'INCOME',
        amountMinor: 300,
        reimbursementExpenseId: 1,
        reimbursementExpenseDate: 20398,
        reimbursementPerson: 'Rafi',
        reimbursementCategoryPath: 'Food › Coffee',
      }),
    ]);
    expect(
      await screen.findByRole('button', {
        name: 'Reimbursement from Rafi, for Food › Coffee · 6 Nov · Cash, +$3.00',
      }),
    ).toBeOnTheScreen();
  });

  test('a Transfer on All accounts shows its route', async () => {
    await renderResults([
      row(3, '', {
        type: 'TRANSFER',
        transferAccountId: 2,
        transferAccountName: 'Bank',
        categoryName: null,
        categoryPath: null,
      }),
    ]);
    expect(
      await screen.findByRole('button', { name: 'Cash → Bank, Transfer, $12.50' }),
    ).toBeOnTheScreen();
  });

  test('day headers name the weekday, and the year of another year', async () => {
    await renderResults([row(1, 'Lunch'), row(2, 'Tea', { date: 20399 })]);
    expect(await screen.findByRole('header', { name: '8 Nov 2025 · Sat' })).toBeOnTheScreen();
    expect(screen.getByRole('header', { name: '7 Nov 2025 · Fri' })).toBeOnTheScreen();
  });

  test('on one Account leaves out its name and gives a Transfer its direction', async () => {
    mockParams.accountId = '1';
    jest.mocked(searchTransactions).mockResolvedValue([
      row(1, 'Lunch'),
      row(2, '', {
        type: 'TRANSFER',
        transferAccountId: 2,
        transferAccountName: 'Bank',
        categoryName: null,
        categoryPath: null,
      }),
    ]);
    await renderScreen();
    expect(await screen.findByRole('button', { name: 'Lunch, Food, −$12.50' })).toBeOnTheScreen();
    expect(screen.getByRole('button', { name: 'To Bank, Transfer, −$12.50' })).toBeOnTheScreen();
  });

  test('opens the receipt of the row', async () => {
    const user = userEvent.setup();
    jest.mocked(searchTransactions).mockResolvedValue([row(7, 'Lunch')]);
    await renderScreen();
    await user.press(await screen.findByRole('button', { name: receipt('Lunch') }));
    expect(router.push).toHaveBeenCalledWith({
      pathname: '/transaction/[id]',
      params: { id: '7' },
    });
  });
});

describe('clearing filters', () => {
  test('the filter button counts the filters, and Clear all removes them but keeps the text', async () => {
    const user = userEvent.setup();
    mockParams.accountId = '2';
    mockParams.type = 'EXPENSE';
    mockParams.query = 'lunch';
    jest
      .mocked(searchTransactions)
      .mockImplementation(async (filters) =>
        filters.accountId === null ? [row(2, 'Lunch anywhere')] : [row(1, 'Lunch at Bank')],
      );
    await renderScreen();
    await screen.findByRole('button', { name: receipt('Lunch at Bank') });

    expect(screen.getByRole('button', { name: 'Edit filters, 2 in use' })).toBeOnTheScreen();
    await user.press(screen.getByRole('button', { name: 'Clear all filters' }));

    expect(
      await screen.findByRole('button', { name: receipt('Lunch anywhere') }),
    ).toBeOnTheScreen();
    expect(screen.getByRole('button', { name: 'Edit filters' })).toBeOnTheScreen();
    expect(screen.queryByRole('button', { name: 'Clear all filters' })).not.toBeOnTheScreen();
    expect(screen.getByLabelText('Search transactions')).toHaveDisplayValue('lunch');
  });

  test('an empty result with filters offers Clear filters', async () => {
    const user = userEvent.setup();
    mockParams.type = 'INCOME';
    jest
      .mocked(searchTransactions)
      .mockImplementation(async (filters) => (filters.type === 'ALL' ? [row(1, 'Lunch')] : []));
    await renderScreen();

    expect(await screen.findByText('Try clearing a filter.')).toBeOnTheScreen();
    await user.press(screen.getByRole('button', { name: 'Clear filters' }));

    expect(await screen.findByRole('button', { name: receipt('Lunch') })).toBeOnTheScreen();
  });

  test('an empty result with only search text offers to show all transactions', async () => {
    const user = userEvent.setup();
    mockParams.query = 'zzz';
    jest
      .mocked(searchTransactions)
      .mockImplementation(async (filters) => (filters.query ? [] : [row(1, 'Lunch')]));
    await renderScreen();

    expect(await screen.findByText('Try another search.')).toBeOnTheScreen();
    expect(screen.queryByRole('button', { name: 'Clear filters' })).not.toBeOnTheScreen();
    await user.press(screen.getByRole('button', { name: 'Show all transactions' }));

    expect(await screen.findByRole('button', { name: receipt('Lunch') })).toBeOnTheScreen();
    expect(screen.getByLabelText('Search transactions')).toHaveDisplayValue('');
  });
});
