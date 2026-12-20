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
import { renderWithQueries } from '@/test/render-with-queries';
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

async function chooseAccount(user: ReturnType<typeof userEvent.setup>, name: string) {
  await user.press(screen.getByRole('button', { name: 'All accounts, choose account' }));
  await user.press(screen.getByRole('button', { name }));
}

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
  const view = await renderScreen();

  expect(await screen.findByRole('button', { name: 'Food, $25.00' })).toBeOnTheScreen();
  await waitFor(() => expect(view.client.isFetching()).toBe(0));
  expect(screen.queryByLabelText('above usual month')).not.toBeOnTheScreen();
  expect(screen.queryByText(/above your usual month/)).not.toBeOnTheScreen();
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
