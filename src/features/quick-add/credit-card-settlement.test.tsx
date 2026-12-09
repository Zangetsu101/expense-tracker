import { act, cleanup, screen, userEvent, waitFor, within } from '@testing-library/react-native';
import { notifyManager } from '@tanstack/react-query';
import { AccessibilityInfo } from 'react-native';
import { router } from 'expo-router';
import { notifyDataChanged } from '@/lib/data-changes';
import { dateFromEpochDay, epochDay, setFavoriteAccount } from '@/lib/database';
import { saveDisplayRate } from '@/lib/display-rate-store';
import { addQuickTransaction } from '@/lib/quick-add-tags';
import { addTransfer, loadTransfer } from '@/lib/transfers';
import { addAccounts, addCategory, liquid, recordAddedIds, replaceAccounts } from '@/test/app-data';
import { failQueries, holdQueries } from '@/test/expo-sqlite-stand-in';
import { freshDatabase } from '@/test/fresh-database';
import { renderWithQueries } from '@/test/render-with-queries';
import QuickAdd from './screen';

let mockParams: { mode?: string; accountId?: string; toId?: string; amountMinor?: string } = {};

jest.mock('expo-sqlite', () => jest.requireActual('@/test/expo-sqlite-stand-in'));
jest.mock('expo-router', () => ({
  router: { back: jest.fn() },
  Stack: { Screen: () => null },
  useLocalSearchParams: () => mockParams,
}));
jest.mock('expo-router/react-navigation', () => ({
  useHeaderHeight: () => 0,
  useNavigation: () => ({ dispatch: jest.fn() }),
  usePreventRemove: () => {},
}));
jest.mock('react-native-safe-area-context', () => ({ useSafeAreaInsets: () => ({ bottom: 0 }) }));
jest.mock('@expo/ui/community/datetime-picker', () => {
  const { Pressable, Text } = jest.requireActual<typeof import('react-native')>('react-native');
  return function MockDatePicker({
    onValueChange,
  }: {
    onValueChange: (event: unknown, date: Date) => void;
  }) {
    return (
      <Pressable
        accessibilityRole="button"
        accessibilityLabel="Choose 1 January 2020"
        onPress={() => onValueChange({}, new Date(2020, 0, 1))}
      >
        <Text>1 January 2020</Text>
      </Pressable>
    );
  };
});
jest.mock('expo-symbols', () => ({ SymbolView: () => null }));
jest.mock('react-native-worklets', () => jest.requireActual('react-native-worklets/src/mock'));
jest.mock('react-native-reanimated', () => jest.requireActual('react-native-reanimated/mock'));

/** The time of each test: after the October statement of Visa, before its due day. */
const now = new Date(2026, 10, 1, 12);

let parent: number;
let visa: number;
let anotherBank: number;
let wise: number;
let added: ReturnType<typeof recordAddedIds> | undefined;

beforeAll(() => notifyManager.setScheduler(queueMicrotask));
afterAll(() => notifyManager.setScheduler((callback) => setTimeout(callback, 0)));
beforeEach(async () => {
  jest.useFakeTimers({ now });
  jest.spyOn(AccessibilityInfo, 'isReduceMotionEnabled').mockResolvedValue(true);
  await freshDatabase();
});
afterEach(async () => {
  await act(async () => {
    await cleanup();
  });
  added?.stop();
  added = undefined;
  jest.restoreAllMocks();
  jest.useRealTimers();
});

/**
 * Adds Parent, Visa and the given Accounts. Visa is paid from Parent, closes its statement on
 * day 20 and is due on day 5. It has a 7.00 Bill and 11.00 owed.
 */
async function addCard(parentCurrency: string, ...others: Parameters<typeof liquid>[]) {
  [parent] = await replaceAccounts(liquid('Parent', '0', parentCurrency));
  await setFavoriteAccount(parent);
  [visa] = await addAccounts({
    name: 'Visa',
    currencyCode: 'USD',
    openingBalance: '0',
    kind: 'CREDIT_CARD',
    card: { parentAccountId: parent, statementDay: 20, dueDay: 5 },
  });
  const otherIds = await addAccounts(...others.map((fields) => liquid(...fields)));
  const spend = await addCategory('Shopping', 'EXPENSE');
  for (const [amountMinor, date] of [
    [700, new Date(2026, 9, 10, 12)],
    [400, new Date(2026, 9, 25, 12)],
  ] as const)
    await addQuickTransaction(
      { type: 'EXPENSE', amountMinor, accountId: visa, categoryId: spend, date, note: null },
      '',
    );
  return otherIds;
}

/** Parent, Visa and Another bank, all in USD. */
async function sameCurrencyCard() {
  [anotherBank] = await addCard('USD', ['Another bank']);
}

/** Parent and Another bank in BDT, Visa and Wise in USD. 1 USD is 122 BDT. */
async function crossCurrencyCard() {
  [anotherBank, wise] = await addCard('BDT', ['Another bank', '0', 'BDT'], ['Wise', '0', 'USD']);
  await saveDisplayRate({ base: 'USD', quote: 'BDT', rate: 122 });
}

/** Opens the Settle action of Visa: a Transfer from Parent with the 7.00 Bill. */
async function openSettle() {
  mockParams = {
    mode: 'TRANSFER',
    accountId: String(parent),
    toId: String(visa),
    amountMinor: '700',
  };
  return open();
}

async function open() {
  const user = userEvent.setup();
  added = recordAddedIds();
  await act(async () => {
    await renderWithQueries(<QuickAdd />);
  });
  return user;
}

/** Opens Settle with cross-Currency Accounts, and waits until it can save. */
async function openCrossCurrencySettle() {
  await crossCurrencyCard();
  const user = await openSettle();
  await waitFor(() => expect(screen.getByRole('button', { name: 'Save transfer' })).toBeEnabled());
  return user;
}

/** Waits until the screen closes after a save, and reads the one saved Transfer. */
async function savedTransfer() {
  await waitFor(() => expect(router.back).toHaveBeenCalledTimes(1));
  expect(added?.ids).toHaveLength(1);
  return loadTransfer(added!.ids[0]);
}

const destination = () => within(screen.getByLabelText('Transfer destination'));

async function enter(user: ReturnType<typeof userEvent.setup>, field: string, digits: string) {
  await user.press(screen.getByRole('button', { name: field }));
  await user.press(screen.getByRole('button', { name: 'Clear calculation' }));
  for (const digit of digits) await user.press(screen.getByRole('button', { name: digit }));
  await user.press(screen.getByRole('button', { name: 'Done' }));
}

const expectAmount = (field: string, text: string) =>
  expect(screen.getByRole('button', { name: field })).toHaveAccessibilityValue({ text });

test('Settle prefills Transfer and offers bill or all owed, paid from another Account', async () => {
  await sameCurrencyCard();
  const user = await openSettle();
  expect(await screen.findByRole('radio', { name: 'Transfer' })).toBeChecked();
  expect(
    await screen.findByRole('button', { name: 'Visa, USD', selected: true }),
  ).toBeOnTheScreen();
  expectAmount('Amount', '7.00');
  await user.press(await screen.findByRole('button', { name: 'All owed · $11.00' }));
  await enter(user, 'Amount', '9');
  expectAmount('Amount', '9.00');
  await user.press(screen.getByRole('button', { name: 'All owed · $11.00' }));
  expectAmount('Amount', '11.00');
  await user.press(
    within(screen.getByLabelText('Source account')).getByRole('button', {
      name: 'Another bank, USD',
    }),
  );
  expect(destination().getByRole('button', { name: 'Visa, USD' })).toBeOnTheScreen();
  await user.press(screen.getByRole('button', { name: 'Save transfer' }));
  expect(await savedTransfer()).toMatchObject({
    amountMinor: 1100,
    receivedAmountMinor: null,
    fromAccountId: anotherBank,
    toAccountId: visa,
  });
});

test('bill loading leaves the draft usable and a late result respects the destination in view', async () => {
  await sameCurrencyCard();
  const bills = holdQueries({ table: 'legs' });
  const user = await openSettle();
  expect(await screen.findByLabelText('Loading card bills')).toBeOnTheScreen();
  await user.type(screen.getByLabelText('Note'), 'Keep my draft');
  await user.press(destination().getByRole('button', { name: 'Another bank, USD' }));
  await act(async () => bills.release());
  await waitFor(() => expect(screen.queryByLabelText('Loading card bills')).not.toBeOnTheScreen());
  expect(screen.queryByRole('button', { name: 'Bill · $7.00' })).not.toBeOnTheScreen();
  expect(
    destination().getByRole('button', { name: 'Another bank, USD', selected: true }),
  ).toBeOnTheScreen();
  expect(screen.getByLabelText('Note')).toHaveDisplayValue('Keep my draft');
  expectAmount('Amount', '7.00');
  await user.press(destination().getByRole('button', { name: 'Visa, USD' }));
  expect(await screen.findByRole('button', { name: 'Bill · $7.00' })).toBeOnTheScreen();
});

test('retrying failed bills preserves the transaction draft and Account choices', async () => {
  await sameCurrencyCard();
  const recover = failQueries(new Error('Read failed'), { table: 'legs' });
  const user = await openSettle();
  expect(await screen.findByText('Could not load card bills.')).toBeOnTheScreen();
  await user.type(screen.getByLabelText('Note'), 'Keep through retry');
  recover();
  await user.press(screen.getByRole('button', { name: 'Retry card bills' }));
  expect(await screen.findByRole('button', { name: 'Bill · $7.00' })).toBeOnTheScreen();
  expect(screen.getByLabelText('Note')).toHaveDisplayValue('Keep through retry');
  expectAmount('Amount', '7.00');
  expect(
    destination().getByRole('button', { name: 'Visa, USD', selected: true }),
  ).toBeOnTheScreen();
});

test('a failed bill refresh keeps the cached choices and draft visible', async () => {
  await sameCurrencyCard();
  const user = await openSettle();
  await screen.findByRole('button', { name: 'Bill · $7.00' });
  await user.type(screen.getByLabelText('Note'), 'Keep through refresh');
  failQueries(new Error('Refresh failed'), { table: 'legs' });
  await act(async () => notifyDataChanged());
  expect(await screen.findByText('Could not load card bills.')).toBeOnTheScreen();
  expect(screen.getByRole('button', { name: 'Bill · $7.00' })).toBeOnTheScreen();
  expect(screen.getByLabelText('Note')).toHaveDisplayValue('Keep through refresh');
});

test('a cross-Currency Settle starts with a typed received Bill, and rate edits change pays', async () => {
  const user = await openCrossCurrencySettle();
  expectAmount('Visa receives', '7.00');
  expectAmount('Parent pays', '854.00');
  await enter(user, 'Rate', '125');
  expectAmount('Parent pays', '875.00');
  await user.press(screen.getByRole('button', { name: 'All owed · $11.00' }));
  expectAmount('Visa receives', '11.00');
  await user.press(screen.getByRole('button', { name: 'Save transfer' }));
  expect(await savedTransfer()).toMatchObject({
    amountMinor: 137500,
    receivedAmountMinor: 1100,
    fromAccountId: parent,
    toAccountId: visa,
  });
});

test('leaving Transfer mode keeps the amount paid in the single amount field', async () => {
  const user = await openCrossCurrencySettle();
  await user.press(screen.getByRole('radio', { name: 'Expense' }));
  expectAmount('Amount', '854.00');
  await enter(user, 'Amount', '9');
  await user.press(screen.getByRole('radio', { name: 'Transfer' }));
  await waitFor(() => expect(screen.getByRole('button', { name: 'Save transfer' })).toBeEnabled());
  expectAmount('Parent pays', '9.00');
  expectAmount('Visa receives', '0.07');
});

test('two typed amounts update the rate; changing source preserves receives and destination discards it', async () => {
  const user = await openCrossCurrencySettle();
  await enter(user, 'Parent pays', '700');
  expectAmount('Visa receives', '7.00');
  expect(screen.getByText('100.00')).toBeOnTheScreen();
  await enter(user, 'Visa receives', '10');
  expectAmount('Parent pays', '700.00');
  expect(screen.getByText('70.00')).toBeOnTheScreen();
  await user.press(
    within(screen.getByLabelText('Source account')).getByRole('button', {
      name: 'Another bank, BDT',
    }),
  );
  expectAmount('Visa receives', '10.00');
  await enter(user, 'Visa receives', '20');
  expectAmount('Another bank pays', '700.00');
  await user.press(destination().getByRole('button', { name: 'Wise, USD' }));
  expectAmount('Wise receives', '5.74');
  await user.press(screen.getByRole('button', { name: 'Save transfer' }));
  expect(await savedTransfer()).toMatchObject({
    fromAccountId: anotherBank,
    toAccountId: wise,
    amountMinor: 70000,
    receivedAmountMinor: 574,
  });
});

test('without a first rate a Settle cannot save until both amounts exist, and shows no historical hint', async () => {
  await addCard('BDT');
  const user = await openSettle();
  await waitFor(() => expect(screen.getByRole('button', { name: 'Parent pays' })).toBeEnabled());
  expect(screen.getByRole('button', { name: 'Save transfer' })).toBeDisabled();
  expect(screen.queryByText(/from \d/)).not.toBeOnTheScreen();
  await enter(user, 'Parent pays', '854');
  expect(screen.getByRole('button', { name: 'Save transfer' })).toBeEnabled();
  expect(screen.getByText('122.00')).toBeOnTheScreen();
});

test('a new Transfer keeps the entered amount and saves date and tags with a destination in another Currency', async () => {
  await addCard('BDT');
  await saveDisplayRate({ base: 'USD', quote: 'BDT', rate: 122 });
  mockParams = { accountId: String(parent) };
  const user = await open();
  await screen.findByRole('button', { name: 'Parent, BDT, favorite' });
  await enter(user, 'Amount', '854');
  await user.press(screen.getByRole('radio', { name: 'Transfer' }));
  await user.press(destination().getByRole('button', { name: 'Visa, USD' }));
  await waitFor(() => expect(screen.getByRole('button', { name: 'Save transfer' })).toBeEnabled());
  expectAmount('Visa receives', '7.00');
  await user.type(screen.getByLabelText('Tags, separated by commas'), 'move');
  await user.type(screen.getByLabelText('Note'), 'My transfer');
  await user.press(screen.getByRole('button', { name: 'Choose date…' }));
  await user.press(screen.getByRole('button', { name: 'Choose 1 January 2020' }));
  await user.press(screen.getByRole('button', { name: 'Save transfer' }));
  expect(await savedTransfer()).toMatchObject({
    amountMinor: 85400,
    receivedAmountMinor: 700,
    fromAccountId: parent,
    toAccountId: visa,
    note: 'My transfer',
    tags: [{ name: 'move' }],
    date: epochDay(new Date(2020, 0, 1)),
  });
});

test('a historical first rate shows its date and an open draft keeps its amounts and direction through refresh', async () => {
  [anotherBank, wise] = await addCard('BDT', ['Another bank', '0', 'BDT'], ['Wise', '0', 'USD']);
  // The last Transfer between the Currencies paid 121.40 BDT for 1.00 USD.
  await addTransfer({
    amountMinor: 12140,
    receivedAmountMinor: 100,
    fromAccountId: parent,
    toAccountId: wise,
    note: null,
    date: dateFromEpochDay(20000),
  });
  const user = await openSettle();
  await waitFor(() => expect(screen.getByRole('button', { name: 'Save transfer' })).toBeEnabled());
  // Day 20000 is 4 October 2024. The hint uses the order of day and month of the locale.
  expect(screen.getByText(/^\(from (Oct 4|4 Oct)\)$/)).toBeOnTheScreen();
  expect(screen.getByText('1 USD =')).toBeOnTheScreen();
  await enter(user, 'Parent pays', '840');
  expect(screen.getByText('120.00')).toBeOnTheScreen();
  // A display rate in the other direction now comes before the last Transfer.
  await act(() => saveDisplayRate({ base: 'BDT', quote: 'USD', rate: 0.01 }));
  await waitFor(() => expect(screen.queryByText(/\(from /)).not.toBeOnTheScreen());
  expectAmount('Parent pays', '840.00');
  expectAmount('Visa receives', '7.00');
  expect(screen.getByText('120.00')).toBeOnTheScreen();
  expect(screen.getByText('1 USD =')).toBeOnTheScreen();
});

test('after changing destination a rate edit keeps the calculated received amount', async () => {
  const user = await openCrossCurrencySettle();
  await user.press(destination().getByRole('button', { name: 'Wise, USD' }));
  await enter(user, 'Rate', '125');
  expectAmount('Wise receives', '7.00');
  expectAmount('Parent pays', '875.00');
});
