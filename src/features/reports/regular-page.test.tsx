import { act, screen, userEvent } from '@testing-library/react-native';
import { setFavoriteAccount } from '@/lib/accounts';
import { updateCategory } from '@/lib/categories';
import {
  addAccounts,
  addCategory,
  addExpense,
  addExpenses,
  addIncome,
  liquid,
  replaceAccounts,
} from '@/test/app-data';
import { localNoon } from '@/test/days';
import { failQueries, holdQueries } from '@/test/expo-sqlite-stand-in';
import { freshDatabase } from '@/test/fresh-database';
import { renderWithQueries } from '@/test/render-with-queries';
import { reportsReadTables } from '@/test/reports-read-tables';
import { RegularScreen } from './index';

jest.mock('expo-sqlite', () => jest.requireActual('@/test/expo-sqlite-stand-in'));
const mockParams: Record<string, string | undefined> = {};
jest.mock('expo-router', () => ({
  Stack: { Screen: () => null },
  router: { push: jest.fn() },
  useLocalSearchParams: () => mockParams,
}));

/** Sunday 15 March 2026. */
const now = localNoon(2026, 3, 15);
const offline = new Error('Database unavailable');

let cash: number;
let bills: number;

beforeEach(async () => {
  jest.useFakeTimers({ now });
  await freshDatabase();
  [cash] = await replaceAccounts(liquid('Cash', '1000'));
  await setFavoriteAccount(cash);
  bills = await addCategory('Bills', 'EXPENSE');
  for (const key of Object.keys(mockParams)) delete mockParams[key];
  mockParams.currency = 'USD';
});
afterEach(() => jest.useRealTimers());

/** On these days of December, January and February. */
const usualDays = (date: number) => [
  localNoon(2025, 12, date),
  localNoon(2026, 1, date),
  localNoon(2026, 2, date),
];

/**
 * Bills that repeat from December to February: Gym ($15.00 on the 3rd), Link3 ($20.00 on the
 * 5th), Netflix ($8.00 on the 12th, also paid on 12 March) and Rent ($250.00 on the 20th).
 */
async function addBills() {
  const bill = (note: string) => ({ categoryId: bills, note });
  await addExpenses(cash, 1500, bill('Gym'), ...usualDays(3));
  await addExpenses(cash, 2000, bill('Link3'), ...usualDays(5));
  await addExpenses(cash, 800, bill('Netflix'), ...usualDays(12), localNoon(2026, 3, 12));
  await addExpenses(cash, 25000, bill('Rent'), ...usualDays(20));
}

const renderRegular = () => renderWithQueries(<RegularScreen />);
const press = (user: ReturnType<typeof userEvent.setup>, name: string) =>
  user.press(screen.getByRole('button', { name }));

test('the page suggests repeats, and a confirmed repeat shows whether it is paid in the month', async () => {
  const user = userEvent.setup();
  await addBills();
  await renderRegular();

  expect(await screen.findByText('No regular payments yet.')).toBeOnTheScreen();
  expect(screen.getByText('These repeat in 3 of the last 4 months.')).toBeOnTheScreen();
  expect(screen.getByLabelText('Gym, Bills · about $15.00 on day 3')).toBeOnTheScreen();
  expect(screen.getByLabelText('Rent, Bills · about $250.00 on day 20')).toBeOnTheScreen();

  await press(user, 'Confirm Link3');
  await press(user, 'Confirm Netflix');
  await press(user, 'Confirm Rent');
  await press(user, 'Dismiss Gym');

  expect(await screen.findByText('$278.00')).toBeOnTheScreen();
  expect(screen.getByText('Usual month of regular payments')).toBeOnTheScreen();
  expect(screen.getByText('1 of 3 paid in March · 1 not seen yet')).toBeOnTheScreen();
  expect(
    screen.getByLabelText('Link3, Bills · Not seen yet · usually by 5 Mar, $20.00'),
  ).toBeOnTheScreen();
  expect(screen.getByLabelText('Netflix, Bills · Paid 12 Mar, $8.00')).toBeOnTheScreen();
  expect(screen.getByLabelText('Rent, Bills · Due about 20 Mar, $250.00')).toBeOnTheScreen();
  expect(screen.queryByText('Gym')).not.toBeOnTheScreen();
  expect(screen.queryByText('Suggested')).not.toBeOnTheScreen();

  await press(user, 'Remove Netflix');

  expect(await screen.findByLabelText('Netflix, Bills · about $8.00 on day 12')).toBeOnTheScreen();
  expect(screen.getByText('0 of 2 paid in March · 1 not seen yet')).toBeOnTheScreen();
});

test('a past month shows the payments of that month', async () => {
  const user = userEvent.setup();
  await addBills();
  await renderRegular();
  await press(user, 'Confirm Link3');
  await screen.findByText('0 of 1 paid in March · 1 not seen yet');

  await press(user, 'Previous month');

  expect(await screen.findByText('1 of 1 paid in February')).toBeOnTheScreen();
  expect(screen.getByLabelText('Link3, Bills · Paid 5 Feb, $20.00')).toBeOnTheScreen();
});

test('with little history, the page says when suggestions start', async () => {
  const days = [localNoon(2026, 1, 5), localNoon(2026, 2, 5)];
  await addExpenses(cash, 2000, { categoryId: bills, note: 'Link3' }, ...days);
  await renderRegular();

  expect(await screen.findByText('Suggestions start after 1 more full month.')).toBeOnTheScreen();
});

test('a failed refresh keeps the page and shows a line with Retry', async () => {
  const user = userEvent.setup();
  await addBills();
  await renderRegular();
  expect(await screen.findByText('No regular payments yet.')).toBeOnTheScreen();

  const stop = failQueries(offline, reportsReadTables.repeats);
  await press(user, 'Confirm Link3');

  expect(await screen.findByText('Could not refresh Regular payments.')).toBeOnTheScreen();
  expect(screen.getByText('No regular payments yet.')).toBeOnTheScreen();
  stop();
  await press(user, 'Retry');

  expect(await screen.findByText('0 of 1 paid in March · 1 not seen yet')).toBeOnTheScreen();
});

test('a paid repeat shows the payment nearest to its usual amount, and a repeat is due on its usual day', async () => {
  const user = userEvent.setup();
  const bill = (note: string) => ({ categoryId: bills, note });
  await addExpenses(cash, 800, bill('Netflix'), ...usualDays(12), localNoon(2026, 3, 12));
  await addExpense(cash, 3000, localNoon(2026, 3, 13), bill('Netflix'));
  await addExpenses(cash, 4000, bill('Water'), ...usualDays(15));
  await addExpenses(cash, 500, {}, ...usualDays(9));
  await renderRegular();
  expect(await screen.findByLabelText('Uncategorized, about $5.00 on day 9')).toBeOnTheScreen();

  await press(user, 'Confirm Netflix');
  await press(user, 'Confirm Water');

  expect(await screen.findByLabelText('Netflix, Bills · Paid 12 Mar, $8.00')).toBeOnTheScreen();
  expect(screen.getByLabelText('Water, Bills · Due about 15 Mar, $40.00')).toBeOnTheScreen();
});

test('in a short month, the usual day of a repeat late in the month is the last day', async () => {
  const user = userEvent.setup();
  const days = [localNoon(2025, 11, 30), localNoon(2025, 12, 30), localNoon(2026, 1, 30)];
  await addExpenses(cash, 5000, { categoryId: bills, note: 'Water' }, ...days);
  await renderRegular();
  await screen.findByText('No regular payments yet.');
  await press(user, 'Confirm Water');
  await screen.findByText('0 of 1 paid in March');

  await press(user, 'Previous month');

  expect(
    await screen.findByLabelText('Water, Bills · Not seen yet · usually by 28 Feb, $50.00'),
  ).toBeOnTheScreen();
});

test('the page uses the Expenses of its Currency and its Account only', async () => {
  const [bank, wallet] = await addAccounts(liquid('Bank', '0', 'BDT'), liquid('Wallet', '100'));
  const salary = await addCategory('Salary', 'INCOME');
  await addExpenses(bank, 200_000, { categoryId: bills, note: 'Link3' }, ...usualDays(5));
  await addExpenses(wallet, 1500, { categoryId: bills, note: 'Gym' }, ...usualDays(3));
  for (const date of usualDays(1)) await addIncome(cash, 90_000, date, { categoryId: salary });
  await addExpenses(cash, 2500, { categoryId: bills, note: 'Water' }, ...usualDays(10));
  mockParams.accountId = String(cash);
  await renderRegular();

  expect(await screen.findByLabelText('Water, Bills · about $25.00 on day 10')).toBeOnTheScreen();
  expect(screen.queryByText('Link3')).not.toBeOnTheScreen();
  expect(screen.queryByText('Gym')).not.toBeOnTheScreen();
  expect(screen.queryByText('Salary')).not.toBeOnTheScreen();
});

test('with enough history and no repeats in the last 4 months, the page says so', async () => {
  const gymDays = [localNoon(2025, 10, 3), localNoon(2026, 1, 3), localNoon(2026, 2, 3)];
  await addExpenses(cash, 1500, { categoryId: bills, note: 'Gym' }, ...gymDays);
  await addExpense(cash, 4000, localNoon(2025, 12, 9), { categoryId: bills, note: 'Repair' });
  await renderRegular();

  expect(await screen.findByText('No new repeats in 3 of the last 4 months.')).toBeOnTheScreen();
});

test('while a choice saves, the buttons wait, and a failed save keeps the suggestion', async () => {
  const user = userEvent.setup();
  await addBills();
  await renderRegular();
  await screen.findByText('No regular payments yet.');

  const hold = holdQueries({ table: 'repeat_choices' });
  await press(user, 'Confirm Link3');
  expect(screen.getByRole('button', { name: 'Confirm Gym' })).toBeDisabled();
  expect(screen.getByRole('button', { name: 'Dismiss Rent' })).toBeDisabled();
  hold.fail(offline);

  expect(await screen.findByText('Could not save the choice. Try again.')).toBeOnTheScreen();
  expect(screen.getByRole('button', { name: 'Confirm Link3' })).toBeEnabled();
  expect(screen.getByText('No regular payments yet.')).toBeOnTheScreen();
});

test('a repeat in another Currency does not show, and does not count as history', async () => {
  const user = userEvent.setup();
  const [bank] = await addAccounts(liquid('Bank', '0', 'BDT'));
  await addExpenses(bank, 200_000, { categoryId: bills, note: 'Link3' }, ...usualDays(5));
  await addExpense(cash, 1500, localNoon(2026, 2, 3), { categoryId: bills, note: 'Gym' });
  mockParams.currency = 'BDT';
  const view = await renderRegular();
  await screen.findByText('No regular payments yet.');
  await press(user, 'Confirm Link3');
  await screen.findByText('0 of 1 paid in March · 1 not seen yet');

  mockParams.currency = 'USD';
  await view.rerender(<RegularScreen />);

  expect(await screen.findByText('Suggestions start after 2 more full months.')).toBeOnTheScreen();
  expect(screen.getByText('No regular payments yet.')).toBeOnTheScreen();
  expect(screen.queryByText('Link3')).not.toBeOnTheScreen();
});

test('with an Account, the page shows only the repeats that the Account pays', async () => {
  const user = userEvent.setup();
  const [wallet] = await addAccounts(liquid('Wallet', '100'));
  await addExpenses(wallet, 1000, { categoryId: bills, note: 'Water' }, ...usualDays(1));
  await addBills();
  const view = await renderRegular();
  await screen.findByText('No regular payments yet.');
  await press(user, 'Confirm Water');
  await press(user, 'Confirm Link3');
  await screen.findByText('0 of 2 paid in March · 2 not seen yet');

  mockParams.accountId = String(cash);
  await view.rerender(<RegularScreen />);

  expect(await screen.findByText('0 of 1 paid in March · 1 not seen yet')).toBeOnTheScreen();
  expect(screen.queryByText('Water')).not.toBeOnTheScreen();
});

test('a confirmed repeat shows the name of its Category today', async () => {
  const user = userEvent.setup();
  await addBills();
  await renderRegular();
  await screen.findByText('No regular payments yet.');
  await press(user, 'Confirm Link3');
  await screen.findByText('0 of 1 paid in March · 1 not seen yet');

  await act(() => updateCategory(bills, 'Utilities'));

  expect(
    await screen.findByLabelText('Link3, Utilities · Not seen yet · usually by 5 Mar, $20.00'),
  ).toBeOnTheScreen();
});

test('when the user dismisses every suggestion, the page says that no new repeats wait', async () => {
  const user = userEvent.setup();
  await addExpenses(cash, 2000, { categoryId: bills, note: 'Link3' }, ...usualDays(5));
  await renderRegular();
  await screen.findByText('No regular payments yet.');

  await press(user, 'Dismiss Link3');

  expect(await screen.findByText('No new repeats in 3 of the last 4 months.')).toBeOnTheScreen();
});
