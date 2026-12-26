import type { QueryKey } from '@tanstack/react-query';
import { act, screen, userEvent, waitFor, within } from '@testing-library/react-native';
import { router, useLocalSearchParams } from 'expo-router';
import { archiveAccount, deleteAccount, setFavoriteAccount } from '@/lib/accounts';
import {
  addAccounts,
  addCategory,
  addExpense,
  addExpenses,
  addIncome,
  liquid,
  replaceAccounts,
} from '@/test/app-data';
import { failQueries, holdQueries } from '@/test/expo-sqlite-stand-in';
import { freshDatabase } from '@/test/fresh-database';
import { epochDay } from '@/lib/database';
import { localNoon } from '@/test/days';
import { fetchingReads, renderWithQueries } from '@/test/render-with-queries';
import { reportsReadTables } from '@/test/reports-read-tables';
import { savePeriodSetting } from '../home/read-home.ts';
import { SummaryScreen } from './index';
import { reportSettings, saveFiscalStart } from './read-reports.ts';

jest.mock('expo-sqlite', () => jest.requireActual('@/test/expo-sqlite-stand-in'));
jest.mock('expo-router', () => ({
  Stack: {
    Screen: ({ options }: { options: { headerTitle?: () => React.ReactNode } }) =>
      options.headerTitle?.() ?? null,
  },
  router: { push: jest.fn() },
  useLocalSearchParams: jest.fn(() => ({})),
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
  jest.mocked(useLocalSearchParams).mockReset().mockReturnValue({});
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

/** The 2nd day of each month from December to February. */
const usualMonths = [localNoon(2025, 12, 2), localNoon(2026, 1, 2), localNoon(2026, 2, 2)];

const renderScreen = () => renderWithQueries(<SummaryScreen />);
/** The name of a Reports read, such as `range` in `['reports', 'range', ...]`. */
const readName = ([, name]: QueryKey) => name;
/** The accessibility labels of the rows that match `name`, in their order on the screen. */
const rowLabels = (name: RegExp) =>
  screen.getAllByLabelText(name).map((row) => row.props.accessibilityLabel as string);

async function chooseAccount(user: ReturnType<typeof userEvent.setup>, name: string) {
  await user.press(screen.getByRole('button', { name: 'All accounts, choose account' }));
  await user.press(screen.getByRole('button', { name }));
}

test.each([
  ['spending', 'spending', ['entries', 'range', 'savings', 'trend']],
  ['Expenses with Tags', 'entries', ['entries']],
  ['Savings rate', 'savings', ['savings']],
] as const)(
  'of the reads on the page, only the %s reads use their table',
  async (_, read, names) => {
    await addMarch();
    const view = await renderScreen();
    await screen.findByLabelText('Income, $120.00');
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

test('the page opens on the month from the overview', async () => {
  await addMarch();
  await addFebruary();
  jest
    .mocked(useLocalSearchParams)
    .mockReturnValue({ start: String(epochDay(localNoon(2026, 2, 1))) });
  await renderScreen();

  expect(
    await screen.findByRole('button', { name: 'Choose range, February 2026' }),
  ).toBeOnTheScreen();
  expect(await screen.findByLabelText('Income, $220.00')).toBeOnTheScreen();
});

test('a month after this month opens this month', async () => {
  await addMarch();
  jest
    .mocked(useLocalSearchParams)
    .mockReturnValue({ start: String(epochDay(localNoon(2026, 4, 1))) });
  await renderScreen();

  expect(await screen.findByRole('button', { name: 'Choose range, March 2026' })).toBeOnTheScreen();
  expect(await screen.findByLabelText('Income, $120.00')).toBeOnTheScreen();
});

test('with months that start on day 25, the page opens on the month that has the start day', async () => {
  await savePeriodSetting({ range: 'month', monthStart: 25 });
  jest
    .mocked(useLocalSearchParams)
    .mockReturnValue({ start: String(epochDay(localNoon(2026, 1, 25))) });
  await renderScreen();

  expect(
    await screen.findByRole('button', { name: 'Choose range, 25 Jan – 24 Feb 2026' }),
  ).toBeOnTheScreen();
});

test('a start that is not a day opens this month', async () => {
  await addMarch();
  jest.mocked(useLocalSearchParams).mockReturnValue({ start: 'abc' });
  await renderScreen();

  expect(await screen.findByRole('button', { name: 'Choose range, March 2026' })).toBeOnTheScreen();
  expect(await screen.findByLabelText('Income, $120.00')).toBeOnTheScreen();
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

test('a failed save of the fiscal start puts back the saved month', async () => {
  const user = userEvent.setup();
  await addMarch();
  await renderScreen();
  await screen.findByLabelText('Income, $120.00');
  await user.press(screen.getByRole('button', { name: 'Choose range, March 2026' }));

  const save = holdQueries({ table: 'app_settings' });
  const stop = failQueries(offline, { table: 'app_settings', writes: true });
  await user.press(screen.getByRole('button', { name: 'Earlier month' }));
  expect(screen.getByText('June')).toBeOnTheScreen();
  expect(screen.getByRole('button', { name: 'Earlier month' })).toBeDisabled();
  expect(screen.getByRole('button', { name: 'Later month' })).toBeDisabled();
  await act(async () => save.release());

  expect(await screen.findByText('July')).toBeOnTheScreen();
  expect(screen.getByRole('button', { name: 'Earlier month' })).toBeEnabled();
  expect(screen.getByRole('button', { name: 'Later month' })).toBeEnabled();
  stop();
  expect((await reportSettings()).fiscalStart).toBe(6);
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

test('with history, the rows that are above usual get markers', async () => {
  // Groceries of $10.00 on the 2nd of November to February, and $25.00 this month.
  await addExpenses(cash, 1000, { categoryId: groceries }, localNoon(2025, 11, 2), ...usualMonths);
  await addExpenses(cash, 2500, { categoryId: groceries }, localNoon(2026, 3, 2));
  await renderScreen();

  expect(await screen.findByLabelText('above usual month')).toBeOnTheScreen();
  expect(screen.getByText('$15.00 above your usual month of $10.00')).toBeOnTheScreen();
  expect(
    screen.getByText(
      '▲ shows a Category that is already a fifth or more above its usual full month.',
    ),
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

test('the Account picker leaves out archived Accounts', async () => {
  const user = userEvent.setup();
  await archiveAccount(bank);
  await renderScreen();
  await screen.findByLabelText('Income, $0.00');
  await user.press(screen.getByRole('button', { name: 'All accounts, choose account' }));
  expect(screen.getByRole('button', { name: 'Cash' })).toBeOnTheScreen();
  expect(screen.queryByRole('button', { name: 'Bank' })).not.toBeOnTheScreen();
});

test.each([
  ['Expenses with Tags', reportsReadTables.entries],
  ['Savings rate', reportsReadTables.savings],
])('a failed first read of the %s shows an error, and Retry reads again', async (_, table) => {
  const user = userEvent.setup();
  await addMarch();
  const stop = failQueries(offline, table);
  await renderScreen();

  expect(await screen.findByText('Could not load the report.')).toBeOnTheScreen();
  stop();
  await user.press(screen.getByRole('button', { name: 'Retry' }));

  expect(await screen.findByLabelText('Income, $120.00')).toBeOnTheScreen();
  expect(
    screen.getByLabelText(
      'Savings rate by month: October no Income, November no Income, December no Income, ' +
        'January no Income, February no Income, March 71%',
    ),
  ).toBeOnTheScreen();
});

test('a failed report read shows an error, and Retry reads again', async () => {
  const user = userEvent.setup();
  await addMarch();
  const stop = failQueries(offline, reportsReadTables.spending);
  await renderScreen();

  expect(await screen.findByText('Could not load the report.')).toBeOnTheScreen();
  expect(screen.getByRole('button', { name: 'All accounts, choose account' })).toBeEnabled();
  stop();
  await user.press(screen.getByRole('button', { name: 'Retry' }));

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

  test('during the first report read shows the totals of the new range', async () => {
    const user = userEvent.setup();
    const read = holdQueries(reportsReadTables.spending);
    await renderScreen();
    await screen.findByRole('button', { name: 'Choose range, March 2026' });

    await user.press(screen.getByRole('button', { name: 'Previous range' }));
    await screen.findByRole('button', { name: 'Choose range, February 2026' });
    await act(async () => read.release());

    expect(await screen.findByLabelText('Income, $220.00')).toBeOnTheScreen();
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

describe('Savings rate', () => {
  test('shows the part of Income that was kept, with bars for the last 6 months', async () => {
    await addMarch();
    await addFebruary();
    await addExpense(cash, 11000, localNoon(2026, 1, 5));
    await addIncome(cash, 10000, localNoon(2026, 1, 6));
    await renderScreen();

    // March: $120.00 in and $35.00 out. January: $100.00 in and $110.00 out.
    expect(await screen.findByLabelText('Savings rate, 71%')).toBeOnTheScreen();
    expect(
      screen.getByLabelText(
        'Savings rate by month: October no Income, November no Income, December no Income, ' +
          'January −10%, February 100%, March 71%',
      ),
    ).toBeOnTheScreen();
  });

  test('says No Income when the range has no Income', async () => {
    await addExpense(cash, 500, localNoon(2026, 3, 2));
    await renderScreen();

    expect(await screen.findByLabelText('Savings rate, No Income')).toBeOnTheScreen();
    expect(screen.queryByLabelText(/^Savings rate by month/)).not.toBeOnTheScreen();
  });

  test('rounds to the nearest whole percent', async () => {
    await addIncome(cash, 10000, localNoon(2026, 3, 1));
    await addExpense(cash, 2980, localNoon(2026, 3, 2));
    await renderScreen();

    // $70.20 of $100.00 was kept.
    expect(await screen.findByLabelText('Savings rate, 70%')).toBeOnTheScreen();
  });

  test('the bars of a past month end with that month', async () => {
    await addFebruary();
    jest
      .mocked(useLocalSearchParams)
      .mockReturnValue({ start: String(epochDay(localNoon(2026, 2, 1))) });
    await renderScreen();

    expect(
      await screen.findByLabelText(
        'Savings rate by month: September no Income, October no Income, November no Income, ' +
          'December no Income, January no Income, February 100%',
      ),
    ).toBeOnTheScreen();
  });

  test('the bars follow the Currency switch', async () => {
    const user = userEvent.setup();
    await addMarch();
    await renderScreen();
    await screen.findByLabelText('Savings rate, 71%');

    await user.press(screen.getByRole('radio', { name: 'Show EUR' }));

    // March in EUR: €9.00 in and €2.00 out.
    expect(
      await screen.findByLabelText(
        'Savings rate by month: October no Income, November no Income, December no Income, ' +
          'January no Income, February no Income, March 78%',
      ),
    ).toBeOnTheScreen();
  });

  test('the bars move with the range', async () => {
    const user = userEvent.setup();
    await addMarch();
    await addFebruary();
    await renderScreen();
    await screen.findByLabelText(/^Savings rate by month: .*March 71%$/);

    await user.press(screen.getByRole('button', { name: 'Previous range' }));

    expect(
      await screen.findByLabelText(
        'Savings rate by month: September no Income, October no Income, November no Income, ' +
          'December no Income, January no Income, February 100%',
      ),
    ).toBeOnTheScreen();
  });

  test('a failed refresh of the bars shows an alert, and Retry reads them again', async () => {
    const user = userEvent.setup();
    await addMarch();
    await addFebruary();
    await renderScreen();
    const before = /^Savings rate by month: .*January no Income, February 100%, March 71%$/;
    await screen.findByLabelText(before);

    const stop = failQueries(offline, reportsReadTables.savings);
    await act(() => addExpense(cash, 11000, localNoon(2026, 2, 12)));

    expect(await screen.findByText('Could not refresh the report.')).toBeOnTheScreen();
    expect(screen.getByLabelText(before)).toBeOnTheScreen();
    stop();
    await user.press(screen.getByRole('button', { name: 'Retry' }));

    expect(
      await screen.findByLabelText(/^Savings rate by month: .*February 50%, March 71%$/),
    ).toBeOnTheScreen();
    expect(screen.queryByText('Could not refresh the report.')).not.toBeOnTheScreen();
  });

  test('is negative when spending is more than Income', async () => {
    await addIncome(cash, 2000, localNoon(2026, 3, 1));
    await addExpense(cash, 3000, localNoon(2026, 3, 2));
    await renderScreen();

    expect(await screen.findByLabelText('Savings rate, −50%')).toBeOnTheScreen();
  });

  test('a range that is not one month has no bars', async () => {
    const user = userEvent.setup();
    await addMarch();
    await addIncome(cash, 3000, localNoon(2026, 1, 6));
    await renderScreen();
    await screen.findByLabelText('Savings rate, 71%');

    await user.press(screen.getByRole('button', { name: 'Choose range, March 2026' }));
    await user.press(screen.getByRole('button', { name: 'This fiscal year' }));

    expect(
      await screen.findByRole('button', { name: 'Choose range, FY 2025–26' }),
    ).toBeOnTheScreen();
    // The fiscal year: $150.00 in and $35.00 out.
    expect(await screen.findByLabelText('Savings rate, 77%')).toBeOnTheScreen();
    expect(screen.queryByLabelText(/^Savings rate by month/)).not.toBeOnTheScreen();
  });

  test('with months that start on day 25, each bar is one of those months', async () => {
    await savePeriodSetting({ range: 'month', monthStart: 25 });
    await addIncome(cash, 10000, localNoon(2026, 2, 10));
    await addIncome(cash, 10000, localNoon(2026, 2, 26));
    await addExpense(cash, 5000, localNoon(2026, 3, 1));
    await renderScreen();

    expect(await screen.findByLabelText('Savings rate, 50%')).toBeOnTheScreen();
    expect(
      screen.getByLabelText(
        'Savings rate by month: 25 Sep – 24 Oct no Income, 25 Oct – 24 Nov no Income, ' +
          '25 Nov – 24 Dec no Income, 25 Dec – 24 Jan no Income, 25 Jan – 24 Feb 100%, ' +
          '25 Feb – 24 Mar 50%',
      ),
    ).toBeOnTheScreen();
  });

  test('one Account shows the bars and the Tags of that Account only', async () => {
    const user = userEvent.setup();
    await addMarch();
    await addFebruary();
    const [wallet] = await addAccounts(liquid('Wallet'));
    await addExpense(wallet, 11000, localNoon(2026, 2, 12));
    await addExpense(wallet, 500, localNoon(2026, 3, 5), { tags: 'trip' });
    await renderScreen();

    // All USD Accounts: February $220.00 in and $110.00 out, March $120.00 in and $40.00 out.
    const noIncome = 'October no Income, November no Income, December no Income, January no Income';
    expect(
      await screen.findByLabelText(`Savings rate by month: ${noIncome}, February 50%, March 67%`),
    ).toBeOnTheScreen();
    await chooseAccount(user, 'Cash');

    expect(
      await screen.findByLabelText(`Savings rate by month: ${noIncome}, February 100%, March 71%`),
    ).toBeOnTheScreen();
    await user.press(screen.getByRole('radio', { name: 'Split by Tag' }));
    expect(rowLabels(/^(trip|No tag),/)).toEqual(['No tag, $35.00']);
  });
});

describe('the Category, Tag and Size switch', () => {
  test('Tag shows spending for each Tag, and an Expense with two Tags counts in each', async () => {
    const user = userEvent.setup();
    await addExpense(cash, 2500, localNoon(2026, 3, 2), { categoryId: groceries, tags: 'trip' });
    await addExpense(cash, 1000, localNoon(2026, 3, 3), {
      categoryId: coffee,
      tags: 'trip, office',
    });
    await addExpense(cash, 500, localNoon(2026, 3, 4), { categoryId: books });
    await addExpense(bank, 700, localNoon(2026, 3, 4), { categoryId: books, tags: 'euro' });
    await renderScreen();
    await screen.findByLabelText('Expense, $40.00');
    expect(screen.getByRole('radio', { name: 'Split by Category' })).toBeChecked();

    await user.press(screen.getByRole('radio', { name: 'Split by Tag' }));

    expect(screen.getByText('An Expense with two Tags counts in each.')).toBeOnTheScreen();
    const rows = screen.getAllByLabelText(/^(trip|office|No tag|euro),/);
    expect(rows.map((row) => row.props.accessibilityLabel)).toEqual([
      'trip, $35.00, Food',
      'office, $10.00, Food',
      'No tag, $5.00',
    ]);
    expect(screen.queryByRole('link', { name: /^Books/ })).not.toBeOnTheScreen();

    await user.press(screen.getByRole('radio', { name: 'Show EUR' }));
    expect(screen.queryByText('An Expense with two Tags counts in each.')).not.toBeOnTheScreen();
  });

  test('Tag hides the multi-tag note when the only multi-tag Expense is reimbursed in full', async () => {
    const user = userEvent.setup();
    const dinner = await addExpense(cash, 2500, localNoon(2026, 3, 2), {
      categoryId: groceries,
      tags: 'trip, office',
    });
    await addIncome(cash, 2500, localNoon(2026, 3, 5), {
      reimbursement: { expenseId: dinner, personId: null },
    });
    await renderScreen();
    await screen.findByLabelText('Expense, $0.00');

    await user.press(screen.getByRole('radio', { name: 'Split by Tag' }));

    expect(screen.getByText('No Expenses in this range.')).toBeOnTheScreen();
    expect(screen.queryByText('An Expense with two Tags counts in each.')).not.toBeOnTheScreen();
  });

  test('Tag shows the No tag row when no Expense has a Tag', async () => {
    const user = userEvent.setup();
    await addMarch();
    await renderScreen();
    await screen.findByLabelText('Expense, $35.00');

    await user.press(screen.getByRole('radio', { name: 'Split by Tag' }));

    expect(screen.queryByText('An Expense with two Tags counts in each.')).not.toBeOnTheScreen();
    expect(rowLabels(/^No tag,/)).toEqual(['No tag, $35.00']);
  });

  test('Tag and Size show the empty text when the range has no Expenses', async () => {
    const user = userEvent.setup();
    await addIncome(cash, 500, localNoon(2026, 3, 2));
    await renderScreen();
    await screen.findByLabelText('Income, $5.00');

    await user.press(screen.getByRole('radio', { name: 'Split by Tag' }));
    expect(screen.getByText('No Expenses in this range.')).toBeOnTheScreen();
    expect(screen.queryByText('An Expense with two Tags counts in each.')).not.toBeOnTheScreen();
    await user.press(screen.getByRole('radio', { name: 'Split by Size' }));
    expect(screen.getByText('No Expenses in this range.')).toBeOnTheScreen();
    expect(screen.queryByText('Small stuff')).not.toBeOnTheScreen();
  });

  test('a reimbursement lowers the Tag of its Expense, and a Tag that is paid back goes away', async () => {
    const user = userEvent.setup();
    const dinner = await addExpense(cash, 2500, localNoon(2026, 3, 2), {
      categoryId: groceries,
      tags: 'trip',
    });
    const latte = await addExpense(cash, 800, localNoon(2026, 3, 3), {
      categoryId: coffee,
      tags: 'gift',
    });
    await addIncome(cash, 1000, localNoon(2026, 3, 5), {
      reimbursement: { expenseId: dinner, personId: null },
    });
    await addIncome(cash, 800, localNoon(2026, 3, 6), {
      reimbursement: { expenseId: latte, personId: null },
    });
    await renderScreen();
    await screen.findByLabelText('Expense, $15.00');

    await user.press(screen.getByRole('radio', { name: 'Split by Tag' }));

    expect(screen.queryByText('An Expense with two Tags counts in each.')).not.toBeOnTheScreen();
    expect(rowLabels(/^(trip|gift|No tag),/)).toEqual(['trip, $15.00, Food']);
  });

  test('No tag goes last, even when it is the largest', async () => {
    const user = userEvent.setup();
    await addExpense(cash, 5000, localNoon(2026, 3, 2), { categoryId: books });
    await addExpense(cash, 1000, localNoon(2026, 3, 3), { categoryId: groceries, tags: 'trip' });
    await renderScreen();
    await screen.findByLabelText('Expense, $60.00');

    await user.press(screen.getByRole('radio', { name: 'Split by Tag' }));

    expect(rowLabels(/^(trip|No tag),/)).toEqual(['trip, $10.00, Food', 'No tag, $50.00']);
  });

  test('a Category that is paid back in full leaves the Categories of its Tag', async () => {
    const user = userEvent.setup();
    const novel = await addExpense(cash, 800, localNoon(2026, 3, 2), {
      categoryId: books,
      tags: 'trip',
    });
    await addExpense(cash, 500, localNoon(2026, 3, 3), { categoryId: groceries, tags: 'trip' });
    await addIncome(cash, 800, localNoon(2026, 3, 4), {
      reimbursement: { expenseId: novel, personId: null },
    });
    await renderScreen();
    await screen.findByLabelText('Expense, $5.00');

    await user.press(screen.getByRole('radio', { name: 'Split by Tag' }));

    expect(rowLabels(/^trip,/)).toEqual(['trip, $5.00, Food']);
  });

  test('a reimbursement of an Expense from an earlier range lowers its Tag below zero', async () => {
    const user = userEvent.setup();
    const taxi = await addExpense(cash, 3000, localNoon(2026, 2, 10), {
      categoryId: coffee,
      tags: 'trip',
    });
    await addIncome(cash, 3000, localNoon(2026, 3, 5), {
      reimbursement: { expenseId: taxi, personId: null },
    });
    await addExpense(cash, 500, localNoon(2026, 3, 6), { categoryId: books });
    await renderScreen();
    await screen.findByLabelText('Expense, −$25.00');

    await user.press(screen.getByRole('radio', { name: 'Split by Tag' }));

    expect(rowLabels(/^(trip|No tag),/)).toEqual(['trip, −$30.00', 'No tag, $5.00']);
  });

  test('Tag shows at most 3 top Categories, and Tags with the same amount go by name', async () => {
    const user = userEvent.setup();
    const travel = await addCategory('Travel', 'EXPENSE');
    const fun = await addCategory('Fun', 'EXPENSE');
    await addExpense(cash, 400, localNoon(2026, 3, 2), { categoryId: groceries, tags: 'trip' });
    await addExpense(cash, 300, localNoon(2026, 3, 2), { categoryId: travel, tags: 'trip' });
    await addExpense(cash, 300, localNoon(2026, 3, 2), { categoryId: books, tags: 'trip' });
    await addExpense(cash, 100, localNoon(2026, 3, 2), { categoryId: fun, tags: 'trip' });
    await addExpense(cash, 1100, localNoon(2026, 3, 3), { categoryId: coffee, tags: 'beta' });
    await renderScreen();
    await screen.findByLabelText('Expense, $22.00');

    await user.press(screen.getByRole('radio', { name: 'Split by Tag' }));

    expect(rowLabels(/^(trip|beta),/)).toEqual([
      'beta, $11.00, Food',
      'trip, $11.00, Food, Books, Travel',
    ]);
  });

  test('Size shows the 5 largest Expenses and the small Expenses by Category', async () => {
    const user = userEvent.setup();
    await addExpense(cash, 5000, localNoon(2026, 3, 4), {
      categoryId: books,
      note: 'Laptop repair',
    });
    await addExpense(cash, 3000, localNoon(2026, 3, 7), { categoryId: groceries });
    for (const amount of [2000, 1000, 800, 600])
      await addExpense(cash, amount, localNoon(2026, 3, 8), { categoryId: groceries });
    await addExpenses(
      cash,
      50,
      { categoryId: coffee },
      ...[9, 10, 11].map((day) => localNoon(2026, 3, day)),
    );
    await addExpense(cash, 30, localNoon(2026, 3, 12), { categoryId: books });
    await renderScreen();
    await screen.findByLabelText('Expense, $125.80');

    await user.press(screen.getByRole('radio', { name: 'Split by Size' }));

    // The 5 largest are $118.00 of $125.80.
    expect(screen.getByText('These 5 Expenses are 94% of spending ($118.00).')).toBeOnTheScreen();
    const tickets = screen.getAllByLabelText(/^Big ticket, /);
    expect(tickets.map((row) => row.props.accessibilityLabel)).toEqual([
      'Big ticket, Laptop repair, $50.00, Books · 4 Mar',
      'Big ticket, Groceries, $30.00, 7 Mar',
      'Big ticket, Groceries, $20.00, 8 Mar',
      'Big ticket, Groceries, $10.00, 8 Mar',
      'Big ticket, Groceries, $8.00, 8 Mar',
    ]);
    // The limit is 1% of spending, rounded down to $1.00.
    expect(screen.getByText('4 Expenses under $1.00 add up to $1.80.')).toBeOnTheScreen();
    const small = screen.getAllByLabelText(/^Small stuff, /);
    expect(small.map((row) => row.props.accessibilityLabel)).toEqual([
      'Small stuff, Coffee, $1.50, 3 Expenses',
      'Small stuff, Books, $0.30, 1 Expense',
    ]);
  });

  test('Size counts an Expense less its reimbursement, and leaves out other reimbursements', async () => {
    const user = userEvent.setup();
    const hotel = await addExpense(cash, 5000, localNoon(2026, 3, 2), {
      categoryId: books,
      note: 'Hotel',
    });
    await addExpense(cash, 2000, localNoon(2026, 3, 3), { categoryId: groceries });
    const taxi = await addExpense(cash, 3000, localNoon(2026, 2, 10), { categoryId: coffee });
    await addIncome(cash, 4500, localNoon(2026, 3, 4), {
      reimbursement: { expenseId: hotel, personId: null },
    });
    await addIncome(cash, 3000, localNoon(2026, 3, 5), {
      reimbursement: { expenseId: taxi, personId: null },
    });
    await renderScreen();
    await screen.findByLabelText('Income, $0.00');

    await user.press(screen.getByRole('radio', { name: 'Split by Size' }));

    expect(screen.getByText('These 2 Expenses are 100% of spending ($25.00).')).toBeOnTheScreen();
    expect(rowLabels(/^Big ticket, /)).toEqual([
      'Big ticket, Groceries, $20.00, 3 Mar',
      'Big ticket, Hotel, $5.00, Books · 2 Mar',
    ]);
    // 1% of $25.00 rounds down to $0.20.
    expect(screen.getByText('No Expenses under $0.20.')).toBeOnTheScreen();
  });

  test('Size leaves out an Expense that is paid back in full, and nets two reimbursements', async () => {
    const user = userEvent.setup();
    const hotel = await addExpense(cash, 5000, localNoon(2026, 3, 2), {
      categoryId: books,
      note: 'Hotel',
    });
    const shop = await addExpense(cash, 4000, localNoon(2026, 3, 3), { categoryId: groceries });
    await addExpense(cash, 1000, localNoon(2026, 3, 4), { categoryId: coffee });
    for (const [expenseId, amount] of [
      [hotel, 5000],
      [shop, 1000],
      [shop, 500],
    ])
      await addIncome(cash, amount, localNoon(2026, 3, 5), {
        reimbursement: { expenseId, personId: null },
      });
    await renderScreen();
    await screen.findByLabelText('Expense, $35.00');

    await user.press(screen.getByRole('radio', { name: 'Split by Size' }));

    expect(screen.getByText('These 2 Expenses are 100% of spending ($35.00).')).toBeOnTheScreen();
    expect(rowLabels(/^Big ticket, /)).toEqual([
      'Big ticket, Groceries, $25.00, 3 Mar',
      'Big ticket, Coffee, $10.00, 4 Mar',
    ]);
  });

  test('Size counts only the Expenses in the chosen Currency', async () => {
    const user = userEvent.setup();
    await addExpense(bank, 50000, localNoon(2026, 3, 2), { categoryId: books });
    await addExpense(cash, 5000, localNoon(2026, 3, 3), { categoryId: groceries });
    await addExpense(cash, 2000, localNoon(2026, 3, 4), { categoryId: coffee });
    await renderScreen();
    await screen.findByLabelText('Expense, $70.00');

    await user.press(screen.getByRole('radio', { name: 'Split by Size' }));

    expect(screen.getByText('These 2 Expenses are 100% of spending ($70.00).')).toBeOnTheScreen();
    expect(rowLabels(/^Big ticket, /)).toEqual([
      'Big ticket, Groceries, $50.00, 3 Mar',
      'Big ticket, Coffee, $20.00, 4 Mar',
    ]);
    // 1% of $70.00 rounds down to $0.50.
    expect(screen.getByText('No Expenses under $0.50.')).toBeOnTheScreen();
  });

  test('the share of Big tickets rounds to the nearest whole percent', async () => {
    const user = userEvent.setup();
    for (let day = 2; day <= 6; day++) await addExpense(cash, 1000, localNoon(2026, 3, day));
    for (let day = 7; day <= 9; day++) await addExpense(cash, 710, localNoon(2026, 3, day));
    await renderScreen();
    await screen.findByLabelText('Expense, $71.30');

    await user.press(screen.getByRole('radio', { name: 'Split by Size' }));

    // $50.00 of $71.30 is 70.1%.
    expect(screen.getByText('These 5 Expenses are 70% of spending ($50.00).')).toBeOnTheScreen();
  });

  test('Big tickets of the same amount go by day, then by the order they were added', async () => {
    const user = userEvent.setup();
    await addExpense(cash, 1000, localNoon(2026, 3, 8), { note: 'C' });
    await addExpense(cash, 1000, localNoon(2026, 3, 6), { note: 'A' });
    await addExpense(cash, 1000, localNoon(2026, 3, 6), { note: 'B' });
    await renderScreen();
    await screen.findByLabelText('Expense, $30.00');

    await user.press(screen.getByRole('radio', { name: 'Split by Size' }));

    expect(rowLabels(/^Big ticket, /)).toEqual([
      'Big ticket, A, $10.00, Uncategorized · 6 Mar',
      'Big ticket, B, $10.00, Uncategorized · 6 Mar',
      'Big ticket, C, $10.00, Uncategorized · 8 Mar',
    ]);
  });

  test('Size with one Expense', async () => {
    const user = userEvent.setup();
    await addExpense(cash, 10000, localNoon(2026, 3, 4), { categoryId: books });
    await renderScreen();
    await screen.findByLabelText('Expense, $100.00');

    await user.press(screen.getByRole('radio', { name: 'Split by Size' }));

    expect(screen.getByText('This Expense is 100% of spending ($100.00).')).toBeOnTheScreen();
    expect(screen.getByText('No Expenses under $1.00.')).toBeOnTheScreen();
  });

  test.each([
    [
      '$2.00, and an Expense at the limit is not small',
      [24600, 200, 199],
      '1 Expense under $2.00 adds up to $1.99.',
    ],
    ['$5.00', [60000, 400], '1 Expense under $5.00 adds up to $4.00.'],
  ])('Size rounds the small limit down to %s', async (_, amounts, note) => {
    const user = userEvent.setup();
    for (const amount of amounts) await addExpense(cash, amount, localNoon(2026, 3, 4));
    await renderScreen();
    await screen.findByLabelText(/^Expense, /);

    await user.press(screen.getByRole('radio', { name: 'Split by Size' }));

    expect(screen.getByText(note)).toBeOnTheScreen();
  });

  test('Size has no Small stuff when 1% of spending is less than one cent', async () => {
    const user = userEvent.setup();
    await addExpense(cash, 50, localNoon(2026, 3, 4));
    await renderScreen();
    await screen.findByLabelText('Expense, $0.50');

    await user.press(screen.getByRole('radio', { name: 'Split by Size' }));

    expect(screen.getByText('This Expense is 100% of spending ($0.50).')).toBeOnTheScreen();
    expect(screen.queryByText('Small stuff')).not.toBeOnTheScreen();
  });

  test.each([
    [
      4,
      [
        'Small stuff, Groceries, $5.00, 1 Expense',
        'Small stuff, Coffee, $4.00, 1 Expense',
        'Small stuff, Books, $3.00, 1 Expense',
        'Small stuff, Travel, $2.00, 1 Expense',
      ],
    ],
    [
      5,
      [
        'Small stuff, Groceries, $5.00, 1 Expense',
        'Small stuff, Coffee, $4.00, 1 Expense',
        'Small stuff, Books, $3.00, 1 Expense',
        'Small stuff, Other, $3.00, 2 Expenses',
      ],
    ],
  ])('Small stuff with %i Categories', async (count, labels) => {
    const user = userEvent.setup();
    const travel = await addCategory('Travel', 'EXPENSE');
    const fun = await addCategory('Fun', 'EXPENSE');
    // $1,000.00 with no Category makes the limit $10.00.
    await addExpense(cash, 100000, localNoon(2026, 3, 2));
    const small = [groceries, coffee, books, travel, fun].slice(0, count);
    for (const [index, categoryId] of small.entries())
      await addExpense(cash, 500 - index * 100, localNoon(2026, 3, 3), { categoryId });
    await renderScreen();
    await screen.findByLabelText(/^Expense, /);

    await user.press(screen.getByRole('radio', { name: 'Split by Size' }));

    expect(rowLabels(/^Small stuff, /)).toEqual(labels);
  });

  test('a failed refresh of the Expenses shows an alert, and Retry reads them again', async () => {
    const user = userEvent.setup();
    await addMarch();
    await renderScreen();
    await screen.findByLabelText('Expense, $35.00');
    await user.press(screen.getByRole('radio', { name: 'Split by Tag' }));

    const stop = failQueries(offline, reportsReadTables.entries);
    await act(() => addExpense(cash, 700, localNoon(2026, 3, 14), { tags: 'gift' }));

    expect(await screen.findByText('Could not refresh the report.')).toBeOnTheScreen();
    expect(screen.getByLabelText('Expense, $42.00')).toBeOnTheScreen();
    expect(rowLabels(/^(gift|No tag),/)).toEqual(['No tag, $35.00']);
    stop();
    await user.press(screen.getByRole('button', { name: 'Retry' }));

    expect(await screen.findByLabelText('gift, $7.00, Uncategorized')).toBeOnTheScreen();
    expect(screen.queryByText('Could not refresh the report.')).not.toBeOnTheScreen();
  });

  test('Size uses the singular for one small Expense', async () => {
    const user = userEvent.setup();
    await addExpense(cash, 10000, localNoon(2026, 3, 4), { categoryId: books });
    await addExpense(cash, 50, localNoon(2026, 3, 5), { categoryId: coffee });
    await renderScreen();
    await screen.findByLabelText('Expense, $100.50');

    await user.press(screen.getByRole('radio', { name: 'Split by Size' }));

    expect(screen.getByText('These 2 Expenses are 100% of spending ($100.50).')).toBeOnTheScreen();
    expect(screen.getByText('1 Expense under $1.00 adds up to $0.50.')).toBeOnTheScreen();
  });

  test('the choice stays when the range changes', async () => {
    const user = userEvent.setup();
    await addMarch();
    await addExpense(cash, 900, localNoon(2026, 2, 3), { categoryId: books, tags: 'gift' });
    await renderScreen();
    await screen.findByLabelText('Expense, $35.00');
    await user.press(screen.getByRole('radio', { name: 'Split by Tag' }));

    await user.press(screen.getByRole('button', { name: 'Previous range' }));

    expect(await screen.findByLabelText('gift, $9.00, Books')).toBeOnTheScreen();
    expect(screen.getByRole('radio', { name: 'Split by Tag' })).toBeChecked();
  });
});
