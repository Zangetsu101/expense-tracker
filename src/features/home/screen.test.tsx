import { AppState, FlatList } from 'react-native';
import { focusManager, notifyManager, type QueryClient } from '@tanstack/react-query';
import { act, fireEvent, screen, userEvent, within, waitFor } from '@testing-library/react-native';
import { router, useLocalSearchParams } from 'expo-router';
import { archiveAccount, createAccount, setFavoriteAccount } from '@/lib/accounts';
import { listAccounts } from '@/lib/database';
import { getDisplayRate } from '@/lib/display-rate-store';
import { addQuickTransaction } from '@/lib/quick-add-tags';
import { QueryTimeContext } from '@/lib/query-time';
import { deleteTransaction } from '@/lib/transaction-delete';
import { addCategory, addExpense, addIncome, liquid, replaceAccounts } from '@/test/app-data';
import { failQueries, holdQueries } from '@/test/expo-sqlite-stand-in';
import { freshDatabase } from '@/test/fresh-database';
import { homeReadTables } from '@/test/home-read-tables';
import { fetchingReads, renderWithQueries } from '@/test/render-with-queries';
import { required } from '@/test/required';
import QuickAddScreen from '@/features/quick-add/screen';
import type { TrendChart } from './trend-chart';
import HomeScreen from './screen';

jest.mock('expo-sqlite', () => jest.requireActual('@/test/expo-sqlite-stand-in'));
jest.mock('expo-router', () => ({
  router: { push: jest.fn(), back: jest.fn() },
  useLocalSearchParams: jest.fn(() => ({})),
  Stack: {
    Screen: ({
      options,
    }: {
      options: { headerTitle?: () => React.ReactNode; headerRight?: () => React.ReactNode };
    }) => (
      <>
        {options.headerTitle?.()}
        {options.headerRight?.()}
      </>
    ),
  },
  useIsFocused: () => true,
  useFocusEffect: () => {},
}));
jest.mock('expo-router/react-navigation', () => ({
  useHeaderHeight: () => 0,
  usePreventRemove: () => {},
}));
jest.mock('@/lib/drive-backup-adapter', () => ({
  driveBackups: { status: async () => ({ status: 'disconnected' }) },
}));
jest.mock('@/lib/backup-background-task', () => ({ subscribeBackupSchedule: () => () => {} }));
// The chart reads a day on a long press and a drag. RNTL cannot send that gesture.
jest.mock('./trend-chart.tsx', () => {
  const { Pressable } = jest.requireActual<typeof import('react-native')>('react-native');
  return {
    TrendChart: ({ onScrub }: React.ComponentProps<typeof TrendChart>) => (
      <>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel="Scrub first point"
          onPress={() => onScrub(0)}
        />
        <Pressable
          accessibilityRole="button"
          accessibilityLabel="Release chart"
          onPress={() => onScrub(null)}
        />
      </>
    ),
  };
});

/** Saturday 14 November 2026. */
const now = new Date(2026, 10, 14, 12);
const offline = Error('offline');

let cash: number;
let bank: number;
let savings: number;
let lunch: number;

/**
 * Cash (the favorite), Bank and Savings each hold ৳1,000.00. Cash opened with ৳1,060.00 and
 * spent ৳60.00 on Food today.
 */
beforeEach(async () => {
  jest.useFakeTimers({ now });
  await freshDatabase();
  [cash, bank, savings] = await replaceAccounts(
    liquid('Cash', '1060', 'BDT'),
    liquid('Bank', '1000', 'BDT'),
    liquid('Savings', '1000', 'BDT'),
  );
  await setFavoriteAccount(cash);
  const food = await addCategory('Food', 'EXPENSE');
  lunch = await addExpense(cash, 6000, now, { categoryId: food });
});
afterEach(() => {
  jest.restoreAllMocks();
  jest.useRealTimers();
});
beforeAll(() => notifyManager.setScheduler(queueMicrotask));
afterAll(() => notifyManager.setScheduler((callback) => setTimeout(callback, 0)));

const open = (client?: QueryClient) =>
  renderWithQueries(
    <QueryTimeContext value={now}>
      <HomeScreen />
    </QueryTimeContext>,
    client,
  );
const setup = () => userEvent.setup({ advanceTimers: jest.advanceTimersByTime });
const button = (name: string | RegExp) => screen.getByRole('button', { name });
const periodButton = (name: string | RegExp) =>
  within(screen.getByLabelText('All accounts')).getByRole('button', { name });
/** Finds the spending on the All accounts card. */
const allSpent = async (amount: string, options?: { includeHiddenElements: boolean }) =>
  within(await screen.findByLabelText('All accounts')).findByText(`Spent ${amount}`, options);
/** The row of the Food Expense in the list of All accounts. */
const foodRow = /^Food, Cash, −৳60.00/;

test.each([
  ['deck', 'deck'],
  ['list', 'list'],
  ['spending', 'usual'],
] as const)('of the reads on Home, only the %s read uses its table', async (read, key) => {
  const view = await open();
  await allSpent('৳60.00');
  await screen.findByRole('button', { name: foodRow });
  const hold = holdQueries(homeReadTables[read]);
  await act(async () => void view.client.invalidateQueries());
  await waitFor(() => expect(fetchingReads(view.client, ([, read]) => read)).toEqual([key]));
  await act(async () => hold.release());
});

test('loading and failed Home reads block adding until Retry loads the saved deck', async () => {
  const user = setup();
  const read = holdQueries();
  await open();
  expect(button('Add transaction')).toBeDisabled();
  expect(screen.getByLabelText('Loading activity')).toBeOnTheScreen();
  expect(screen.queryByRole('button', { name: /choose account/ })).toBeNull();
  await act(async () => read.fail(offline));
  await screen.findByText('Couldn’t load Home');
  await user.press(button('Retry'));
  expect(await screen.findByRole('button', { name: 'All accounts, choose account' })).toBeEnabled();
  expect(await screen.findByRole('button', { name: foodRow })).toBeOnTheScreen();
  expect(screen.getByLabelText('Card 1 of 4')).toBeOnTheScreen();
});

test('failed card retains its balance and retries independently of the list', async () => {
  const user = setup();
  const stop = failQueries(Error('unavailable'), homeReadTables.spending);
  const view = await open();
  await screen.findByText('Couldn’t load this card');
  const all = within(screen.getByLabelText('All accounts'));
  expect(all.getByLabelText('৳3,000.00')).toBeOnTheScreen();
  await screen.findByRole('button', { name: foodRow });
  stop();
  // A read of the list or of the deck would wait for this hold.
  const others = holdQueries({ table: 'legs' });
  await user.press(all.getByRole('button', { name: 'Retry' }));
  expect(await all.findByText('Spent ৳60.00')).toBeOnTheScreen();
  expect(view.client.isFetching()).toBe(0);
  await act(async () => others.release());
});

test('changing the period saves the range and keeps previous spending visible until replacement arrives', async () => {
  const user = setup();
  // 2 November is in this month but before this week.
  await addExpense(cash, 5000, new Date(2026, 10, 2, 12));
  const view = await open();
  await allSpent('৳110.00');
  const read = holdQueries(homeReadTables.spending);
  await user.press(periodButton('Period, November'));
  await user.press(screen.getByRole('radio', { name: 'This week' }));
  expect(screen.queryByRole('radio', { name: 'This week' })).toBeNull();
  expect(
    within(screen.getByLabelText('All accounts')).getByRole('button', {
      name: /Period, Week of/,
      busy: true,
    }),
  ).toBeEnabled();
  expect(await allSpent('৳110.00', { includeHiddenElements: true })).toBeOnTheScreen();
  expect(within(screen.getByLabelText('All accounts')).queryByText('Spent ৳110.00')).toBeNull();
  await act(async () => read.release());
  expect(await allSpent('৳60.00')).toBeOnTheScreen();
  expect(
    within(screen.getByLabelText('All accounts')).getByRole('button', {
      name: /Period, Week of/,
      busy: false,
    }),
  ).toBeOnTheScreen();
  await view.unmount();
  await open();
  expect(
    await within(await screen.findByLabelText('All accounts')).findByRole('button', {
      name: /Period, Week of/,
    }),
  ).toBeOnTheScreen();
});

test('changing period recovers a failed card including when returning to its original range', async () => {
  const user = setup();
  const stop = failQueries(offline, homeReadTables.spending);
  await open();
  await screen.findByText('Couldn’t load this card');
  stop();
  for (const name of ['This year', 'This month']) {
    await user.press(periodButton(/^Period,/));
    await user.press(screen.getByRole('radio', { name }));
    expect(await allSpent('৳60.00')).toBeOnTheScreen();
  }
});

test('Period sheet shows the cycle preview only for a custom month start day', async () => {
  const user = setup();
  await open();
  await allSpent('৳60.00');
  const periodSheet = () => within(required(screen.getByRole('header', { name: 'Period' }).parent));

  await user.press(periodButton('Period, November'));
  expect(periodSheet().queryByText('November')).toBeNull();
  expect(periodSheet().queryByText(/–/)).toBeNull();

  await user.press(screen.getByRole('button', { name: 'Later day' }));
  expect(periodSheet().getByText('2 Nov – 1 Dec')).toBeOnTheScreen();

  await user.press(screen.getByRole('radio', { name: 'This week' }));
  await user.press(periodButton(/^Period, Week of/));
  expect(periodSheet().queryByText('2 Nov – 1 Dec')).toBeNull();
  expect(periodSheet().queryByText(/^Week of/)).toBeNull();
});

test('cached accounts stay visible through a failed refresh and a pending retry', async () => {
  const user = setup();
  await open();
  await allSpent('৳60.00');
  const stop = failQueries(offline, homeReadTables.deck);
  await act(() => addIncome(cash, 150000, now));
  await screen.findByText('Couldn’t refresh accounts');
  const read = holdQueries(homeReadTables.deck);
  await user.press(button('Retry refresh'));
  expect(screen.getByText('Couldn’t refresh accounts')).toBeOnTheScreen();
  expect(within(screen.getByLabelText('Cash')).getByLabelText('৳1,000.00')).toBeOnTheScreen();
  await act(async () => read.fail(Error('still offline')));
  stop();
  await user.press(button('Retry refresh'));
  await waitFor(() => expect(screen.queryByText('Couldn’t refresh accounts')).toBeNull());
  expect(within(screen.getByLabelText('Cash')).getByLabelText('৳2,500.00')).toBeOnTheScreen();
});

test('settings and quick add follow the selected account across focus and deck changes', async () => {
  const user = setup();
  const initial = focusManager.isFocused();
  const listener = jest.spyOn(AppState, 'addEventListener');
  const view = await open();
  await screen.findByRole('button', { name: 'All accounts, choose account' });
  await user.press(button('Settings'));
  expect(router.push).toHaveBeenCalledWith('/settings');
  await user.press(button('Add transaction'));
  expect(router.push).toHaveBeenLastCalledWith({
    pathname: '/quick-add',
    params: { accountId: String(cash) },
  });
  await user.press(button('All accounts, choose account'));
  await user.press(button('Bank'));
  await user.press(button('Add transaction'));
  expect(router.push).toHaveBeenLastCalledWith({
    pathname: '/quick-add',
    params: { accountId: String(bank) },
  });
  const subscription = listener.mock.calls.find(([event]) => event === 'change');
  if (!subscription) throw Error('Missing AppState listener');
  for (const state of ['inactive', 'active', 'background', 'active'] as const) {
    await act(() => subscription[1](state));
    expect(button('Bank, choose account')).toBeOnTheScreen();
  }
  // Recent use moves Savings before Bank in the deck.
  const scroll = jest.spyOn(FlatList.prototype, 'scrollToIndex');
  await act(() => addExpense(savings, 100, now));
  await waitFor(() => expect(screen.getByLabelText('Card 4 of 4')).toBeOnTheScreen());
  expect(scroll.mock.calls).toEqual([[{ index: 3, animated: false }]]);
  expect(button('Bank, choose account')).toBeOnTheScreen();
  await act(() => archiveAccount(bank));
  await screen.findByRole('button', { name: 'All accounts, choose account' });
  expect(screen.getByLabelText('Card 1 of 3')).toBeOnTheScreen();
  await act(() => subscription[1]('background'));
  expect(focusManager.isFocused()).toBe(false);
  await view.unmount();
  expect(focusManager.isFocused()).toBe(initial);
});

test('a balance rolls from its old digits even when a save changes the order of the cards', async () => {
  await open();
  await allSpent('৳60.00');
  const balance = screen.getAllByLabelText('৳3,000.00')[0];
  // Recent use moves Savings before Bank in the deck.
  await act(() => addExpense(savings, 100, now));
  await screen.findByLabelText('৳2,999.00');
  // Only a wheel that stays mounted can roll. A new one starts at its new digit.
  expect(screen.getByLabelText('৳2,999.00')).toBe(balance);
});

test('one account has a Pace card and an action to add an account', async () => {
  const user = setup();
  await deleteTransaction(lunch);
  const [only] = await replaceAccounts(liquid('Cash', '1000', 'BDT'));
  await addExpense(only, 6000, now);
  await open();
  await screen.findByRole('button', { name: 'Cash, choose account' });
  expect(screen.queryByLabelText(/^Card \d of/)).toBeNull();
  expect(await within(screen.getByLabelText('Cash')).findByText('Spent ৳60.00')).toBeOnTheScreen();
  await user.press(screen.getByText('+ Add an account'));
  expect(router.push).toHaveBeenCalledWith('/accounts');
});

test('scrubbing the chart shows the selected balance and releasing restores the current balance', async () => {
  const user = setup();
  await open();
  const card = within(await screen.findByLabelText('Cash'));
  // The first point is the balance at the end of 31 October.
  await user.press(await card.findByRole('button', { name: 'Scrub first point' }));
  expect(card.getByText('৳1,060.00')).toBeOnTheScreen();
  await user.press(card.getByRole('button', { name: 'Release chart' }));
  expect(card.getByLabelText('৳1,000.00')).toBeOnTheScreen();
});

test('refresh keeps the current row actionable and search scoped until the new page arrives', async () => {
  await open();
  await screen.findByRole('button', { name: foodRow });
  expect(screen.getByRole('search', { name: /Search November/ })).toBeOnTheScreen();
  for (const name of [
    'More',
    'Transfer between accounts',
    'Manage categories',
    'Manage accounts',
    'Reports',
    'Review transfer candidates',
    'Import, export and backup',
  ])
    expect(screen.queryByText(name)).toBeNull();
  const read = holdQueries(homeReadTables.list);
  await act(() => deleteTransaction(lunch));
  expect(screen.getByRole('button', { name: foodRow })).toBeEnabled();
  expect(screen.queryByLabelText('Loading')).toBeNull();
  await act(async () => read.release());
  expect(await screen.findByText('No transactions yet')).toBeOnTheScreen();
});

test('settling a swipe changes which account Quick add uses', async () => {
  const user = setup();
  jest
    .spyOn(jest.requireActual('react-native'), 'useWindowDimensions')
    .mockReturnValue({ width: 400, height: 800, scale: 1, fontScale: 1 });
  await open();
  await screen.findByRole('button', { name: 'All accounts, choose account' });
  const cardWidth = 348;
  // The deck shows All accounts, Cash, Bank and Savings.
  await fireEvent(screen.getByTestId('home-account-deck'), 'momentumScrollEnd', {
    nativeEvent: { contentOffset: { x: 2 * cardWidth, y: 0 } },
  });
  expect(button('Bank, choose account')).toBeOnTheScreen();
  await user.press(button('Add transaction'));
  expect(router.push).toHaveBeenCalledWith({
    pathname: '/quick-add',
    params: { accountId: String(bank) },
  });
});

test('Quick add without accounts opens an unscoped draft', async () => {
  const user = setup();
  await deleteTransaction(lunch);
  await replaceAccounts();
  await open();
  await user.press(await screen.findByRole('button', { name: 'Add transaction', disabled: false }));
  expect(router.push).toHaveBeenCalledWith({ pathname: '/quick-add', params: {} });
});

test('retrying failed activity reloads the list without rereading the deck', async () => {
  const user = setup();
  const stop = failQueries(offline, homeReadTables.list);
  const view = await open();
  await screen.findByText('Couldn’t load account activity');
  stop();
  const deck = holdQueries(homeReadTables.deck);
  await user.press(button('Retry'));
  expect(await screen.findByRole('button', { name: foodRow })).toBeOnTheScreen();
  expect(view.client.isFetching()).toBe(0);
  await act(async () => deck.release());
});

test('monthly spending compares against prior months and opens Pace in Reports', async () => {
  const user = setup();
  await open();
  await screen.findByText('Needs 3 full months · 3 more ›');
  // ৳20.00 on the first day of each of the three months before.
  await act(async () => {
    for (const month of [7, 8, 9]) await addExpense(cash, 2000, new Date(2026, month, 1, 12));
  });
  await user.press(
    await screen.findByRole('button', { name: /৳40.00 more than usual by this point/ }),
  );
  expect(router.push).toHaveBeenCalledWith({
    pathname: '/reports/pace',
    params: { currency: 'BDT' },
  });
});

test('weekly spending opens Pace in Reports for the week', async () => {
  const user = setup();
  await open();
  const allAccounts = await screen.findByLabelText('All accounts');
  await user.press(within(allAccounts).getByRole('button', { name: 'Period, November' }));
  await user.press(screen.getByRole('radio', { name: 'This week' }));

  await user.press(
    await within(screen.getByLabelText('All accounts')).findByRole('button', {
      name: /Needs 3 full weeks · 3 more/,
    }),
  );
  expect(router.push).toHaveBeenLastCalledWith({
    pathname: '/reports/pace',
    params: { currency: 'BDT', kind: 'week' },
  });
});

test('with two Currencies, All accounts links to the Display Rate sheet, and a saved rate combines them without showing the rate', async () => {
  const user = setup();
  await createAccount(liquid('Wise', '10', 'USD'));
  await open();
  const all = within(await screen.findByLabelText('All accounts'));
  await user.press(await all.findByRole('button', { name: 'Set a Display Rate to combine USD ›' }));
  await user.type(screen.getByLabelText('Rate, BDT for one USD'), '120');
  await user.press(screen.getByRole('button', { name: 'Save' }));

  await waitFor(() => expect(all.queryByRole('button', { name: /Set a Display Rate/ })).toBeNull());
  expect(await getDisplayRate()).toEqual({ base: 'USD', quote: 'BDT', rate: 120 });
  expect(all.getByLabelText('≈ ৳4,200.00')).toBeOnTheScreen();
  expect(all.getByText('৳3,000.00 + $10.00')).toBeOnTheScreen();
  expect(all.queryByText(/1 USD = 120.00 BDT/)).toBeNull();
});

test('with three Currencies, All accounts shows no Display Rate link', async () => {
  await createAccount(liquid('Wise', '0', 'USD'));
  // An investment account in EUR is not on the deck, but its Currency counts.
  await createAccount({
    name: 'Fund',
    currencyCode: 'EUR',
    openingBalance: '0',
    kind: 'INVESTMENT',
  });
  await open();
  const all = within(await screen.findByLabelText('All accounts'));
  await all.findByText('Spent ৳60.00');
  expect(all.queryByRole('button', { name: /Set a Display Rate/ })).toBeNull();
});

test('Home warms Quick Add so first open renders accounts, categories, tags and suggestions without fetching', async () => {
  const user = setup();
  const snack = await addCategory('Snacks', 'EXPENSE');
  const biryani = {
    type: 'EXPENSE' as const,
    amountMinor: 4500,
    accountId: cash,
    categoryId: snack,
    date: new Date(2026, 9, 10, 12),
    note: 'Biryani',
  };
  await addQuickTransaction(biryani, 'lunch');
  await addQuickTransaction(biryani, 'lunch');
  const view = await open();
  await screen.findByLabelText('All accounts');
  await waitFor(() => expect(view.client.isFetching()).toBe(0));

  const held = holdQueries();
  jest.mocked(useLocalSearchParams).mockReturnValue({ accountId: String(cash) });
  try {
    await view.unmount();
    await renderWithQueries(<QuickAddScreen />, view.client);
    expect(
      screen.getByRole('button', { name: 'Cash, BDT, favorite', selected: true }),
    ).toBeOnTheScreen();
    expect(screen.getByRole('button', { name: 'Snacks' })).toBeOnTheScreen();
    expect(screen.getByRole('button', { name: '#lunch' })).toBeOnTheScreen();
    await act(async () => {
      jest.advanceTimersByTime(400);
    });
    await user.press(screen.getByRole('button', { name: '4' }));
    expect(screen.getByRole('button', { name: 'Fill ৳45.00, Snacks, Biryani' })).toBeOnTheScreen();
    expect(view.client.isFetching()).toBe(0);
  } finally {
    jest.mocked(useLocalSearchParams).mockReturnValue({});
    await act(async () => held.release());
  }
});

test('switching Home to a second-currency account warms that currency evidence for Quick Add', async () => {
  const user = setup();
  const snack = await addCategory('Snacks', 'EXPENSE');
  await createAccount(liquid('Wise', '100', 'USD'));
  const wise = required((await listAccounts()).find((account) => account.name === 'Wise')).id;
  const coffee = {
    type: 'EXPENSE' as const,
    amountMinor: 1250,
    accountId: wise,
    categoryId: snack,
    date: new Date(2026, 9, 10, 12),
    note: 'Coffee',
  };
  await addQuickTransaction(coffee, '');
  await addQuickTransaction(coffee, '');
  const view = await open();
  await user.press(await screen.findByRole('button', { name: 'All accounts, choose account' }));
  await user.press(screen.getByRole('button', { name: /Wise/ }));
  await screen.findByRole('button', { name: 'Wise, choose account' });
  await waitFor(() => expect(view.client.isFetching()).toBe(0));

  const held = holdQueries();
  jest.mocked(useLocalSearchParams).mockReturnValue({ accountId: String(wise) });
  try {
    await view.unmount();
    await renderWithQueries(<QuickAddScreen />, view.client);
    expect(screen.getByRole('button', { name: 'Wise, USD', selected: true })).toBeOnTheScreen();
    await act(async () => {
      jest.advanceTimersByTime(400);
    });
    await user.press(screen.getByRole('button', { name: '1' }));
    expect(screen.getByRole('button', { name: 'Fill $12.50, Snacks, Coffee' })).toBeOnTheScreen();
    expect(view.client.isFetching()).toBe(0);
  } finally {
    jest.mocked(useLocalSearchParams).mockReturnValue({});
    await act(async () => held.release());
  }
});

test('offscreen Deck card trend and pace bodies skip refetches on write and update when selected', async () => {
  const user = userEvent.setup();
  const view = await open();
  const all = within(await screen.findByLabelText('All accounts'));
  const cashCard = within(screen.getByLabelText('Cash'));
  await all.findByText('Spent ৳60.00');
  await cashCard.findByText('−৳60.00 since 1 Nov');
  await waitFor(() => expect(view.client.isFetching()).toBe(0));

  await act(async () => {
    await addExpense(cash, 500, now);
  });
  await waitFor(() => expect(view.client.isFetching()).toBe(0));
  expect(cashCard.getByText('−৳60.00 since 1 Nov')).toBeOnTheScreen();

  await user.press(screen.getByRole('button', { name: 'All accounts, choose account' }));
  await user.press(screen.getByRole('button', { name: /^Cash/ }));
  expect(await cashCard.findByText('−৳65.00 since 1 Nov')).toBeOnTheScreen();
  await waitFor(() => expect(view.client.isFetching()).toBe(0));

  await act(async () => {
    await addExpense(cash, 700, now);
  });
  await waitFor(() => expect(view.client.isFetching()).toBe(0));
  expect(all.getByRole('button', { name: /^Spent ৳65\.00\./ })).toBeOnTheScreen();

  await user.press(screen.getByRole('button', { name: 'Cash, choose account' }));
  await user.press(screen.getByRole('button', { name: 'All accounts' }));
  expect(await all.findByRole('button', { name: /^Spent ৳72\.00\./ })).toBeOnTheScreen();

  await user.press(all.getByRole('button', { name: 'Period, November' }));
  await user.press(screen.getByRole('radio', { name: 'Last 90 days' }));
  await all.findByText('Spent ৳72.00');
  await waitFor(() => expect(view.client.isFetching()).toBe(0));

  await user.press(screen.getByRole('button', { name: 'All accounts, choose account' }));
  await user.press(screen.getByRole('button', { name: /^Cash/ }));
  await waitFor(() => expect(view.client.isFetching()).toBe(0));

  await act(async () => {
    await addExpense(cash, 800, now);
  });
  await waitFor(() => expect(view.client.isFetching()).toBe(0));
  expect(all.getByText('Spent ৳72.00')).toBeOnTheScreen();

  await user.press(screen.getByRole('button', { name: 'Cash, choose account' }));
  await user.press(screen.getByRole('button', { name: 'All accounts' }));
  expect(await all.findByText('Spent ৳80.00')).toBeOnTheScreen();
});
