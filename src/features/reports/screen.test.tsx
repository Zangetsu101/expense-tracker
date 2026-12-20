import { useState } from 'react';
import { Pressable } from 'react-native';
import type { QueryKey } from '@tanstack/react-query';
import { act, screen, userEvent, waitFor, within } from '@testing-library/react-native';
import { router } from 'expo-router';
import { archiveAccount, deleteAccount, setFavoriteAccount } from '@/lib/accounts';
import { QueryTimeContext } from '@/lib/query-time';
import { TabFocusProvider } from '@/lib/screen-focus';
import {
  addAccounts,
  addCategory,
  addExpense,
  addExpenses,
  addIncome,
  liquid,
  replaceAccounts,
} from '@/test/app-data';
import { failQueries, holdQueries, holdQueriesAfterNextCommit } from '@/test/expo-sqlite-stand-in';
import { freshDatabase } from '@/test/fresh-database';
import { localNoon } from '@/test/days';
import { cachedReads, fetchingReads, renderWithQueries } from '@/test/render-with-queries';
import { reportsReadTables } from '@/test/reports-read-tables';
import { ReportsScreen } from './index';
import { reportSettings, saveFiscalStart } from './read-reports.ts';

jest.mock('expo-sqlite', () => jest.requireActual('@/test/expo-sqlite-stand-in'));
let mockFocused = true;
jest.mock('expo-router', () => ({
  Stack: {
    Screen: ({ options }: { options: { headerTitle?: () => React.ReactNode } }) =>
      options.headerTitle?.() ?? null,
  },
  router: { push: jest.fn() },
  useIsFocused: () => mockFocused,
}));
jest.mock('@expo/ui/community/datetime-picker', () => {
  const { Pressable, Text } = jest.requireActual<typeof import('react-native')>('react-native');
  return {
    __esModule: true,
    default: ({ onValueChange }: { onValueChange: (event: unknown, date: Date) => void }) => (
      <Pressable
        accessibilityRole="button"
        accessibilityLabel="Pick 10 March 2026"
        onPress={() => onValueChange({}, new Date(2026, 2, 10, 12))}
      >
        <Text>Date picker</Text>
      </Pressable>
    ),
  };
});

/** Sunday 15 March 2026. */
const now = localNoon(2026, 3, 15);
const offline = new Error('Database unavailable');

let cash: number;
let bank: number;
let food: number;
let groceries: number;
let coffee: number;
let books: number;

/**
 * Cash in USD (the favorite) and Bank in EUR, both empty. Food has the children Groceries and
 * Coffee, and Books has none. The fiscal year starts in July.
 */
beforeEach(async () => {
  mockFocused = true;
  jest.useFakeTimers({ now });
  await freshDatabase();
  [cash, bank] = await replaceAccounts(liquid('Cash'), liquid('Bank', '0', 'EUR'));
  await setFavoriteAccount(cash);
  await saveFiscalStart(6);
  food = await addCategory('Food', 'EXPENSE');
  groceries = await addCategory('Groceries', 'EXPENSE', { parentId: food });
  coffee = await addCategory('Coffee', 'EXPENSE', { parentId: food });
  books = await addCategory('Books', 'EXPENSE');
  jest.mocked(router.push).mockReset();
});
afterEach(() => jest.useRealTimers());

/**
 * This month: Cash gets $120.00 and spends $25.00 on Groceries and $10.00 on Coffee. Bank gets
 * €9.00 and spends €2.00 on Books.
 */
async function addMarch() {
  await addIncome(cash, 12000, localNoon(2026, 3, 1));
  await addExpense(cash, 2500, localNoon(2026, 3, 2), { categoryId: groceries });
  await addExpense(cash, 1000, localNoon(2026, 3, 3), { categoryId: coffee });
  await addIncome(bank, 900, localNoon(2026, 3, 1));
  await addExpense(bank, 200, localNoon(2026, 3, 4), { categoryId: books });
}

/** Cash gets $220.00 in February. */
const addFebruary = () => addIncome(cash, 22000, localNoon(2026, 2, 10));

/** The Pace card with only the Expenses of `addMarch()`. */
const marchPace = /^Pace, \$35\.00 so far, Needs 3 full months · 3 more/;

/** The 2nd day of each month from December to February. */
const usualMonths = [localNoon(2025, 12, 2), localNoon(2026, 1, 2), localNoon(2026, 2, 2)];

const renderScreen = () => renderWithQueries(<ReportsScreen />);

/** The name of a Reports read, such as `range` in `['reports', 'range', ...]`. */
const readName = ([, name]: QueryKey) => name;

async function chooseAccount(user: ReturnType<typeof userEvent.setup>, name: string) {
  await user.press(screen.getByRole('button', { name: 'All accounts, choose account' }));
  await user.press(screen.getByRole('button', { name }));
}

test.each([
  ['spending', 'spending', ['range', 'trend']],
  ['Net worth', 'netWorth', ['netWorth']],
] as const)(
  'of the reads on Reports, only the %s reads use their table',
  async (_, read, names) => {
    await addMarch();
    const view = await renderScreen();
    await screen.findByLabelText('Income, $120.00');
    await screen.findByRole('button', { name: /^Net worth, / });
    const hold = holdQueries(reportsReadTables[read]);
    await act(async () => void view.client.invalidateQueries());
    await waitFor(() => expect(fetchingReads(view.client, readName).sort()).toEqual(names));
    await act(async () => hold.release());
  },
);

test('first load shows a skeleton and then the totals of this month in the main Currency', async () => {
  await addMarch();
  const read = holdQueries();
  await renderScreen();

  expect(screen.getByLabelText('Loading reports')).toBeOnTheScreen();
  await act(async () => read.release());

  expect(await screen.findByLabelText('Income, $120.00')).toBeOnTheScreen();
  expect(screen.getByLabelText('Expense, $35.00')).toBeOnTheScreen();
  expect(screen.getByRole('button', { name: 'Choose range, March 2026' })).toBeOnTheScreen();
  expect(screen.getByRole('radio', { name: 'Show USD' })).toBeChecked();
  expect(screen.queryByLabelText('Loading reports')).not.toBeOnTheScreen();
});

test('first load starts the report read and the Trend reads together', async () => {
  await addMarch();
  const read = holdQueries(reportsReadTables.spending);
  const view = await renderScreen();

  await waitFor(() =>
    expect(fetchingReads(view.client, readName).sort()).toEqual(['range', 'trend']),
  );
  expect(cachedReads(view.client, readName).sort()).toEqual([
    'accounts',
    'netWorth',
    'range',
    'settings',
    'trend',
  ]);
  await act(async () => read.release());
  expect(await screen.findByRole('button', { name: marchPace })).toBeOnTheScreen();
});

test('the arrows move the range by one month, and the next arrow stops at this month', async () => {
  const user = userEvent.setup();
  await addMarch();
  await addFebruary();
  await renderScreen();
  await screen.findByLabelText('Income, $120.00');
  expect(screen.getByRole('button', { name: 'Next range' })).toBeDisabled();

  await user.press(screen.getByRole('button', { name: 'Previous range' }));
  expect(
    await screen.findByRole('button', { name: 'Choose range, February 2026' }),
  ).toBeOnTheScreen();
  expect(await screen.findByLabelText('Income, $220.00')).toBeOnTheScreen();
  expect(screen.getByRole('button', { name: 'Next range' })).toBeEnabled();

  await user.press(screen.getByRole('button', { name: 'Next range' }));
  expect(await screen.findByRole('button', { name: 'Choose range, March 2026' })).toBeOnTheScreen();
  expect(await screen.findByLabelText('Income, $120.00')).toBeOnTheScreen();
});

test('a shortcut in the range sheet fills the range and closes the sheet', async () => {
  const user = userEvent.setup();
  await addMarch();
  // The last fiscal year is from July 2024 to June 2025.
  await addIncome(cash, 700, localNoon(2024, 6, 30));
  await addIncome(cash, 5000, localNoon(2024, 7, 1));
  await addIncome(cash, 300, localNoon(2025, 6, 30));
  await addIncome(cash, 900, localNoon(2025, 7, 1));
  await renderScreen();
  await screen.findByLabelText('Income, $120.00');

  await user.press(screen.getByRole('button', { name: 'Choose range, March 2026' }));
  expect(screen.getByRole('button', { name: 'This month' })).toBeSelected();
  await user.press(screen.getByRole('button', { name: 'Last fiscal year' }));

  expect(await screen.findByRole('button', { name: 'Choose range, FY 2024–25' })).toBeOnTheScreen();
  expect(screen.queryByRole('button', { name: 'Last fiscal year' })).not.toBeOnTheScreen();
  expect(await screen.findByLabelText('Income, $53.00')).toBeOnTheScreen();
});

test('the From date and the To date set any range', async () => {
  const user = userEvent.setup();
  await addMarch();
  await addExpenses(cash, 100, { categoryId: groceries }, localNoon(2026, 3, 10));
  await addExpenses(cash, 400, { categoryId: groceries }, localNoon(2026, 3, 11));
  await renderScreen();
  await screen.findByLabelText('Expense, $40.00');

  await user.press(screen.getByRole('button', { name: 'Choose range, March 2026' }));
  await user.press(screen.getByRole('button', { name: 'To, 31 Mar 2026' }));
  await user.press(screen.getByRole('button', { name: 'Pick 10 March 2026' }));

  expect(screen.getByRole('button', { name: 'To, 10 Mar 2026' })).toBeOnTheScreen();
  expect(await screen.findByLabelText('Expense, $36.00')).toBeOnTheScreen();
  await user.press(screen.getByRole('button', { name: 'Done' }));
  expect(
    screen.getByRole('button', { name: 'Choose range, 1 Mar – 10 Mar 2026' }),
  ).toBeOnTheScreen();
});

test('the first month of the fiscal year changes in the sheet and is saved', async () => {
  const user = userEvent.setup();
  await addMarch();
  // With June as the first month, this fiscal year starts on 1 June 2025.
  await addIncome(cash, 400, localNoon(2025, 5, 31));
  await addIncome(cash, 3000, localNoon(2025, 6, 1));
  await renderScreen();
  await screen.findByLabelText('Income, $120.00');

  await user.press(screen.getByRole('button', { name: 'Choose range, March 2026' }));
  expect(screen.getByText('July')).toBeOnTheScreen();
  await user.press(screen.getByRole('button', { name: 'Earlier month' }));

  expect(screen.getByText('June')).toBeOnTheScreen();
  await waitFor(async () => expect((await reportSettings()).fiscalStart).toBe(5));
  await user.press(screen.getByRole('button', { name: 'This fiscal year' }));
  expect(await screen.findByRole('button', { name: 'Choose range, FY 2025–26' })).toBeOnTheScreen();
  expect(await screen.findByLabelText('Income, $150.00')).toBeOnTheScreen();
});

test('the Currency switch shows one Currency, and one Account hides the switch', async () => {
  const user = userEvent.setup();
  await addMarch();
  const [wallet] = await addAccounts(liquid('Wallet'));
  await addIncome(wallet, 3000, localNoon(2026, 3, 5));
  await renderScreen();
  await screen.findByLabelText('Income, $150.00');

  await user.press(screen.getByRole('radio', { name: 'Show EUR' }));
  expect(await screen.findByLabelText('Income, €9.00')).toBeOnTheScreen();
  expect(screen.getByRole('link', { name: /^Books, €2\.00/ })).toBeOnTheScreen();

  await chooseAccount(user, 'Cash');
  expect(await screen.findByLabelText('Income, $120.00')).toBeOnTheScreen();
  expect(screen.queryByRole('radio', { name: 'Show EUR' })).not.toBeOnTheScreen();
  expect(screen.getByRole('button', { name: 'Cash, choose account' })).toBeOnTheScreen();
});

test('a parent Category opens to show its children, and a row opens its Transactions', async () => {
  const user = userEvent.setup();
  await addMarch();
  await renderScreen();
  await screen.findByLabelText('Income, $120.00');

  const foodRow = screen.getByRole('button', { name: 'Food, $35.00' });
  expect(foodRow).not.toBeExpanded();
  await user.press(foodRow);
  expect(foodRow).toBeExpanded();

  await user.press(screen.getByRole('link', { name: 'Coffee, $10.00' }));
  expect(router.push).toHaveBeenLastCalledWith({
    pathname: '/transactions',
    params: {
      categoryId: String(coffee),
      startDate: '2026-03-01',
      endDate: '2026-03-31',
      type: 'EXPENSE',
      reportSpending: '1',
    },
  });
  await user.press(screen.getByText('All Food Transactions ›'));
  expect(router.push).toHaveBeenLastCalledWith({
    pathname: '/transactions',
    params: {
      categoryId: String(food),
      startDate: '2026-03-01',
      endDate: '2026-03-31',
      type: 'EXPENSE',
      reportSpending: '1',
    },
  });
});

test('the Trend cards say when usual needs more history', async () => {
  await addMarch();
  await renderScreen();

  expect(
    await screen.findByRole('button', {
      name: /^Pace, \$35\.00 so far, Needs 3 full months · 3 more/,
    }),
  ).toBeOnTheScreen();
  expect(screen.getByRole('button', { name: /^Movers, Not enough history/ })).toBeOnTheScreen();
});

test('without a Display Rate, the Net worth card shows the total of each Currency', async () => {
  await addMarch();
  await renderScreen();

  expect(
    await screen.findByRole('button', {
      name: 'Net worth, $85.00 · €7.00, One total for each Currency',
    }),
  ).toBeOnTheScreen();
  expect(screen.getAllByLabelText(/^Total at each month end in /)).toHaveLength(2);
});

test('with history, the cards compare with usual, the rows get markers, and a card opens its page', async () => {
  const user = userEvent.setup();
  // Groceries of $10.00 on the 2nd of November to February, and $25.00 this month.
  await addExpenses(cash, 1000, { categoryId: groceries }, localNoon(2025, 11, 2), ...usualMonths);
  await addExpenses(cash, 2500, { categoryId: groceries }, localNoon(2026, 3, 2));
  await renderScreen();

  const pace = await screen.findByRole('button', {
    name: /^Pace, \$15\.00 above usual, \$25\.00 by day 15/,
  });
  expect(
    screen.getByRole('button', { name: 'Movers, Food +$15.00, March so far' }),
  ).toBeOnTheScreen();
  expect(await screen.findByLabelText('above usual month')).toBeOnTheScreen();
  expect(screen.getByText('$15.00 above your usual month of $10.00')).toBeOnTheScreen();
  expect(
    screen.getByText(
      '▲ shows a Category that is already a fifth or more above its usual full month.',
    ),
  ).toBeOnTheScreen();

  await user.press(pace);
  expect(router.push).toHaveBeenLastCalledWith({
    pathname: '/reports/pace',
    params: { currency: 'USD' },
  });
});

test('an Expense that comes earlier than usual gets no marker', async () => {
  // Groceries of $25.00 usually come on the 20th. This month they came on the 2nd.
  await addExpenses(
    cash,
    2500,
    { categoryId: groceries },
    localNoon(2025, 12, 20),
    localNoon(2026, 1, 20),
    localNoon(2026, 2, 20),
    localNoon(2026, 3, 2),
  );
  await renderScreen();

  expect(
    await screen.findByRole('button', {
      name: 'Movers, No change against usual, March so far',
    }),
  ).toBeOnTheScreen();
  expect(screen.queryByLabelText('above usual month')).not.toBeOnTheScreen();
  expect(screen.queryByText(/above your usual month/)).not.toBeOnTheScreen();
});

test('the Movers card shows the 3 largest changes so far, up or down', async () => {
  const [health, travel, rent] = [
    await addCategory('Health', 'EXPENSE'),
    await addCategory('Travel', 'EXPENSE'),
    await addCategory('Rent', 'EXPENSE'),
  ];
  await addExpenses(cash, 1000, { categoryId: groceries }, localNoon(2025, 11, 2), ...usualMonths);
  await addExpenses(cash, 2500, { categoryId: groceries }, localNoon(2026, 3, 2));
  await addExpenses(cash, 10000, { categoryId: travel }, ...usualMonths);
  await addExpenses(cash, 5000, { categoryId: rent }, ...usualMonths);
  await addExpenses(cash, 13000, { categoryId: travel }, localNoon(2026, 3, 3));
  await addExpenses(cash, 2000, { categoryId: health }, localNoon(2026, 3, 4));
  await renderScreen();

  // Rent is not paid yet this month, so it has the most room left.
  expect(
    await screen.findByRole('button', {
      name: 'Movers, Rent −$50.00, Travel +$30.00 · Health +$20.00',
    }),
  ).toBeOnTheScreen();
});

test('a parent Category gets the marker of its total, not of its own Expenses', async () => {
  const user = userEvent.setup();
  // Food itself stays at $10.00 a month. Coffee, its child, goes from $0.00 to $10.00.
  await addExpenses(cash, 1000, { categoryId: food }, ...usualMonths, localNoon(2026, 3, 2));
  await addExpenses(cash, 1000, { categoryId: coffee }, localNoon(2026, 3, 3));
  await renderScreen();

  const foodRow = await screen.findByRole('button', { name: 'Food, $20.00' });
  await waitFor(() =>
    expect(within(foodRow).getByLabelText('above usual month')).toBeOnTheScreen(),
  );
  expect(within(foodRow).getByText('$10.00 above your usual month of $10.00')).toBeOnTheScreen();
  await user.press(foodRow);
  const ownRow = screen.getByRole('link', { name: 'Food, $10.00' });
  expect(within(ownRow).queryByLabelText('above usual month')).not.toBeOnTheScreen();
  const coffeeRow = screen.getByRole('link', { name: 'Coffee, $10.00' });
  expect(within(coffeeRow).getByLabelText('above usual month')).toBeOnTheScreen();
  expect(within(coffeeRow).getByText('Usually nothing in a month')).toBeOnTheScreen();
});

test('the Trends follow the selected Account', async () => {
  const user = userEvent.setup();
  await addMarch();
  const [wallet] = await addAccounts(liquid('Wallet'));
  await addExpense(wallet, 4000, localNoon(2026, 3, 5), { categoryId: groceries });
  await renderScreen();
  expect(await screen.findByRole('button', { name: /^Pace, \$75\.00 so far/ })).toBeOnTheScreen();

  await chooseAccount(user, 'Cash');
  expect(await screen.findByRole('button', { name: /^Balance, \$85\.00/ })).toBeOnTheScreen();
  expect(screen.getByRole('button', { name: /^Pace, \$35\.00 so far/ })).toBeOnTheScreen();
});

test('the Account picker leaves out archived Accounts', async () => {
  const user = userEvent.setup();
  await archiveAccount(bank);
  await renderScreen();
  await screen.findByLabelText('Income, $0.00');
  await user.press(screen.getByRole('button', { name: 'All accounts, choose account' }));
  expect(screen.getByRole('button', { name: 'Cash' })).toBeOnTheScreen();
  expect(screen.queryByRole('button', { name: 'Bank' })).not.toBeOnTheScreen();
});

test('a new Account keeps the old Trend cards dimmed until the new numbers arrive', async () => {
  const user = userEvent.setup();
  await addMarch();
  await renderScreen();
  await screen.findByRole('button', { name: /^Net worth, / });
  const spending = holdQueries(reportsReadTables.spending);
  await chooseAccount(user, 'Cash');
  await screen.findByRole('button', { name: 'Cash, choose account' });

  expect(screen.queryByLabelText('Loading Pace')).not.toBeOnTheScreen();
  expect(screen.queryByRole('button', { name: /^Net worth, / })).not.toBeOnTheScreen();
  expect(
    screen.getByRole('button', { name: /^Net worth, /, includeHiddenElements: true }),
  ).toBeOnTheScreen();
  await act(async () => spending.release());

  expect(await screen.findByRole('button', { name: /^Balance, / })).toBeOnTheScreen();
  expect(
    screen.queryByRole('button', { name: /^Net worth, /, includeHiddenElements: true }),
  ).not.toBeOnTheScreen();
});

test('a failed Trend card reads again for a new Account', async () => {
  const user = userEvent.setup();
  failQueries(offline, reportsReadTables.netWorth);
  await renderScreen();
  expect(await screen.findByText('Could not load Net worth.')).toBeOnTheScreen();

  await chooseAccount(user, 'Cash');
  expect(await screen.findByRole('button', { name: /^Balance, / })).toBeOnTheScreen();
  expect(screen.queryByText('Could not load Net worth.')).not.toBeOnTheScreen();
});

test('a failed report read shows an error, and Retry reads again', async () => {
  const user = userEvent.setup();
  await addMarch();
  const stop = failQueries(offline, reportsReadTables.spending);
  await renderScreen();

  expect(await screen.findByText('Could not load the report.')).toBeOnTheScreen();
  expect(screen.getByRole('button', { name: 'All accounts, choose account' })).toBeEnabled();
  // Pace and Movers read the same table, so they fail too. Their cards come after the report.
  expect(await screen.findByText('Could not load Movers.')).toBeOnTheScreen();
  expect(screen.getByText('Could not load Pace.')).toBeOnTheScreen();
  const [reportRetry] = screen.getAllByRole('button', { name: 'Retry' });
  stop();
  await user.press(reportRetry);

  expect(await screen.findByLabelText('Income, $120.00')).toBeOnTheScreen();
  expect(screen.queryByText('Could not load the report.')).not.toBeOnTheScreen();
});

test('when the first reads fail, the accounts error shows, and Retry reads again', async () => {
  const user = userEvent.setup();
  await addMarch();
  const read = holdQueries();
  await renderScreen();
  await act(async () => read.fail(offline));

  expect(await screen.findByText('Could not load accounts.')).toBeOnTheScreen();
  await user.press(screen.getByRole('button', { name: 'Retry' }));

  expect(await screen.findByLabelText('Income, $120.00')).toBeOnTheScreen();
  expect(screen.queryByText('Could not load accounts.')).not.toBeOnTheScreen();
});

test('a failed Trend read shows an error in its card only', async () => {
  const user = userEvent.setup();
  await addMarch();
  const stop = failQueries(offline, reportsReadTables.netWorth);
  await renderScreen();

  expect(await screen.findByText('Could not load Net worth.')).toBeOnTheScreen();
  expect(screen.getByLabelText('Income, $120.00')).toBeOnTheScreen();
  expect(await screen.findByRole('button', { name: /^Pace,/ })).toBeOnTheScreen();
  stop();
  await user.press(screen.getByRole('button', { name: 'Retry' }));
  expect(await screen.findByRole('button', { name: /^Net worth,/ })).toBeOnTheScreen();
});

test('a data change shows the new report', async () => {
  await addMarch();
  await renderScreen();
  await screen.findByLabelText('Income, $120.00');

  const refresh = holdQueries(reportsReadTables.spending);
  await act(() => addIncome(cash, 10000, localNoon(2026, 3, 14)));

  expect(screen.getByLabelText('Income, $120.00')).toBeOnTheScreen();
  expect(screen.queryByLabelText('Loading reports')).not.toBeOnTheScreen();
  await act(async () => refresh.release());

  expect(await screen.findByLabelText('Income, $220.00')).toBeOnTheScreen();
});

test('a failed refresh keeps the report and shows an alert with Retry', async () => {
  const user = userEvent.setup();
  await addMarch();
  await renderScreen();
  await screen.findByLabelText('Income, $120.00');

  const stop = failQueries(offline, reportsReadTables.spending);
  await act(() => addIncome(cash, 10000, localNoon(2026, 3, 14)));

  expect(await screen.findByText('Could not refresh the report.')).toBeOnTheScreen();
  expect(screen.getByLabelText('Income, $120.00')).toBeOnTheScreen();
  stop();
  await user.press(screen.getByRole('button', { name: 'Retry' }));

  expect(await screen.findByLabelText('Income, $220.00')).toBeOnTheScreen();
  expect(screen.queryByText('Could not refresh the report.')).not.toBeOnTheScreen();
});

test('a removed account in a refresh resets the scope to All accounts', async () => {
  const user = userEvent.setup();
  await addMarch();
  const [wallet] = await addAccounts(liquid('Wallet'));
  await renderScreen();
  await screen.findByLabelText('Income, $120.00');
  await chooseAccount(user, 'Wallet');
  expect(await screen.findByLabelText('Income, $0.00')).toBeOnTheScreen();

  await act(() => deleteAccount(wallet));

  expect(
    await screen.findByRole('button', { name: 'All accounts, choose account' }),
  ).toBeOnTheScreen();
  expect(await screen.findByLabelText('Income, $120.00')).toBeOnTheScreen();
});

describe('a change of range', () => {
  beforeEach(async () => {
    await addMarch();
    await addFebruary();
  });

  test('keeps the previous totals visible and muted until the new totals arrive', async () => {
    const user = userEvent.setup();
    await renderScreen();
    expect(await screen.findByLabelText('Income, $120.00')).toBeOnTheScreen();

    const read = holdQueries(reportsReadTables.spending);
    await user.press(screen.getByRole('button', { name: 'Previous range' }));
    await screen.findByRole('button', { name: 'Choose range, February 2026' });

    expect(screen.queryByLabelText('Loading reports')).not.toBeOnTheScreen();
    expect(screen.queryByLabelText('Income, $120.00')).not.toBeOnTheScreen();
    expect(
      screen.getByLabelText('Income, $120.00', { includeHiddenElements: true }),
    ).toBeOnTheScreen();
    await act(async () => read.release());

    expect(await screen.findByLabelText('Income, $220.00')).toBeOnTheScreen();
  });

  test('during the first report read and the Trend reads shows the totals of the new range', async () => {
    const user = userEvent.setup();
    const read = holdQueries(reportsReadTables.spending);
    await renderScreen();
    await screen.findByRole('button', { name: 'Choose range, March 2026' });

    await user.press(screen.getByRole('button', { name: 'Previous range' }));
    await screen.findByRole('button', { name: 'Choose range, February 2026' });
    await act(async () => read.release());

    expect(await screen.findByLabelText('Income, $220.00')).toBeOnTheScreen();
    expect(await screen.findByRole('button', { name: marchPace })).toBeOnTheScreen();
  });

  test('during a pending read shows only the totals of the new range', async () => {
    const user = userEvent.setup();
    await addIncome(cash, 33000, localNoon(2026, 1, 10));
    const view = await renderScreen();
    await screen.findByLabelText('Income, $120.00');

    const february = holdQueries(reportsReadTables.spending);
    await user.press(screen.getByRole('button', { name: 'Previous range' }));
    await screen.findByRole('button', { name: 'Choose range, February 2026' });
    const january = holdQueries(reportsReadTables.spending);
    await user.press(screen.getByRole('button', { name: 'Previous range' }));
    await screen.findByRole('button', { name: 'Choose range, January 2026' });
    await act(async () => january.release());
    expect(await screen.findByLabelText('Income, $330.00')).toBeOnTheScreen();

    await act(async () => february.release());
    await waitFor(() => expect(view.client.isFetching()).toBe(0));
    expect(screen.getByLabelText('Income, $330.00')).toBeOnTheScreen();
    expect(
      screen.queryByLabelText('Income, $220.00', { includeHiddenElements: true }),
    ).not.toBeOnTheScreen();
  });

  test('a return to a failed range reads again', async () => {
    const user = userEvent.setup();
    const stop = failQueries(offline, reportsReadTables.spending);
    await renderScreen();
    expect(await screen.findByText('Could not load the report.')).toBeOnTheScreen();
    stop();

    await user.press(screen.getByRole('button', { name: 'Previous range' }));
    expect(await screen.findByLabelText('Income, $220.00')).toBeOnTheScreen();

    await user.press(screen.getByRole('button', { name: 'Next range' }));
    expect(await screen.findByLabelText('Income, $120.00')).toBeOnTheScreen();
  });
});

test('the Trend label says that the range does not change the cards', async () => {
  await addMarch();
  await renderScreen();
  await screen.findByLabelText('Income, $120.00');
  expect(screen.getByText('The range does not change these.')).toBeOnTheScreen();
  expect(screen.getAllByRole('radio', { name: /^Show / })).toHaveLength(2);
});

test('unfocused Reports tab skips refetches on data change and refetches when focus returns', async () => {
  const user = userEvent.setup();
  await addMarch();
  mockFocused = true;
  function FocusHost() {
    const [, setTick] = useState(0);
    return (
      <QueryTimeContext value={now}>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel="Sync focus"
          onPress={() => setTick((n) => n + 1)}
        />
        <TabFocusProvider>
          <ReportsScreen />
        </TabFocusProvider>
      </QueryTimeContext>
    );
  }
  const view = await renderWithQueries(<FocusHost />);
  await screen.findByLabelText('Income, $120.00');
  await waitFor(() => expect(view.client.isFetching()).toBe(0));

  mockFocused = false;
  await user.press(screen.getByRole('button', { name: 'Sync focus' }));
  const refresh = holdQueriesAfterNextCommit();
  await act(async () => {
    await addIncome(cash, 5000, localNoon(2026, 3, 14));
  });
  expect(view.client.isFetching()).toBe(0);
  expect(screen.getByLabelText('Income, $120.00')).toBeOnTheScreen();
  await act(async () => refresh.release());

  mockFocused = true;
  await user.press(screen.getByRole('button', { name: 'Sync focus' }));
  expect(await screen.findByLabelText('Income, $170.00')).toBeOnTheScreen();
});

test('cold load starts report settings concurrently while accounts read is pending', async () => {
  const accountsHold = holdQueries({ table: 'accounts' });
  const view = await renderScreen();
  await waitFor(() =>
    expect(cachedReads(view.client, (key) => key.slice(0, 2).join('/'))).toContain(
      'reports/settings',
    ),
  );
  await act(async () => accountsHold.release());
  await screen.findByText('No reportable Expenses in this range.');
});
