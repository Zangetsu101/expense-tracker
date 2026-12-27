import { useState } from 'react';
import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
  userEvent,
  waitFor,
  within,
} from '@testing-library/react-native';
import { router } from 'expo-router';
import {
  AccessibilityInfo,
  SectionList,
  StyleSheet,
  View,
  Pressable,
  Text,
  type ViewProps,
} from 'react-native';
import {
  QueryClientProvider,
  QueryErrorResetBoundary,
  notifyManager,
  type QueryClient,
} from '@tanstack/react-query';
import { database } from '@/lib/database';
import { createQueryClient } from '@/lib/query-client';
import { replaceTransactionTags } from '@/lib/tag-store';
import { loadEditableTransaction, saveTransactionEdit } from '@/lib/transaction-edit';
import { addCategory, addExpense, liquid, replaceAccounts } from '@/test/app-data';
import { required } from '@/test/required';
import { failQueries, holdQueries } from '@/test/expo-sqlite-stand-in';
import { freshDatabase } from '@/test/fresh-database';
import { homeReadTables } from '@/test/home-read-tables';
import type { DeckAccount } from './deck.ts';
import type { ListScope } from './list.ts';
import { HomeActivity } from './home-activity.tsx';
import { homeListQuery } from './queries.ts';
import type { PeriodSetting } from './period.ts';

jest.mock('expo-sqlite', () => jest.requireActual('@/test/expo-sqlite-stand-in'));
// The mock of Reanimated makes a new shared value on each render. This one stays and renders on
// a change, so that `shift` always gives the place of the row now. A delay uses `setTimeout`.
jest.mock('react-native-reanimated', () => {
  const { useState: useMockState } = jest.requireActual('react');
  return {
    ...jest.requireActual('react-native-reanimated/mock'),
    withDelay: (delay: number, to: number) => ({ delay, to }),
    useSharedValue: (init: number) => {
      const [, render] = useMockState(init);
      const [shared] = useMockState(() => {
        let value = init;
        let timer: ReturnType<typeof setTimeout>;
        return {
          get: () => value,
          set: (next: number | { delay: number; to: number }) => {
            clearTimeout(timer);
            if (typeof next !== 'number') {
              timer = setTimeout(() => shared.set(next.to), next.delay);
              return;
            }
            value = next;
            render(next);
          },
        };
      });
      return shared;
    },
  };
});
let mockFocused = true;
jest.mock('expo-router', () => {
  const { useEffect: useMockEffect } = jest.requireActual('react');
  return {
    router: { push: jest.fn() },
    useIsFocused: () => mockFocused,
    useFocusEffect: (effect: () => void) =>
      useMockEffect(() => (mockFocused ? effect() : undefined), [effect, mockFocused]),
  };
});
jest.mock('@react-native-google-signin/google-signin', () => ({
  GoogleSignin: {},
  statusCodes: {},
}));

/** Thursday 12 November 2026. */
const now = new Date(2026, 10, 12);
const daysAgo = (days: number) => new Date(2026, 10, 12 - days);
const diskError = Error('disk unavailable');

let cash: number;
let bank: number;
let accounts: DeckAccount[];
/** The id of the Expense in the Category "Lunch n", by n. */
let lunchIds: Map<number, number>;

/**
 * Adds a ৳5.00 Expense from Cash today, in a new Category "Lunch n". The list shows the
 * Category name, so each row is easy to find. Returns the id of the Expense.
 */
async function addLunch(
  n: number,
  {
    date = now,
    accountId = cash,
    amountMinor = 500,
    ...options
  }: {
    date?: Date;
    accountId?: number;
    amountMinor?: number;
    note?: string;
    excludeFromReport?: boolean;
  } = {},
) {
  const categoryId = await addCategory(`Lunch ${n}`, 'EXPENSE');
  const id = await addExpense(accountId, amountMinor, date, { categoryId, ...options });
  lunchIds.set(n, id);
  return id;
}

const onShowAccount = jest.fn();
const onAdd = jest.fn();
let client: QueryClient;
const allAccounts: ListScope = { face: 'pace', accountId: null };
const trend = (accountId: number): ListScope => ({ face: 'trend', accountId });
function ListContent({
  scope,
  header = <View />,
  onSelect = onShowAccount,
  setting = { range: 'month', monthStart: 1 },
}: {
  scope: ListScope;
  header?: React.ReactElement;
  onSelect?: (accountId: number) => void;
  setting?: PeriodSetting;
}) {
  return (
    <HomeActivity
      header={header}
      scope={scope}
      scopeName={accounts.find((account) => account.id === scope.accountId)?.name ?? 'All accounts'}
      setting={setting}
      now={now}
      accounts={accounts}
      onShowAccount={onSelect}
      onAdd={onAdd}
    />
  );
}
const list = (scope: ListScope, header = <View />) => (
  <QueryClientProvider client={client}>
    <QueryErrorResetBoundary>
      <ListContent scope={scope} header={header} />
    </QueryErrorResetBoundary>
  </QueryClientProvider>
);
function ControlledList({ initialScope }: { initialScope: ListScope }) {
  const [scope, setScope] = useState(initialScope);
  const [setting, setSetting] = useState<PeriodSetting>({ range: 'month', monthStart: 1 });
  const select = (accountId: number, reset: () => void) => {
    reset();
    onShowAccount(accountId);
    void client.prefetchInfiniteQuery(homeListQuery(trend(accountId), setting, now));
    setScope(trend(accountId));
  };
  return (
    <QueryClientProvider client={client}>
      <QueryErrorResetBoundary>
        {({ reset }) => (
          <ListContent
            scope={scope}
            setting={setting}
            onSelect={(accountId) => select(accountId, reset)}
            header={
              <View>
                {accounts.map((account) => (
                  <Pressable
                    key={account.id}
                    accessibilityRole="button"
                    accessibilityLabel={`Show ${account.name}`}
                    onPress={() => select(account.id, reset)}
                  >
                    <Text>{account.name}</Text>
                  </Pressable>
                ))}
                {(['month', 'week'] as const).map((range) => (
                  <Pressable
                    key={range}
                    accessibilityRole="button"
                    accessibilityLabel={`Show ${range}`}
                    onPress={() => {
                      reset();
                      const next = { ...setting, range };
                      void client.prefetchInfiniteQuery(homeListQuery(scope, next, now));
                      setSetting(next);
                    }}
                  >
                    <Text>{range}</Text>
                  </Pressable>
                ))}
              </View>
            }
          />
        )}
      </QueryErrorResetBoundary>
    </QueryClientProvider>
  );
}

/**
 * The list reports the cells in view after layout, which the test renderer does not do.
 * Each cell is the index of a row and the n of its "Lunch n" Category. A cell index counts the
 * header of each day too: cell 1 is the first row of the first day.
 */
async function reportInView(cells: [index: number, lunch: number][]) {
  const tokens = cells.map(([index, n]) => {
    const id = required(lunchIds.get(n));
    return { item: { kind: 'row', row: { id } }, key: String(id), index, isViewable: true };
  });
  await fireEvent(screen.getByText(`Lunch ${cells[0][1]}`), 'viewableItemsChanged', {
    viewableItems: tokens,
    changed: tokens,
  });
}
/** How far right of its place the row is: 0 in place, the screen width while it is hidden. */
const shift = (name: string) => shiftOf(screen.getByRole('button', { name }).parent);
/** The same for the header of a day. */
const dayShift = (day: string) => shiftOf(screen.getByText(day).parent?.parent);
const shiftOf = (frame: { props: ViewProps } | null | undefined) =>
  (StyleSheet.flatten(frame?.props.style)?.transform as [{ translateX: number }] | undefined)?.[0]
    .translateX;
const passSlideDelay = () => act(async () => jest.advanceTimersByTime(200));
const scrolled = () =>
  jest.mocked(SectionList.prototype.scrollToLocation).mock.calls.map(([to]) => to);
/** Refreshes the list, as the app does after a write. */
const refresh = () => act(async () => client.invalidateQueries());

// Query updates then land inside the `act` of the step that caused them.
beforeAll(() => notifyManager.setScheduler(queueMicrotask));
afterAll(() => notifyManager.setScheduler((callback) => setTimeout(callback, 0)));
beforeEach(async () => {
  // A write rejects a date after today. The fake clock runs on, so waits still end.
  jest.useFakeTimers({ now, advanceTimers: true });
  mockFocused = true;
  jest.spyOn(AccessibilityInfo, 'isReduceMotionEnabled').mockResolvedValue(true);
  jest.spyOn(SectionList.prototype, 'scrollToLocation').mockImplementation(() => {});
  await freshDatabase();
  [cash, bank] = await replaceAccounts(liquid('Cash', '0', 'BDT'), liquid('Bank', '0', 'BDT'));
  const account = (id: number, name: string): DeckAccount => ({
    id,
    name,
    currencyCode: 'BDT',
    isFavorite: id === cash ? 1 : 0,
    archived: false,
    balanceMinor: 0,
    lastUsedDay: null,
    kind: 'LIQUID',
  });
  accounts = [account(cash, 'Cash'), account(bank, 'Bank')];
  lunchIds = new Map();
  client = createQueryClient();
  client.setDefaultOptions({
    queries: { ...client.getDefaultOptions().queries, gcTime: Infinity },
  });
});
afterEach(async () => {
  await cleanup();
  jest.useRealTimers();
  // The clear cancels a read that is still pending. React then gets a result for the
  // suspended list, and that must occur inside `act`.
  await act(async () => client.clear());
  jest.restoreAllMocks();
});

test('the list ends with the next older period and adds it below a divider', async () => {
  await addLunch(1);
  await addLunch(2, { date: daysAgo(20) });
  await render(list(allAccounts));
  const user = userEvent.setup();
  expect(await screen.findByText('Start of November.')).toBeOnTheScreen();
  const stop = failQueries(Error('unavailable'));
  await user.press(screen.getByRole('button', { name: 'Show October' }));
  expect(await screen.findByText('Couldn’t load October')).toBeOnTheScreen();
  expect(screen.queryByText('Couldn’t refresh account activity')).not.toBeOnTheScreen();
  expect(screen.getByText('Lunch 1')).toBeOnTheScreen();
  stop();
  await user.press(screen.getByRole('button', { name: 'Retry' }));
  expect(await screen.findByText('Lunch 2')).toBeOnTheScreen();
  expect(screen.getByText('October')).toBeOnTheScreen();
  expect(screen.getByText('No earlier transactions')).toBeOnTheScreen();
  expect(screen.queryByRole('button', { name: 'Show October' })).not.toBeOnTheScreen();
});

test('the button becomes a spinner while the older period loads', async () => {
  await addLunch(1);
  await addLunch(2, { date: daysAgo(20) });
  await render(list(allAccounts));
  const user = userEvent.setup();
  const button = await screen.findByRole('button', { name: 'Show October' });
  const read = holdQueries();
  await user.press(button);
  expect(screen.queryByRole('button', { name: 'Show October' })).not.toBeOnTheScreen();
  expect(screen.getByLabelText('Loading')).toBeOnTheScreen();
  await act(async () => read.release());
  expect(await screen.findByText('Lunch 2')).toBeOnTheScreen();
});

test('a return to an Account keeps its loaded periods', async () => {
  await addLunch(1);
  await addLunch(2, { date: daysAgo(20) });
  await addLunch(3, { accountId: bank });
  await render(<ControlledList initialScope={trend(cash)} />);
  const user = userEvent.setup();
  await user.press(await screen.findByRole('button', { name: 'Show October' }));
  expect(await screen.findByText('Lunch 2')).toBeOnTheScreen();
  await user.press(screen.getByRole('button', { name: 'Show Bank' }));
  expect(await screen.findByText('Lunch 3')).toBeOnTheScreen();
  await user.press(screen.getByRole('button', { name: 'Show Cash' }));
  expect(await screen.findByText('Lunch 1')).toBeOnTheScreen();
  expect(screen.getByText('Lunch 2')).toBeOnTheScreen();
  expect(screen.queryByRole('button', { name: 'Show October' })).not.toBeOnTheScreen();
});

test('returning to a range keeps its loaded older periods', async () => {
  await addLunch(1);
  await addLunch(2, { date: daysAgo(20) });
  await render(<ControlledList initialScope={trend(cash)} />);
  const user = userEvent.setup();
  await user.press(await screen.findByRole('button', { name: 'Show October' }));
  await screen.findByText('Lunch 2');
  await user.press(screen.getByRole('button', { name: 'Show week' }));
  expect(await screen.findByText('Start of Week of 7 Nov.')).toBeOnTheScreen();
  expect(screen.getByText('Lunch 1')).toBeOnTheScreen();
  expect(screen.queryByText('Lunch 2')).not.toBeOnTheScreen();
  await user.press(screen.getByRole('button', { name: 'Show month' }));
  expect(await screen.findByText('Lunch 2')).toBeOnTheScreen();
});

test('All accounts with no Transactions offers Quick add and hides search', async () => {
  const view = await render(list(allAccounts));
  expect(await screen.findByText('No transactions yet')).toBeOnTheScreen();
  expect(screen.queryByRole('search')).not.toBeOnTheScreen();
  expect(screen.queryByText('No transactions in November yet.')).not.toBeOnTheScreen();
  await view.rerender(list(trend(bank)));
  expect(await screen.findByText('No transactions in Bank yet')).toBeOnTheScreen();
  await userEvent.setup().press(screen.getByRole('button', { name: 'Add a transaction' }));
  expect(onAdd).toHaveBeenCalledTimes(1);
});

test('search filters the range of the cards in place and can widen to all dates', async () => {
  await addLunch(1, { note: 'Lunch with Rahim' });
  await addLunch(2);
  await addLunch(3, { note: 'rahim last year', date: daysAgo(300) });
  await addLunch(4, { note: 'rahim in October', date: daysAgo(20) });
  await addLunch(5, { accountId: bank });
  const view = await render(list(allAccounts));
  const user = userEvent.setup();
  await user.press(await screen.findByRole('button', { name: 'Show October' }));
  await screen.findByText('rahim in October');
  const field = screen.getByRole('search', { name: 'Search November' });
  await user.type(field, 'zzzz');
  expect(await screen.findByText('No matches in November.')).toBeOnTheScreen();
  expect(screen.queryByText('Showing matches in November.')).not.toBeOnTheScreen();
  await user.clear(field);
  await user.type(field, 'rahim');
  expect(await screen.findByText('1 result')).toBeOnTheScreen();
  expect(screen.queryByText('Lunch 2')).not.toBeOnTheScreen();
  expect(screen.queryByText('rahim in October')).not.toBeOnTheScreen();
  expect(screen.getByText('Showing matches in November.')).toBeOnTheScreen();
  await user.press(screen.getByRole('button', { name: 'More filters' }));
  expect(router.push).toHaveBeenCalledWith({
    pathname: '/transactions',
    params: { query: 'rahim' },
  });
  await user.press(screen.getByRole('button', { name: 'Search all dates' }));
  expect(await screen.findByText('3 results')).toBeOnTheScreen();
  expect(screen.getByText('rahim last year')).toBeOnTheScreen();
  expect(screen.getByText('rahim in October')).toBeOnTheScreen();
  expect(screen.queryByText('Lunch 2')).not.toBeOnTheScreen();
  expect(screen.queryByRole('button', { name: 'Search all dates' })).not.toBeOnTheScreen();
  await user.press(screen.getByRole('button', { name: 'Clear search' }));
  expect(await screen.findByText('Lunch 2')).toBeOnTheScreen();
  await user.type(screen.getByRole('search'), 'rahim');
  await view.rerender(list(trend(bank)));
  expect(screen.getByRole('search')).toHaveDisplayValue('');
});

test('Home rows show their tags, and the search of the range matches tag names', async () => {
  const ramenId = await addLunch(1, { note: 'Ramen' });
  await replaceTransactionTags(await database(), ramenId, ['food', 'japan-trip', 'dinner']);
  await addLunch(2, { note: 'Bus' });
  await addLunch(3, { note: 'japan-trip notes' });
  await render(list(allAccounts));
  const user = userEvent.setup();
  const ramen = await screen.findByRole('button', { name: /^Ramen,/ });
  expect(within(ramen).getByText('#food')).toBeOnTheScreen();
  expect(within(ramen).getByText('+1')).toBeOnTheScreen();

  await user.type(screen.getByRole('search'), 'japan');
  expect(await screen.findByText('2 results')).toBeOnTheScreen();
  expect(
    within(screen.getByRole('button', { name: /^Ramen,/ })).getByText('#japan-trip'),
  ).toBeOnTheScreen();
  expect(screen.queryByRole('button', { name: /^Bus,/ })).not.toBeOnTheScreen();

  await user.clear(screen.getByRole('search'));
  await user.type(screen.getByRole('search'), '#japan');
  expect(await screen.findByText('1 result')).toBeOnTheScreen();
  expect(screen.queryByRole('button', { name: /^japan-trip notes,/ })).not.toBeOnTheScreen();
  await user.press(screen.getByRole('button', { name: 'More filters' }));
  expect(router.push).toHaveBeenCalledWith({
    pathname: '/transactions',
    params: { query: '#japan' },
  });
});

test('a new row on screen starts beyond the right edge and slides in when Home has focus', async () => {
  await addLunch(1);
  await render(list(allAccounts));
  await screen.findByText('Lunch 1');
  await reportInView([[1, 1]]);
  await act(() => addLunch(5));
  await refresh();
  await screen.findByText('Lunch 5');
  expect(screen.queryByText(/^Saved to/)).not.toBeOnTheScreen();
  expect(shift('Lunch 5, Cash, −৳5.00')).toBe(750);
  expect(shift('Lunch 1, Cash, −৳5.00')).toBe(0);
  await passSlideDelay();
  expect(shift('Lunch 5, Cash, −৳5.00')).toBe(0);
});

test('a new row on screen waits for focus, but not for the report that it is in view', async () => {
  await addLunch(1);
  const view = await render(list(allAccounts));
  await screen.findByText('Lunch 1');
  await reportInView([[1, 1]]);
  mockFocused = false;
  await act(() => addLunch(5));
  await refresh();
  await screen.findByText('Lunch 5');
  await passSlideDelay();
  expect(shift('Lunch 5, Cash, −৳5.00')).toBeGreaterThan(0);
  expect(shift('Lunch 1, Cash, −৳5.00')).toBe(0);
  expect(dayShift('Today · Thu')).toBe(0);
  mockFocused = true;
  await view.rerender(list(allAccounts));
  await passSlideDelay();
  expect(shift('Lunch 5, Cash, −৳5.00')).toBe(0);
});

test('a new row that waits for focus still shows when a second row is saved', async () => {
  await addLunch(1);
  const view = await render(list(allAccounts));
  await screen.findByText('Lunch 1');
  await reportInView([[1, 1]]);
  mockFocused = false;
  await act(() => addLunch(5));
  await refresh();
  await screen.findByText('Lunch 5');
  await act(() => addLunch(6));
  await refresh();
  await screen.findByText('Lunch 6');
  mockFocused = true;
  await view.rerender(list(allAccounts));
  await passSlideDelay();
  expect(shift('Lunch 5, Cash, −৳5.00')).toBe(0);
});

test('a new row that slid in stays in its place when Home loses focus', async () => {
  await addLunch(1);
  const view = await render(list(allAccounts));
  await screen.findByText('Lunch 1');
  await reportInView([[1, 1]]);
  await act(() => addLunch(5));
  await refresh();
  await screen.findByText('Lunch 5');
  await passSlideDelay();
  mockFocused = false;
  await view.rerender(list(allAccounts));
  expect(shift('Lunch 5, Cash, −৳5.00')).toBe(0);
});

test('a new row that slid in is in its place at once when a search ends', async () => {
  const user = userEvent.setup();
  await addLunch(1);
  await render(list(allAccounts));
  await screen.findByText('Lunch 1');
  await reportInView([[1, 1]]);
  await act(() => addLunch(5));
  await refresh();
  await screen.findByText('Lunch 5');
  await reportInView([[1, 5]]);
  await passSlideDelay();
  await user.type(screen.getByRole('search'), 'Lunch 1');
  await waitFor(() => expect(screen.queryByText('Lunch 5')).not.toBeOnTheScreen());
  await user.clear(screen.getByRole('search'));
  await screen.findByText('Lunch 5');
  expect(shift('Lunch 5, Cash, −৳5.00')).toBe(0);
});

test('only the header of the new day slides in with its row', async () => {
  await addLunch(1, { date: daysAgo(3) });
  await render(list(allAccounts));
  await screen.findByText('Lunch 1');
  await reportInView([[1, 1]]);
  await act(() => addLunch(5));
  await refresh();
  await screen.findByText('Lunch 5');
  expect(dayShift('Today · Thu')).toBe(750);
  expect(dayShift('9 Nov · Mon')).toBe(0);
  await passSlideDelay();
  expect(dayShift('Today · Thu')).toBe(0);
});

test('a row shows its new amount after an edit', async () => {
  const id = await addLunch(1);
  await render(list(allAccounts));
  await screen.findByRole('button', { name: 'Lunch 1, Cash, −৳5.00' });
  const original = required(await loadEditableTransaction(id));
  await act(() =>
    saveTransactionEdit(original, {
      amountMinor: 900,
      note: '',
      excludeFromReport: false,
      tagText: '',
    }),
  );
  await refresh();
  expect(await screen.findByRole('button', { name: 'Lunch 1, Cash, −৳9.00' })).toBeOnTheScreen();
});

test('a row reached via Show slides in only when it comes into view', async () => {
  await addLunch(1);
  await render(list(allAccounts));
  await screen.findByText('Lunch 1');
  await act(async () => {
    await addLunch(6, { date: daysAgo(3) });
  });
  await refresh();
  await userEvent.setup().press(screen.getByRole('button', { name: 'Show' }));
  expect(shift('Lunch 6, Cash, −৳5.00')).toBeGreaterThan(0);
  await reportInView([[3, 6]]);
  await passSlideDelay();
  expect(shift('Lunch 6, Cash, −৳5.00')).toBe(0);
});

test('a row reached via Show that never comes into view shows after a while', async () => {
  await addLunch(1);
  await render(list(allAccounts));
  await screen.findByText('Lunch 1');
  await act(() => addLunch(6, { date: daysAgo(3) }));
  await refresh();
  await userEvent.setup().press(screen.getByRole('button', { name: 'Show' }));
  expect(shift('Lunch 6, Cash, −৳5.00')).toBeGreaterThan(0);
  await act(async () => jest.advanceTimersByTime(4000));
  await passSlideDelay();
  expect(shift('Lunch 6, Cash, −৳5.00')).toBe(0);
});

test('a row saved off screen gets a snackbar, and Show scrolls to it', async () => {
  await addLunch(1);
  await render(list(allAccounts));
  await screen.findByText('Lunch 1');
  await act(() => addLunch(6, { date: daysAgo(3) }));
  await refresh();
  expect(screen.getByText('Saved to 9 Nov')).toBeOnTheScreen();
  await userEvent.setup().press(screen.getByRole('button', { name: 'Show' }));
  expect(scrolled()).toEqual([expect.objectContaining({ sectionIndex: 1, itemIndex: 0 })]);
  expect(screen.queryByText('Saved to 9 Nov')).not.toBeOnTheScreen();
});

test('a row saved to another Account offers to swipe to that Account', async () => {
  await addLunch(1);
  const view = await render(list(trend(cash)));
  await screen.findByText('Lunch 1');
  await act(() => addLunch(9, { accountId: bank }));
  expect(screen.getByText('Saved to Bank')).toBeOnTheScreen();
  await userEvent.setup().press(screen.getByRole('button', { name: 'Show' }));
  expect(onShowAccount).toHaveBeenCalledWith(bank);
  await view.rerender(list(trend(bank)));
  await screen.findByText('Lunch 9');
  expect(scrolled()).toEqual([expect.objectContaining({ sectionIndex: 0, itemIndex: 0 })]);
});

test('the only Account counts spending like All accounts but does not repeat its name', async () => {
  await addLunch(1, { note: 'with Rahim' });
  await addLunch(2, { excludeFromReport: true, amountMinor: 900 });
  await addLunch(3, { accountId: bank });
  const only: ListScope = { face: 'pace', accountId: cash };
  await render(list(only));
  expect(await screen.findByText('Spent ৳5.00')).toBeOnTheScreen();
  expect(screen.getByRole('button', { name: 'with Rahim, Lunch 1, −৳5.00' })).toBeOnTheScreen();
  expect(screen.getByRole('button', { name: 'Lunch 2, −৳9.00, Excluded' })).toBeOnTheScreen();
  expect(screen.queryByText('Lunch 3')).not.toBeOnTheScreen();
});

test('the only Account with no Transactions shows the first-run message', async () => {
  await render(list({ face: 'pace', accountId: cash }));
  expect(await screen.findByText('No transactions yet')).toBeOnTheScreen();
});

test('the first row in an empty list shows without a snackbar', async () => {
  await render(list(trend(bank)));
  await screen.findByText('No transactions in Bank yet');
  await act(() => addLunch(5, { accountId: bank }));
  await refresh();
  expect(await screen.findByText('Lunch 5')).toBeOnTheScreen();
  expect(screen.queryByText(/^Saved to/)).not.toBeOnTheScreen();
});

test('Show for an older date loads periods until the row is in the list', async () => {
  await addLunch(1);
  await addLunch(2, { date: daysAgo(21) });
  await addLunch(8, { date: daysAgo(60) });
  await render(list(allAccounts));
  await screen.findByText('Lunch 1');
  await act(() => addLunch(7, { date: daysAgo(20) }));
  await userEvent.setup().press(screen.getByRole('button', { name: 'Show' }));
  expect(await screen.findByText('Lunch 7')).toBeOnTheScreen();
  expect(dayShift('23 Oct · Fri')).toBeGreaterThan(0);
  expect(dayShift('22 Oct · Thu')).toBe(0);
  expect(scrolled()).toEqual([expect.objectContaining({ sectionIndex: 2, itemIndex: 0 })]);
});

test('a scroll to a row that is not rendered yet scrolls near it and tries once more', async () => {
  await addLunch(1);
  await render(list(allAccounts));
  await screen.findByText('Lunch 1');
  await act(() => addLunch(6, { date: daysAgo(3) }));
  await refresh();
  jest.useFakeTimers({ now });
  await userEvent
    .setup({ advanceTimers: jest.advanceTimersByTime })
    .press(screen.getByRole('button', { name: 'Show' }));
  await fireEvent(screen.getByText('Lunch 1'), 'scrollToIndexFailed', {
    index: 3,
    highestMeasuredFrameIndex: 1,
    averageItemLength: 68,
  });
  await act(async () => jest.advanceTimersByTime(100));
  const tries = [expect.objectContaining({ sectionIndex: 1, itemIndex: 0 })];
  expect(scrolled()).toEqual([...tries, ...tries]);
});

test('a failed refresh keeps rows and offers a local retry', async () => {
  await addLunch(1);
  await render(list(allAccounts));
  await screen.findByText('Lunch 1');
  const stop = failQueries(diskError);
  await refresh();
  expect(await screen.findByText('Couldn’t refresh account activity')).toBeOnTheScreen();
  expect(screen.getByRole('button', { name: 'Lunch 1, Cash, −৳5.00' })).toBeOnTheScreen();
  stop();
  await act(() => addLunch(2));
  await userEvent.setup().press(screen.getByRole('button', { name: 'Retry refresh' }));
  expect(await screen.findByText('Lunch 2')).toBeOnTheScreen();
  expect(screen.queryByText('Couldn’t refresh account activity')).not.toBeOnTheScreen();
});

test('the deck and search stay usable while the first period loads', async () => {
  await addLunch(1, { note: 'with Rahim' });
  await addLunch(2);
  const read = holdQueries();
  const openDeck = jest.fn();
  await render(
    list(
      allAccounts,
      <Pressable accessibilityRole="button" onPress={openDeck}>
        <Text>Account deck</Text>
      </Pressable>,
    ),
  );
  expect(screen.getByLabelText('Loading activity')).toBeOnTheScreen();
  const user = userEvent.setup();
  await user.press(screen.getByRole('button', { name: 'Account deck' }));
  expect(openDeck).toHaveBeenCalledTimes(1);
  await user.type(screen.getByRole('search', { name: 'Search November' }), 'rahim');
  await act(async () => read.release());
  expect(await screen.findByText('1 result')).toBeOnTheScreen();
  expect(screen.getByRole('search')).toHaveDisplayValue('rahim');
  expect(screen.queryByText('Lunch 2')).not.toBeOnTheScreen();
});

test('an account change hides old rows from actions until its period arrives', async () => {
  const user = userEvent.setup();
  await addLunch(1);
  await addLunch(3, { accountId: bank });
  await render(<ControlledList initialScope={trend(cash)} />);
  await screen.findByText('Lunch 1');
  const read = holdQueries();
  await user.press(screen.getByRole('button', { name: 'Show Bank' }));
  expect(screen.queryByLabelText('Loading activity')).not.toBeOnTheScreen();
  expect(screen.queryByRole('button', { name: 'Lunch 1, −৳5.00' })).not.toBeOnTheScreen();
  expect(
    screen.getByRole('button', { name: 'Lunch 1, −৳5.00', includeHiddenElements: true }),
  ).toBeDisabled();
  await act(async () => read.release());
  expect(await screen.findByRole('button', { name: 'Lunch 3, −৳5.00' })).toBeEnabled();
  expect(screen.queryByText('Lunch 1')).not.toBeOnTheScreen();
});

test('initial failure retries locally and preserves the search text', async () => {
  await addLunch(1);
  const stop = failQueries(diskError);
  await render(<ControlledList initialScope={trend(cash)} />);
  await screen.findByText('Couldn’t load account activity');
  stop();
  const user = userEvent.setup();
  await user.type(screen.getByRole('search'), 'lunch');
  await user.press(screen.getByRole('button', { name: 'Retry' }));
  expect(await screen.findByText('Lunch 1')).toBeOnTheScreen();
  expect(screen.getByRole('search')).toHaveDisplayValue('lunch');
});

test('returning to an Account whose first read failed tries it again', async () => {
  await addLunch(1);
  await addLunch(2, { accountId: bank });
  const stop = failQueries(diskError);
  await render(<ControlledList initialScope={trend(cash)} />);
  await screen.findByText('Couldn’t load account activity');
  stop();
  const user = userEvent.setup();
  await user.press(screen.getByRole('button', { name: 'Show Bank' }));
  await screen.findByText('Lunch 2');
  await user.press(screen.getByRole('button', { name: 'Show Cash' }));
  expect(await screen.findByText('Lunch 1')).toBeOnTheScreen();
});

test('Show retains its saved-row target through an Account load failure and retry', async () => {
  const user = userEvent.setup();
  await addLunch(1);
  await render(<ControlledList initialScope={trend(cash)} />);
  await screen.findByText('Lunch 1');
  await act(() => addLunch(9, { accountId: bank }));
  const stop = failQueries(diskError);
  await user.press(screen.getByRole('button', { name: 'Show' }));
  await screen.findByText('Couldn’t load account activity');
  stop();
  await user.press(screen.getByRole('button', { name: 'Retry' }));
  await screen.findByText('Lunch 9');
  expect(scrolled()).toEqual([expect.objectContaining({ sectionIndex: 0, itemIndex: 0 })]);
  await reportInView([[1, 9]]);
  await passSlideDelay();
  expect(shift('Lunch 9, −৳5.00')).toBe(0);
});

test('a late period read cannot replace the Account selected afterward', async () => {
  const user = userEvent.setup();
  await addLunch(1);
  await addLunch(2, { accountId: bank });
  await render(<ControlledList initialScope={trend(cash)} />);
  await screen.findByText('Lunch 1');
  const read = holdQueries();
  await user.press(screen.getByRole('button', { name: 'Show Bank' }));
  await user.press(screen.getByRole('button', { name: 'Show Cash' }));
  expect(await screen.findByRole('button', { name: 'Lunch 1, −৳5.00' })).toBeEnabled();
  await act(async () => read.release());
  expect(screen.getByRole('button', { name: 'Lunch 1, −৳5.00' })).toBeEnabled();
  expect(screen.queryByText('Lunch 2')).not.toBeOnTheScreen();
});

/** Saves to Bank, then shows Bank with Show. Call it while the list of Cash cannot load. */
async function showSaveToBank(unblock: () => void) {
  await act(() => addLunch(9, { accountId: bank }));
  expect(await screen.findByText('Saved to Bank')).toBeOnTheScreen();
  await act(async () => unblock());
  await userEvent.setup().press(screen.getByRole('button', { name: 'Show' }));
  expect(await screen.findByText('Lunch 9')).toBeOnTheScreen();
  expect(scrolled()).toEqual([expect.objectContaining({ sectionIndex: 0, itemIndex: 0 })]);
}

test('a save while the list is pending still offers Show and navigates to its Account', async () => {
  const read = holdQueries(homeReadTables.list);
  await render(<ControlledList initialScope={trend(cash)} />);
  expect(screen.getByLabelText('Loading activity')).toBeOnTheScreen();
  await showSaveToBank(read.release);
});

test('a save while the list is failed still offers Show and navigates to its Account', async () => {
  const stop = failQueries(diskError, homeReadTables.list);
  await render(<ControlledList initialScope={trend(cash)} />);
  await screen.findByText('Couldn’t load account activity');
  await showSaveToBank(stop);
});

test('an Account change keeps the old list with its search until the new period arrives', async () => {
  const user = userEvent.setup();
  await addLunch(1, { note: 'with Rahim' });
  await addLunch(2);
  await addLunch(3, { accountId: bank });
  await render(<ControlledList initialScope={trend(cash)} />);
  await user.type(await screen.findByRole('search'), 'rahim');
  expect(await screen.findByText('1 result')).toBeOnTheScreen();
  const read = holdQueries();
  await user.press(screen.getByRole('button', { name: 'Show Bank' }));
  expect(screen.getByRole('search')).toHaveDisplayValue('');
  expect(screen.getByText('1 result')).toBeOnTheScreen();
  expect(screen.queryByText('Lunch 2')).not.toBeOnTheScreen();
  await act(async () => read.release());
  expect(await screen.findByText('Lunch 3')).toBeOnTheScreen();
  expect(screen.queryByText('1 result')).not.toBeOnTheScreen();
});
