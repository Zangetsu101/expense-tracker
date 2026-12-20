import { act, screen, userEvent, within } from '@testing-library/react-native';
import { router } from 'expo-router';
import { setFavoriteAccount } from '@/lib/accounts';
import { epochDay } from '@/lib/database';
import {
  addAccounts,
  addCategory,
  addExpense,
  addExpenses,
  creditCard,
  liquid,
  replaceAccounts,
} from '@/test/app-data';
import { localNoon } from '@/test/days';
import { failQueries } from '@/test/expo-sqlite-stand-in';
import { freshDatabase } from '@/test/fresh-database';
import { renderWithQueries } from '@/test/render-with-queries';
import { reportsReadTables } from '@/test/reports-read-tables';
import { savePeriodSetting } from '../home/read-home.ts';
import { MoversScreen } from './index';

jest.mock('expo-sqlite', () => jest.requireActual('@/test/expo-sqlite-stand-in'));
const mockParams: Record<string, string | undefined> = {};
jest.mock('expo-router', () => ({
  Stack: {
    Screen: ({ options }: { options: { headerTitle?: () => React.ReactNode } }) =>
      options.headerTitle?.() ?? null,
  },
  router: { push: jest.fn() },
  useLocalSearchParams: () => mockParams,
}));

/** Sunday 15 March 2026. */
const now = localNoon(2026, 3, 15);
const offline = new Error('Database unavailable');

let cash: number;
let card: number;
let food: number;
let groceries: number;
let coffee: number;

/**
 * Cash in USD (the favorite) opens with $10.00. Card is a Credit Card that Cash pays. Food has
 * the children Groceries and Coffee.
 */
beforeEach(async () => {
  jest.useFakeTimers({ now });
  await freshDatabase();
  [cash] = await replaceAccounts(liquid('Cash', '10'));
  [card] = await addAccounts(creditCard('Card', cash));
  await setFavoriteAccount(cash);
  food = await addCategory('Food', 'EXPENSE');
  groceries = await addCategory('Groceries', 'EXPENSE', { parentId: food });
  coffee = await addCategory('Coffee', 'EXPENSE', { parentId: food });
  for (const key of Object.keys(mockParams)) delete mockParams[key];
  mockParams.currency = 'USD';
  jest.mocked(router.push).mockReset();
});
afterEach(() => jest.useRealTimers());

/** $10.00 of Groceries and $2.00 of Coffee on the 2nd of each month. */
async function spendUsual(months: [number, number][]) {
  const days = months.map(([year, month]) => localNoon(year, month, 2));
  await addExpenses(cash, 1000, { categoryId: groceries }, ...days);
  await addExpenses(cash, 200, { categoryId: coffee }, ...days);
}

/** Usual spending from October to January, more in February, and a large Expense this month. */
async function addMoverHistory({ march = 9000 } = {}) {
  await spendUsual([
    [2025, 10],
    [2025, 11],
    [2025, 12],
    [2026, 1],
  ]);
  await addExpenses(cash, 2500, { categoryId: groceries }, localNoon(2026, 2, 2));
  await addExpenses(cash, 100, { categoryId: coffee }, localNoon(2026, 2, 3));
  await addExpenses(cash, march, { categoryId: groceries }, localNoon(2026, 3, 2));
}

const renderMovers = () => renderWithQueries(<MoversScreen />);
const month = (name: string) => screen.findByRole('header', { name: new RegExp(`^${name},`) });

test('Movers opens on the month so far, with a meter for each Category against its usual full month', async () => {
  const user = userEvent.setup();
  const gifts = await addCategory('Gifts', 'EXPENSE');
  await addMoverHistory();
  await addExpenses(cash, 500, { categoryId: gifts }, localNoon(2026, 3, 3));
  await renderMovers();

  expect(await month('March 2026')).toBeOnTheScreen();
  expect(screen.queryByRole('radio')).not.toBeOnTheScreen();
  expect(await screen.findByText('Spent so far, against your usual full month')).toBeOnTheScreen();
  expect(screen.getByText('All accounts · USD · March 2026 so far')).toBeOnTheScreen();
  expect(screen.getByText('$95.00 of $12.00')).toBeOnTheScreen();
  expect(screen.getByText('Day 15 of 31 · $83.00 above your usual month')).toBeOnTheScreen();
  // Food is above usual by more, so it comes before Gifts.
  const rows = screen.getAllByRole(/^(button|link)$/, { name: /^(Food|Gifts), / });
  expect(rows).toHaveLength(2);
  expect(rows[0]).toHaveAccessibleName('Food, $90.00');
  expect(rows[1]).toHaveAccessibleName('Gifts, $5.00');
  expect(screen.getAllByLabelText('above usual month')).toHaveLength(2);
  expect(screen.getByText('750% of usual month $12.00 · $78.00 above')).toBeOnTheScreen();
  expect(screen.getByText('Usually nothing in a month')).toBeOnTheScreen();

  await user.press(screen.getByRole('button', { name: 'Food, $90.00' }));
  expect(screen.getByText('0% of usual month $2.00 · $2.00 left')).toBeOnTheScreen();
  await user.press(screen.getByRole('link', { name: 'Groceries, $90.00' }));
  expect(router.push).toHaveBeenLastCalledWith({
    pathname: '/transactions',
    params: {
      categoryId: String(groceries),
      startDate: '2026-03-01',
      endDate: '2026-03-31',
      type: 'EXPENSE',
      reportSpending: '1',
    },
  });
});

test('Movers so far puts the rows above usual first, then the others by the amount spent', async () => {
  const user = userEvent.setup();
  const snacks = await addCategory('Snacks', 'EXPENSE', { parentId: food });
  const transport = await addCategory('Transport', 'EXPENSE');
  const gifts = await addCategory('Gifts', 'EXPENSE');
  const usual: [number, number][] = [
    [2025, 10],
    [2025, 11],
    [2025, 12],
    [2026, 1],
    [2026, 2],
  ];
  await spendUsual(usual);
  const usualDays = usual.map(([year, month]) => localNoon(year, month, 2));
  await addExpenses(cash, 1000, { categoryId: snacks }, ...usualDays);
  await addExpenses(cash, 5000, { categoryId: transport }, ...usualDays);
  await addExpenses(cash, 3000, { categoryId: groceries }, localNoon(2026, 3, 2));
  await addExpenses(cash, 600, { categoryId: snacks }, localNoon(2026, 3, 2));
  await addExpenses(cash, 5800, { categoryId: transport }, localNoon(2026, 3, 2));
  await addExpenses(cash, 500, { categoryId: gifts }, localNoon(2026, 3, 3));
  await renderMovers();

  // Transport is $8.00 above usual, but less than a fifth. It comes after Gifts.
  await screen.findByText('Spent so far, against your usual full month');
  const parents = screen.getAllByRole(/^(button|link)$/, { name: /^(Food|Gifts|Transport), / });
  expect(parents.map((row) => row.props.accessibilityLabel)).toEqual([
    'Food, $36.00',
    'Gifts, $5.00',
    'Transport, $58.00',
  ]);
  // Above usual, but by less than a fifth: no amount above and no marker.
  expect(screen.getByText('116% of usual month $50.00')).toBeOnTheScreen();
  expect(screen.getAllByLabelText('above usual month')).toHaveLength(2);
  await user.press(screen.getByRole('button', { name: 'Food, $36.00' }));
  const children = screen.getAllByRole('link', { name: /^(Groceries|Snacks|Coffee), / });
  expect(children.map((row) => row.props.accessibilityLabel)).toEqual([
    'Groceries, $30.00',
    'Snacks, $6.00',
    'Coffee, $0.00',
  ]);
});

test('Movers so far says when spending is still below the usual month', async () => {
  await addMoverHistory({ march: 500 });
  await renderMovers();

  expect(
    await screen.findByText('Day 15 of 31 · $7.00 left before your usual month'),
  ).toBeOnTheScreen();
  expect(screen.queryByLabelText('above usual month')).not.toBeOnTheScreen();
  expect(screen.getByText('42% of usual month $12.00 · $7.00 left')).toBeOnTheScreen();
});

test('a past month compares the full month with usual, opens a parent, and links a child to its Transactions', async () => {
  const user = userEvent.setup();
  await addMoverHistory();
  await renderMovers();
  await user.press(await screen.findByRole('button', { name: 'Previous month' }));

  expect(await month('February 2026')).toBeOnTheScreen();
  expect(await screen.findByText('$14.00 above usual')).toBeOnTheScreen();
  expect(screen.getByText('Against your usual for a full month')).toBeOnTheScreen();
  expect(screen.getByText('All accounts · USD · February 2026')).toBeOnTheScreen();
  const foodRow = screen.getByRole('button', { name: 'Food, $26.00' });
  expect(within(foodRow).getByText('+$14.00')).toBeOnTheScreen();
  expect(screen.getByText('$26.00 spent · usually $12.00')).toBeOnTheScreen();
  await user.press(foodRow);
  expect(foodRow).toBeExpanded();
  await user.press(screen.getByRole('link', { name: 'Coffee, $1.00' }));
  expect(router.push).toHaveBeenLastCalledWith({
    pathname: '/transactions',
    params: {
      categoryId: String(coffee),
      startDate: '2026-02-01',
      endDate: '2026-02-28',
      type: 'EXPENSE',
      reportSpending: '1',
    },
  });
});

test('any past month compares with the usual of the months before it', async () => {
  const user = userEvent.setup();
  await addMoverHistory();
  await renderMovers();
  await user.press(await screen.findByRole('button', { name: 'Previous month' }));
  await month('February 2026');
  await user.press(screen.getByRole('button', { name: 'Previous month' }));

  expect(await month('January 2026')).toBeOnTheScreen();
  expect(await screen.findByText('Same as usual')).toBeOnTheScreen();
  expect(screen.getByText('No Category changed against usual.')).toBeOnTheScreen();
  expect(screen.getByText('1 Category with no change')).toBeOnTheScreen();

  await user.press(screen.getByRole('button', { name: 'Next month' }));
  expect(await month('February 2026')).toBeOnTheScreen();
  expect(await screen.findByText('$14.00 above usual')).toBeOnTheScreen();
});

test('a past month below usual counts the Categories with no change', async () => {
  const user = userEvent.setup();
  const transport = await addCategory('Transport', 'EXPENSE');
  const gifts = await addCategory('Gifts', 'EXPENSE');
  const usual: [number, number][] = [
    [2025, 10],
    [2025, 11],
    [2025, 12],
    [2026, 1],
    [2026, 2],
  ];
  await spendUsual(usual);
  const usualDays = usual.map(([year, month]) => localNoon(year, month, 2));
  await addExpenses(cash, 500, { categoryId: transport }, ...usualDays);
  await addExpenses(cash, 300, { categoryId: gifts }, ...usualDays.slice(0, 4));
  await renderMovers();
  await user.press(await screen.findByRole('button', { name: 'Previous month' }));

  expect(await month('February 2026')).toBeOnTheScreen();
  expect(await screen.findByText('$3.00 below usual')).toBeOnTheScreen();
  expect(
    within(screen.getByRole('link', { name: 'Gifts, $0.00' })).getByText('−$3.00 ›'),
  ).toBeOnTheScreen();
  expect(screen.getByText('2 Categories with no change')).toBeOnTheScreen();
});

test('a past month hides a parent whose children changed by equal amounts in opposite ways', async () => {
  const user = userEvent.setup();
  await spendUsual([
    [2025, 10],
    [2025, 11],
    [2025, 12],
    [2026, 1],
  ]);
  // Groceries is $2.00 above usual and Coffee is $2.00 below, so Food is the same as usual.
  await addExpenses(cash, 1200, { categoryId: groceries }, localNoon(2026, 2, 2));
  await renderMovers();
  await user.press(await screen.findByRole('button', { name: 'Previous month' }));

  expect(await month('February 2026')).toBeOnTheScreen();
  expect(await screen.findByText('Same as usual')).toBeOnTheScreen();
  expect(screen.getByText('1 Category with no change')).toBeOnTheScreen();
  expect(screen.queryByRole('button', { name: /^Food, / })).not.toBeOnTheScreen();
});

test('a past month of 30 days uses the full length of each 31-day month before it', async () => {
  // An Expense on the 31st of a month before November counts in the usual amount.
  await addExpenses(
    cash,
    100,
    { categoryId: groceries },
    localNoon(2025, 7, 31),
    localNoon(2025, 8, 31),
    localNoon(2025, 9, 30),
    localNoon(2025, 10, 31),
  );
  mockParams.start = String(epochDay(localNoon(2025, 11, 1)));
  await renderMovers();

  expect(await month('November 2025')).toBeOnTheScreen();
  expect(await screen.findByText('$0.00 spent · usually $1.00')).toBeOnTheScreen();
});

test('a past month compares with the 6 months before it', async () => {
  // August is the 6th month before February. Without it, only December has an Expense.
  await addExpenses(
    cash,
    1000,
    { categoryId: groceries },
    localNoon(2025, 8, 2),
    localNoon(2025, 12, 2),
  );
  await addExpenses(cash, 2600, { categoryId: groceries }, localNoon(2026, 2, 2));
  mockParams.start = String(epochDay(localNoon(2026, 2, 1)));
  await renderMovers();

  expect(await month('February 2026')).toBeOnTheScreen();
  expect(await screen.findByText('$26.00 spent · usually $0.00')).toBeOnTheScreen();
  expect(screen.queryByText('Not enough history')).not.toBeOnTheScreen();
});

test('a month that starts on another day is named by its dates', async () => {
  await savePeriodSetting({ range: 'month', monthStart: 25 });
  await addExpenses(cash, 300, { categoryId: groceries }, localNoon(2026, 2, 24));
  await renderMovers();

  expect(
    await screen.findByRole('header', { name: '25 Feb – 24 Mar 2026, 28 days · in progress' }),
  ).toBeOnTheScreen();
  expect(await screen.findByText('Not enough history')).toBeOnTheScreen();
  expect(screen.getByRole('button', { name: 'Previous month' })).toBeEnabled();
});

test('from a week link, the stepper moves by weeks', async () => {
  const user = userEvent.setup();
  mockParams.kind = 'week';
  await addExpenses(cash, 300, { categoryId: groceries }, localNoon(2026, 3, 7));
  await renderMovers();

  expect(
    await screen.findByRole('header', { name: 'This week, 14 Mar – 20 Mar · in progress' }),
  ).toBeOnTheScreen();
  expect(
    await screen.findByText(
      'Movers compares with your usual amount. It needs 3 full weeks with Expenses in this Currency. Needs 3 full weeks · 2 more.',
    ),
  ).toBeOnTheScreen();

  await user.press(screen.getByRole('button', { name: 'Previous week' }));
  expect(
    await screen.findByRole('header', { name: '7 Mar – 13 Mar, Saturday to Friday' }),
  ).toBeOnTheScreen();
  expect(screen.getByRole('button', { name: 'Previous week' })).toBeDisabled();
  expect(
    await screen.findByText(
      'Movers compares with your usual amount. It needs 3 full weeks with Expenses in this Currency. Needs 3 full weeks · 3 more.',
    ),
  ).toBeOnTheScreen();
});

test('from a week link with enough history, Movers compares the week with the usual week', async () => {
  const user = userEvent.setup();
  mockParams.kind = 'week';
  // $10.00 of Groceries on the Saturday of each of the 4 weeks before the week of Sunday 15 March.
  await addExpenses(
    cash,
    1000,
    { categoryId: groceries },
    localNoon(2026, 2, 14),
    localNoon(2026, 2, 21),
    localNoon(2026, 2, 28),
  );
  await addExpenses(cash, 2000, { categoryId: groceries }, localNoon(2026, 3, 7));
  await addExpenses(cash, 400, { categoryId: groceries }, localNoon(2026, 3, 14));
  await renderMovers();

  expect(
    await screen.findByText('Day 2 of 7 · $6.00 left before your usual week'),
  ).toBeOnTheScreen();
  expect(screen.getByText('All accounts · USD · this week so far')).toBeOnTheScreen();

  await user.press(screen.getByRole('button', { name: 'Previous week' }));
  expect(await screen.findByText('$10.00 above usual')).toBeOnTheScreen();
  expect(screen.getByText('All accounts · USD · 7 Mar – 13 Mar')).toBeOnTheScreen();
});

test('the account picker in the title limits Movers to one Account', async () => {
  const user = userEvent.setup();
  await addMoverHistory();
  await addExpense(card, 5000, localNoon(2026, 3, 3), { categoryId: groceries });
  await renderMovers();
  expect(await screen.findByText('$140.00 of $12.00')).toBeOnTheScreen();

  await user.press(screen.getByRole('button', { name: 'All accounts, choose account' }));
  await user.press(screen.getByRole('button', { name: 'Cash' }));

  expect(await screen.findByText('$90.00 of $12.00')).toBeOnTheScreen();
  expect(screen.getByText('Cash · USD · March 2026 so far')).toBeOnTheScreen();
  await user.press(screen.getByRole('button', { name: 'Food, $90.00' }));
  await user.press(screen.getByRole('link', { name: 'Groceries, $90.00' }));
  expect(router.push).toHaveBeenLastCalledWith({
    pathname: '/transactions',
    params: {
      categoryId: String(groceries),
      startDate: '2026-03-01',
      endDate: '2026-03-31',
      type: 'EXPENSE',
      reportSpending: '1',
      accountId: String(cash),
    },
  });
});

test('with All accounts in two Currencies, a switch shows the other Currency', async () => {
  const user = userEvent.setup();
  const [bank] = await addAccounts(liquid('Bank', '0', 'EUR'));
  await addExpenses(
    bank,
    1000,
    { categoryId: groceries },
    localNoon(2025, 12, 2),
    localNoon(2026, 1, 2),
    localNoon(2026, 2, 2),
  );
  await addExpense(bank, 200, localNoon(2026, 3, 4), { categoryId: groceries });
  await renderMovers();
  expect(await screen.findByText('All accounts · USD · March 2026 so far')).toBeOnTheScreen();

  await user.press(screen.getByRole('radio', { name: 'Show EUR' }));

  expect(await screen.findByText('All accounts · EUR · March 2026 so far')).toBeOnTheScreen();
  expect(screen.getByText('€2.00 of €10.00')).toBeOnTheScreen();
});

test('a failed read shows an error under the stepper, and Retry reads again', async () => {
  const user = userEvent.setup();
  await addMoverHistory();
  const stop = failQueries(offline, reportsReadTables.spending);
  await renderMovers();

  expect(await screen.findByText('Could not load Movers.')).toBeOnTheScreen();
  expect(screen.getByRole('button', { name: 'Previous month' })).toBeEnabled();
  stop();
  await user.press(screen.getByRole('button', { name: 'Retry' }));

  expect(await screen.findByText('$90.00 of $12.00')).toBeOnTheScreen();
});

test('a failed refresh keeps the page and shows a line with Retry', async () => {
  const user = userEvent.setup();
  await addMoverHistory();
  await renderMovers();
  expect(await screen.findByText('$90.00 of $12.00')).toBeOnTheScreen();

  const stop = failQueries(offline, reportsReadTables.spending);
  await act(() => addExpenses(cash, 500, { categoryId: groceries }, localNoon(2026, 3, 14)));

  expect(await screen.findByText('Could not refresh Movers.')).toBeOnTheScreen();
  expect(screen.getByText('$90.00 of $12.00')).toBeOnTheScreen();
  stop();
  await user.press(screen.getByRole('button', { name: 'Retry' }));

  expect(await screen.findByText('$95.00 of $12.00')).toBeOnTheScreen();
});
