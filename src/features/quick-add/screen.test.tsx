import {
  act,
  cleanup,
  fireEvent,
  screen,
  userEvent,
  waitFor,
  within,
} from '@testing-library/react-native';
import { notifyManager } from '@tanstack/react-query';
import { AccessibilityInfo, Alert, BackHandler, Keyboard } from 'react-native';
import { router } from 'expo-router';
import { usePreventRemove } from 'expo-router/react-navigation';
import { archiveAccount, updateAccount, type AccountInput } from '@/lib/accounts';
import { updateCategory } from '@/lib/categories';
import { notifyDataChanged } from '@/lib/data-changes';
import { dateFromEpochDay, epochDay, setFavoriteAccount } from '@/lib/database';
import { createPerson, listLendingEntries, listPeople, loadLendingEntry } from '@/lib/lending';
import { addQuickTransaction } from '@/lib/quick-add-tags';
import { loadEditableTransaction } from '@/lib/transaction-edit';
import {
  addAccounts,
  addCategory,
  addedId,
  creditCard,
  investment,
  liquid,
  recordAddedIds,
  replaceAccounts,
} from '@/test/app-data';
import { failQueries, holdQueries } from '@/test/expo-sqlite-stand-in';
import { freshDatabase } from '@/test/fresh-database';
import { renderWithQueries } from '@/test/render-with-queries';
import QuickAdd from './screen';

let mockParams: {
  personId?: string;
  action?: string;
  currency?: string;
  mode?: string;
  accountId?: string;
  toId?: string;
  amountMinor?: string;
} = {};

jest.mock('expo-sqlite', () => jest.requireActual('@/test/expo-sqlite-stand-in'));
jest.mock('expo-router', () => ({
  router: { back: jest.fn() },
  Stack: {
    Screen: ({
      options,
    }: {
      options: { headerTitleAlign?: string; headerLeft?: () => React.ReactNode };
    }) => (options.headerTitleAlign ? options.headerLeft?.() : null),
  },
  useLocalSearchParams: () => mockParams,
}));
jest.mock('expo-router/react-navigation', () => ({
  useHeaderHeight: () => 0,
  usePreventRemove: jest.fn(),
}));
jest.mock('react-native-safe-area-context', () => ({
  useSafeAreaInsets: () => ({ bottom: 0 }),
  SafeAreaView: jest.requireActual<typeof import('react-native')>('react-native').View,
}));
jest.mock('expo-symbols', () => ({ SymbolView: () => null }));
jest.mock('react-native-worklets', () => jest.requireActual('react-native-worklets/src/mock'));
jest.mock('react-native-reanimated', () => jest.requireActual('react-native-reanimated/mock'));

/** The time of each test. Past Transactions are dated relative to it. */
const now = new Date(2026, 10, 25, 12);
const today = epochDay(now);

let cash: number;
let bank: number;
let food: number;
let travel: number;
let salary: number;
let added: ReturnType<typeof recordAddedIds> | undefined;

beforeAll(() => notifyManager.setScheduler(queueMicrotask));
afterAll(() => notifyManager.setScheduler((callback) => setTimeout(callback, 0)));
beforeEach(async () => {
  jest.useFakeTimers({ now });
  jest.spyOn(AccessibilityInfo, 'isReduceMotionEnabled').mockResolvedValue(true);
  jest.spyOn(Alert, 'alert').mockImplementation(() => {});
  await freshDatabase();
  [cash, bank] = await replaceAccountsWithFavorite(liquid('Cash'), liquid('Bank'));
  food = await addCategory('Food', 'EXPENSE');
  travel = await addCategory('Travel', 'EXPENSE');
  salary = await addCategory('Salary', 'INCOME');
  mockParams = { accountId: String(cash) };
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

/** Replaces the Accounts, makes the first one the favorite, and returns the ids. */
async function replaceAccountsWithFavorite(...inputs: AccountInput[]) {
  const ids = await replaceAccounts(...inputs);
  await setFavoriteAccount(ids[0]);
  return ids;
}

type Past = {
  categoryId: number;
  amountMinor: number;
  accountId?: number;
  type?: 'EXPENSE' | 'INCOME';
  day?: number;
  note?: string | null;
};

/** Saves past Transactions, from Cash and dated today unless the row says otherwise. */
async function addHistory(...rows: Past[]) {
  for (const { type = 'EXPENSE', accountId = cash, day = today, note = null, ...row } of rows)
    await addQuickTransaction({ type, accountId, date: dateFromEpochDay(day), note, ...row }, '');
}

const button = (name: string | RegExp) => screen.getByRole('button', { name });
async function open() {
  const user = userEvent.setup();
  added = recordAddedIds();
  await act(async () => {
    await renderWithQueries(<QuickAdd />);
  });
  const press = (name: string) => user.press(button(name));
  const mode = (name: string) => user.press(screen.getByRole('radio', { name }));
  const type = (label: string, value: string) => user.type(screen.getByLabelText(label), value);
  const amount = async (keys: string[], done = true) => {
    await press('Amount');
    await press('Clear calculation');
    for (const key of keys) await press(key);
    if (done) await press('Done');
  };
  return { user, press, mode, type, amount };
}

/** Waits until the screen closes after a save, and returns the id of the one saved Transaction. */
async function savedId() {
  await waitFor(() => expect(router.back).toHaveBeenCalledTimes(1));
  expect(added?.ids).toHaveLength(1);
  return added!.ids[0];
}

const savedTransaction = async () => loadEditableTransaction(await savedId());

/** Reads the id of the person with this name through the app. */
const personId = async (name: string) => (await listPeople()).find((p) => p.name === name)?.id;

/** Checks the names of the amount suggestion cards, best first. */
function expectCards(names: string[]) {
  const cards = screen.queryAllByRole('button', { name: /^Fill / });
  expect(cards.map((card) => card.props.accessibilityLabel)).toEqual(names);
}

/** The Food and Travel choices, in the order that the screen shows them. */
const categoryOrder = () =>
  screen
    .getAllByRole('button', { name: /^(Travel|Food)$/ })
    .map((choice) => choice.props.accessibilityLabel);

test('the keypad appears after the Quick Add pause', async () => {
  jest.mocked(AccessibilityInfo.isReduceMotionEnabled).mockResolvedValue(false);
  await open();

  await act(() => jest.advanceTimersByTime(349));
  expect(screen.queryByRole('button', { name: 'Hide amount keypad' })).toBeNull();

  await act(() => jest.advanceTimersByTime(1));
  expect(button('Hide amount keypad')).toBeOnTheScreen();
});

test.each(['EXPENSE', 'TRANSFER'])(
  'tapping the amount in %s skips the Quick Add pause',
  async (mode) => {
    jest.mocked(AccessibilityInfo.isReduceMotionEnabled).mockResolvedValue(false);
    mockParams = { ...mockParams, mode };
    const { press } = await open();
    expect(screen.queryByRole('button', { name: 'Hide amount keypad' })).toBeNull();

    await press('Amount');

    expect(button('Hide amount keypad')).toBeOnTheScreen();
  },
);

test('ranking changes after Done and saving requires choosing a category', async () => {
  // Food is the most recent Category, and Travel has the typed amount.
  await addHistory(
    { categoryId: travel, amountMinor: 1200, day: today - 30 },
    { categoryId: food, amountMinor: 9900 },
  );
  const { amount, press, type } = await open();
  await screen.findByRole('button', { name: 'Food' });
  await amount(['1', '2'], false);
  expect(categoryOrder()).toEqual(['Food', 'Travel']);
  await press('Done');
  await waitFor(() => expect(categoryOrder()).toEqual(['Travel', 'Food']));
  expect(button('Save expense')).toBeDisabled();
  await press('Food');
  await type('Note', 'Lunch');
  await type('Tags, separated by commas', 'food');
  await press('Save expense');
  expect(await savedTransaction()).toMatchObject({
    type: 'EXPENSE',
    amountMinor: 1200,
    accountId: cash,
    categoryId: food,
    note: 'Lunch',
    tags: [{ name: 'food' }],
  });
});

test('a completion card fills the amount, Category and note and closes the keypad', async () => {
  const taxi = { categoryId: travel, amountMinor: 450004, note: 'Taxi' };
  await addHistory(taxi, taxi);
  const { amount, press } = await open();
  await screen.findByRole('button', { name: 'Food' });
  expectCards([]);

  await amount(['4', '5'], false);
  expectCards(['Fill $4,500.04, Travel, Taxi']);
  await press('Fill $4,500.04, Travel, Taxi');

  expect(button('Amount')).toHaveAccessibilityValue({ text: '4500.04' });
  expect(screen.queryByRole('button', { name: 'Hide amount keypad' })).toBeNull();
  expectCards([]);
  expect(screen.getByText('Selected: Travel')).toBeOnTheScreen();
  expect(screen.getByLabelText('Note')).toHaveDisplayValue('Taxi');
  await press('Save expense');
  expect(await savedTransaction()).toMatchObject({
    amountMinor: 450004,
    categoryId: travel,
    note: 'Taxi',
  });
});

test('a match card keeps the typed amount and a note that the user typed', async () => {
  await addHistory({ categoryId: food, amountMinor: 1200 });
  const { amount, press, type } = await open();
  await screen.findByRole('button', { name: 'Food' });
  await type('Note', 'Dinner');

  await amount(['1', '2'], false);
  await press('Fill Food, no note');

  expect(button('Amount')).toHaveAccessibilityValue({ text: '12.00' });
  expect(screen.getByLabelText('Note')).toHaveDisplayValue('Dinner');
  await press('Save expense');
  expect(await savedTransaction()).toMatchObject({
    amountMinor: 1200,
    categoryId: food,
    note: 'Dinner',
  });
});

test('a calculation hides the cards, and equals shows matches without completions', async () => {
  await addHistory(
    { categoryId: food, amountMinor: 1200 },
    { categoryId: travel, amountMinor: 12050 },
  );
  const { amount, press } = await open();
  await screen.findByRole('button', { name: 'Food' });

  await amount(['1', '2'], false);
  expectCards(['Fill Food, no note', 'Fill $120.50, Travel']);
  await press('Add');
  await press('0');
  expectCards([]);
  await press('Equals');
  expectCards(['Fill Food, no note']);
});

test('a card shows the Category emoji, or the parent emoji as on Home', async () => {
  await updateCategory(food, 'Food', '🍔');
  await updateCategory(travel, 'Travel', '✈️');
  const groceries = await addCategory('Groceries', 'EXPENSE', { parentId: food });
  await addHistory(
    { categoryId: groceries, amountMinor: 12000 },
    { categoryId: travel, amountMinor: 1200 },
  );
  const { amount } = await open();
  await screen.findByRole('button', { name: 'Food' });

  await amount(['1', '2'], false);
  expectCards(['Fill Travel, no note', 'Fill $120.00, Groceries']);
  expect(screen.getByText('✈️ Travel')).toBeOnTheScreen();
  expect(screen.getByText('🍔 Groceries')).toBeOnTheScreen();
});

test('a failed history read shows unranked Categories and no cards, and saving still works', async () => {
  // With the history, Travel would rank first.
  await addHistory(
    { categoryId: travel, amountMinor: 1200, day: today - 30 },
    { categoryId: food, amountMinor: 9900 },
  );
  const recover = failQueries(new Error('disk I/O error'), { table: 'legs' });
  const { amount, press } = await open();
  await screen.findByRole('button', { name: 'Food' });

  await amount(['1', '2'], false);
  expectCards([]);
  await press('Done');
  expect(categoryOrder()).toEqual(['Food', 'Travel']);
  await press('Travel');
  await press('Save expense');
  const id = await savedId();
  recover();
  expect(await loadEditableTransaction(id)).toMatchObject({
    amountMinor: 1200,
    categoryId: travel,
  });
});

test('Transfer mode offers no amount suggestions', async () => {
  await addHistory({ categoryId: food, amountMinor: 1200 });
  const { amount, mode } = await open();
  await screen.findByRole('button', { name: 'Food' });
  await amount(['1', '2'], false);
  expectCards(['Fill Food, no note']);

  await mode('Transfer');
  await amount(['1', '2'], false);
  expectCards([]);
});

/** One 12.00 Food Expense from Cash and three from Bank. */
async function addBankLunches() {
  const bankLunch = { categoryId: food, amountMinor: 1200, accountId: bank };
  await addHistory({ categoryId: food, amountMinor: 1200 }, bankLunch, bankLunch, bankLunch);
}

test('a card fills the usual Account of its habit and names it', async () => {
  await addBankLunches();
  const { amount, press } = await open();
  await screen.findByRole('button', { name: 'Food' });

  await amount(['1', '2'], false);
  expectCards(['Fill Food, no note, from Bank']);
  expect(screen.getByText('Bank')).toBeOnTheScreen();
  await press('Fill Food, no note, from Bank');

  expect(screen.getByRole('button', { name: 'Bank, USD', selected: true })).toBeOnTheScreen();
  await press('Save expense');
  expect(await savedTransaction()).toMatchObject({
    accountId: bank,
    amountMinor: 1200,
    categoryId: food,
  });
});

test('a completion card names the Account beside the amount, and Income says into', async () => {
  const pay = { type: 'INCOME', categoryId: salary, amountMinor: 450000, accountId: bank } as const;
  await addHistory(pay, pay, pay);
  const { amount, mode } = await open();
  await mode('Income');
  await screen.findByRole('button', { name: 'Salary' });

  await amount(['4', '5'], false);
  expectCards(['Fill $4,500.00, Salary, into Bank']);
});

test('a card never selects an Investment Account', async () => {
  const [stocks] = await addAccounts(liquid('Stocks'));
  const stocksLunch = { categoryId: food, amountMinor: 1200, accountId: stocks };
  await addHistory({ categoryId: food, amountMinor: 1200 }, stocksLunch, stocksLunch, stocksLunch);
  await updateAccount(stocks, investment('Stocks'));
  const { amount } = await open();
  await screen.findByRole('button', { name: 'Food' });

  await amount(['1', '2'], false);
  expectCards(['Fill Food, no note']);
});

test('after a tap on an Account chip, the cards keep that Account', async () => {
  await addBankLunches();
  const { amount, press } = await open();
  await screen.findByRole('button', { name: 'Food' });
  await press('Cash, USD, favorite');

  await amount(['1', '2'], false);
  expectCards(['Fill Food, no note']);
  await press('Fill Food, no note');
  await press('Save expense');
  expect(await savedTransaction()).toMatchObject({ accountId: cash, categoryId: food });
});

test.each([undefined, '99'])(
  'an absent or missing Home account (%s) requires an explicit choice',
  async (accountId) => {
    mockParams = { accountId };
    const { amount, press } = await open();
    await screen.findByRole('button', { name: 'Food' });
    await amount(['1']);
    await press('Food');
    expect(button('Save expense')).toBeDisabled();
    await press('Bank, USD');
    expect(button('Save expense')).toBeEnabled();
  },
);

test('refresh preserves the Home selection after a rename and allows changing accounts', async () => {
  mockParams = { accountId: String(bank) };
  const { amount, press } = await open();
  await screen.findByRole('button', { name: 'Bank, USD', selected: true });
  await act(() => updateAccount(bank, liquid('Renamed')));
  await screen.findByRole('button', { name: 'Renamed, USD', selected: true });
  await press('Cash, USD, favorite');
  await amount(['1']);
  await press('Food');
  await press('Save expense');
  expect(await savedTransaction()).toMatchObject({ accountId: cash });
});

test('editing blocks stale submissions; hardware back commits the latest expression', async () => {
  const back = jest.spyOn(BackHandler, 'addEventListener');
  const keyboard = jest.spyOn(Keyboard, 'dismiss');
  const { amount, press } = await open();
  await screen.findByRole('button', { name: 'Food' });
  await press('Food');
  await amount(['1', '2']);
  await amount(['7', 'Add'], false);
  const active = back.mock.lastCall;
  await press('2');
  expect(back.mock.lastCall).toBe(active);
  expect(button('Save expense')).toBeDisabled();
  await press('Save expense');
  expect(keyboard).toHaveBeenCalled();
  await act(() => {
    expect(active?.[1]({ type: 'hardwareBackPress', timeStamp: Date.now() })).toBe(true);
  });
  expect(screen.queryByRole('button', { name: 'Done' })).toBeNull();
  await press('Save expense');
  // The press while editing saved nothing, so this save is the only one.
  expect(await savedTransaction()).toMatchObject({ amountMinor: 900 });
});

test('invalid expressions clear the amount; keypad errors can be corrected and scrolling commits', async () => {
  const { amount, press, user } = await open();
  await screen.findByRole('button', { name: 'Food' });
  await press('Food');
  await amount(['1', 'Divide', '0']);
  expect(button('Save expense')).toBeDisabled();
  expect(screen.getByText(/Enter a positive amount/)).toBeOnTheScreen();
  await amount(['1', 'Add', '3', 'Equals', '7']);
  expect(button('Amount')).toHaveAccessibilityValue({ text: '7.00' });
  await amount(['2', 'Divide', '0', 'Equals'], false);
  expect(screen.getByText('Cannot divide by zero.')).toBeOnTheScreen();
  await press('Backspace');
  await press('2');
  await press('Done');
  expect(button('Amount')).toHaveAccessibilityValue({ text: '1.00' });
  await press('Amount');
  await press('Add');
  await press('2');
  await user.scrollTo(screen.getByTestId('quick-add-form'), { y: 80 });
  expect(button('Amount')).toHaveAccessibilityValue({ text: '3.00' });
});

test('a rejected save keeps the draft and blocks another submission while pending', async () => {
  const { amount, press, type } = await open();
  await screen.findByRole('button', { name: 'Food' });
  await amount(['1', '2']);
  await press('Food');
  await type('Note', 'Draft');
  const write = holdQueries();
  await press('Save expense');
  await press('Save expense');
  expect(button('Save expense')).toBeBusy();
  const removal = jest.mocked(usePreventRemove).mock.lastCall;
  await act(() => removal?.[1]?.({ data: { action: { type: 'GO_BACK' } }, repeat: jest.fn() }));
  expect(router.back).not.toHaveBeenCalled();
  expect(jest.mocked(usePreventRemove).mock.lastCall?.[0]).toBe(true);
  await act(async () => write.fail(Error('Save failed')));
  expect(await screen.findByText('Error: Save failed')).toBeOnTheScreen();
  expect(screen.getByLabelText('Note')).toHaveDisplayValue('Draft');
  expect(button('Amount')).toHaveAccessibilityValue({ text: '12.00' });
  expect(router.back).not.toHaveBeenCalled();
  await press('Save expense');
  // The second press while pending saved nothing, so this save is the only one.
  expect(await savedTransaction()).toMatchObject({ amountMinor: 1200, note: 'Draft' });
});

test('draft remains editable while the Accounts load', async () => {
  const accounts = holdQueries({ table: 'accounts' });
  const { amount, type, press } = await open();
  await amount(['1', '2']);
  await type('Note', 'Pending');
  await screen.findByRole('button', { name: 'Food' });
  await press('Food');
  expect(button('Save expense')).toBeDisabled();
  await act(async () => accounts.release());
  await waitFor(() => expect(button('Save expense')).toBeEnabled());
  await press('Save expense');
  expect(await savedTransaction()).toMatchObject({ note: 'Pending', amountMinor: 1200 });
});

test('each mode keeps its own Category choice while the Categories load', async () => {
  const categories = holdQueries({ table: 'categories' });
  const { amount, mode, press } = await open();
  await amount(['9']);
  await mode('Income');
  await act(async () => categories.release());
  await screen.findByRole('button', { name: 'Salary' });
  expect(button('Save income')).toBeDisabled();
  await press('Salary');
  await mode('Expense');
  expect(button('Save expense')).toBeDisabled();
  await press('Food');
  await mode('Income');
  expect(screen.getByRole('button', { name: 'Salary', selected: true })).toBeOnTheScreen();
  await press('Save income');
  expect(await savedTransaction()).toMatchObject({ type: 'INCOME', categoryId: salary });
});

test('a failed people read can recover on returning to Person with the draft intact', async () => {
  await createPerson('Rafi');
  const recover = failQueries(Error('offline'), { table: 'people' });
  const { amount, press, type, mode } = await open();
  await screen.findByRole('button', { name: 'Food' });
  await amount(['1']);
  await press('Food');
  await type('Note', 'Keep');
  await mode('Person');
  await screen.findByRole('button', { name: 'Retry people' });
  expect(button('Save lending')).toBeDisabled();
  await type('Search people', 'Ra');
  recover();
  await mode('Expense');
  expect(button('Save expense')).toBeEnabled();
  await mode('Person');
  await screen.findByRole('button', { name: 'Rafi' });
  await press('Rafi');
  expect(button('Save lending')).toBeEnabled();
  expect(screen.getByLabelText('Note')).toHaveDisplayValue('Keep');
  expect(screen.getByLabelText('Search people')).toHaveDisplayValue('Ra');
  expect(screen.getByRole('button', { name: 'Cash, USD, favorite', selected: true })).toBeEnabled();
});

test('initial account errors offer Retry; refresh failures retain cached selections until removal', async () => {
  let recover = failQueries(Error('offline'), { table: 'accounts' });
  const { amount, type, press } = await open();
  await screen.findByRole('button', { name: 'Retry accounts' });
  expect(screen.queryByRole('button', { name: /Cash, USD/ })).toBeNull();
  expect(button('Save expense')).toBeDisabled();
  recover();
  await press('Retry accounts');
  await screen.findByRole('button', { name: /Cash, USD/ });
  await amount(['1']);
  await press('Food');
  await type('Note', 'Keep');
  recover = failQueries(Error('offline'), { table: 'accounts' });
  await act(async () => notifyDataChanged());
  await screen.findByRole('button', { name: 'Retry accounts' });
  expect(button('Save expense')).toBeEnabled();
  expect(screen.getByLabelText('Note')).toHaveDisplayValue('Keep');
  recover();
  await act(() => archiveAccount(cash));
  await waitFor(() => expect(button('Save expense')).toBeDisabled());
  expect(screen.queryByRole('button', { name: 'Retry accounts' })).toBeNull();
  expect(screen.queryByRole('button', { name: /Cash, USD/ })).toBeNull();
  await press('Bank, USD, favorite');
  expect(button('Save expense')).toBeEnabled();
});

test('creating a person lets the user keep editing, disables save until settled, and saves the chosen ID', async () => {
  const rafi = (await createPerson('Rafi')).id;
  const { amount, press, type, mode } = await open();
  await amount(['8']);
  await type('Note', 'Person draft');
  await mode('Person');
  await screen.findByRole('button', { name: 'Rafi' });
  await type('Search people', 'New person');
  const create = holdQueries({ table: 'people' });
  await press('Add “New person”');
  const pendingChip = screen.getByRole('button', { name: 'New person', selected: true });
  expect(pendingChip).toBeEnabled();
  expect(pendingChip).toBeBusy();
  expect(screen.getByText('With New person')).toBeOnTheScreen();
  expect(button('Save lending')).toBeDisabled();
  expect(jest.mocked(usePreventRemove).mock.lastCall?.[0]).toBe(true);

  await type('Note', ' edited');
  await mode('Borrow');
  await amount(['1', '5']);
  expect(button('Save borrowing')).toBeDisabled();

  await type('Search people', 'Second person');
  expect(button('Add “Second person”')).toBeDisabled();
  await press('Add “Second person”');

  await act(async () => create.release());
  await waitFor(() => expect(button('Save borrowing')).toBeEnabled());
  await fireEvent.changeText(screen.getByLabelText('Search people'), '');
  const savedChip = await screen.findByRole('button', { name: 'New person', selected: true });
  expect(savedChip).not.toBeBusy();

  await press('Save borrowing');
  const id = await savedId();
  expect(await listPeople()).toEqual([
    { id: expect.any(Number), name: 'New person' },
    { id: rafi, name: 'Rafi' },
  ]);
  expect(await loadLendingEntry(id)).toMatchObject({
    personId: await personId('New person'),
    kind: 'BORROW',
    note: 'Person draft edited',
    amountMinor: 1500,
    accountId: cash,
  });
});

test('a pending person creation preserves a switched selection and rolls back on failure', async () => {
  const rafi = (await createPerson('Rafi')).id;
  const { amount, press, type, mode } = await open();
  await amount(['8']);
  await mode('Person');
  await screen.findByRole('button', { name: 'Rafi' });
  await type('Search people', 'New person');
  const first = holdQueries({ table: 'people' });
  await press('Add “New person”');
  await type('Note', 'Keep draft');
  await act(async () => first.fail(Error('Create failed')));

  expect(await screen.findByText('Error: Create failed')).toBeOnTheScreen();
  expect(screen.queryByRole('button', { name: 'New person' })).toBeNull();
  expect(screen.getByText('With a person')).toBeOnTheScreen();
  expect(screen.getByLabelText('Note')).toHaveDisplayValue('Keep draft');
  expect(button('Save lending')).toBeDisabled();

  await type('Search people', 'Another');
  const second = holdQueries({ table: 'people' });
  await press('Add “Another”');
  await press('Rafi');
  expect(button('Save lending')).toBeDisabled();
  await act(async () => second.release());

  await waitFor(() => expect(button('Save lending')).toBeEnabled());
  expect(screen.getByRole('button', { name: 'Rafi', selected: true })).toBeOnTheScreen();
  expect(screen.getByRole('button', { name: 'Another', selected: false })).toBeOnTheScreen();
  expect(await listPeople()).toEqual([
    { id: expect.any(Number), name: 'Another' },
    { id: rafi, name: 'Rafi' },
  ]);
});

test('repayment confirmation resubmits the original draft only after Confirm', async () => {
  const rafi = (await createPerson('Rafi')).id;
  const { amount, press, mode } = await open();
  await amount(['1', '0']);
  await mode('Person');
  await screen.findByRole('button', { name: 'Rafi' });
  await press('Rafi');
  await mode('They paid back');
  const alert = jest.mocked(Alert.alert);
  async function chooseWarning(choice: 'Cancel' | 'Confirm') {
    const shown = alert.mock.calls.length;
    await press('Save repayment received');
    await waitFor(() => expect(alert).toHaveBeenCalledTimes(shown + 1));
    const [title, message, buttons] = alert.mock.lastCall!;
    expect(title).toBe('Overpayment warning');
    expect(message).toContain('USD · They owe you: overpaid credit 10.00');
    const selected = buttons?.find((item) => item.text === choice);
    expect(selected?.onPress).toBeDefined();
    await act(async () => selected!.onPress!());
  }
  await chooseWarning('Cancel');
  expect(await listLendingEntries()).toEqual([]);
  expect(router.back).not.toHaveBeenCalled();
  await chooseWarning('Confirm');
  expect(await loadLendingEntry(await savedId())).toMatchObject({
    personId: rafi,
    kind: 'RECEIVE_REPAYMENT',
    amountMinor: 1000,
    accountId: cash,
    date: today,
  });
  expect(await listLendingEntries()).toHaveLength(1);
});

test('Quick add offers Transfer and Cancel returns to the previous screen', async () => {
  const { press } = await open();
  expect(screen.getByRole('radio', { name: 'Transfer' })).toBeEnabled();
  await press('Cancel');
  expect(router.back).toHaveBeenCalledTimes(1);
});

test('opening a lending balance prefills the person and repayment action and filters accounts by currency', async () => {
  await replaceAccountsWithFavorite(liquid('Cash'), liquid('Bank', '0', 'BDT'));
  await createPerson('Sam', 9);
  mockParams = { mode: 'PERSON', personId: '9', action: 'RECEIVE_REPAYMENT', currency: 'USD' };
  await open();
  expect(screen.getByRole('radio', { name: 'Person' })).toBeChecked();
  expect(await screen.findByText('With Sam')).toBeOnTheScreen();
  expect(screen.getByRole('radio', { name: 'They paid back' })).toBeChecked();
  expect(await screen.findByRole('button', { name: /Cash, USD/ })).toBeOnTheScreen();
  expect(screen.queryByRole('button', { name: /Bank, BDT/ })).toBeNull();
});

test('a selected person beyond the first four takes the last visible spot', async () => {
  for (const name of ['Nabila', 'Rafi', 'Sam', 'Tania']) await createPerson(name);
  const zara = await createPerson('Zara');
  mockParams = { mode: 'PERSON', personId: String(zara.id) };
  await open();
  expect(await screen.findByText('With Zara')).toBeOnTheScreen();
  await screen.findByRole('button', { name: 'Zara' });

  const order = screen
    .getAllByRole('button', { name: /^(Rafi|Nabila|Sam|Tania|Zara)$/ })
    .map((chip) => chip.props.accessibilityLabel);
  expect(order).toEqual(['Nabila', 'Rafi', 'Sam', 'Zara']);
  expect(screen.getByRole('button', { name: 'Zara', selected: true })).toBeEnabled();
  expect(screen.queryByRole('button', { name: 'Tania' })).toBeNull();
});

/** Opens Split with people for a 30.00 Food Expense and chooses Rafi. */
async function openSplit() {
  const view = await open();
  await screen.findByRole('button', { name: 'Food' });
  await view.amount(['3', '0']);
  await view.press('Food');
  await view.press('Split with people');
  await screen.findByRole('button', { name: 'Rafi' });
  await view.press('Rafi');
  return view;
}

test('splits evenly on request and preserves explicit shares as the expense amount changes', async () => {
  const rafi = (await createPerson('Rafi')).id;
  const nabila = (await createPerson('Nabila')).id;
  const { amount, press } = await open();
  await screen.findByRole('button', { name: 'Food' });
  expect(screen.queryByLabelText('Find or add a person')).toBeNull();
  await amount(['3', '0']);
  await press('Food');
  await press('Split with people');
  await screen.findByRole('button', { name: 'Rafi' });
  await press('Rafi');
  await press('Nabila');
  expect(screen.getByLabelText('Share for Rafi')).toHaveDisplayValue('0.00');
  await press('Split evenly');
  expect(screen.getByLabelText('Share for Rafi')).toHaveDisplayValue('10.00');
  expect(screen.getByLabelText('Share for Nabila')).toHaveDisplayValue('10.00');
  await amount(['2', '0']);
  expect(screen.getByLabelText('Share for Rafi')).toHaveDisplayValue('10.00');
  await fireEvent.changeText(screen.getByLabelText('Share for Rafi'), '40');
  expect(screen.getByText(/The shares are .* more than the expense/)).toBeOnTheScreen();
  expect(screen.getByLabelText('Share for Nabila')).toHaveDisplayValue('10.00');
  await press('Save expense');
  expect(await savedTransaction()).toMatchObject({
    type: 'EXPENSE',
    amountMinor: 2000,
    shares: [
      { personId: rafi, amountMinor: 4000 },
      { personId: nabila, amountMinor: 1000 },
    ],
  });
});

test('creating a person in Split lets the user edit shares while pending and saves the share under the chosen ID', async () => {
  const rafi = (await createPerson('Rafi')).id;
  const { press, type } = await openSplit();
  await type('Find or add a person', 'Sara');
  const create = holdQueries({ table: 'people' });
  await press('Add “Sara”');

  const pendingChip = screen.getByRole('button', { name: 'Sara', selected: true });
  expect(pendingChip).toBeEnabled();
  expect(pendingChip).toBeBusy();
  expect(button('Save expense')).toBeDisabled();
  expect(screen.getByLabelText('Share for Sara')).toHaveDisplayValue('0.00');

  await fireEvent.changeText(screen.getByLabelText('Share for Sara'), '12');
  await type('Note', 'Dinner split');
  expect(screen.getByLabelText('Share for Rafi')).toHaveDisplayValue('0.00');
  expect(button('Save expense')).toBeDisabled();

  await type('Find or add a person', 'Tariq');
  expect(button('Add “Tariq”')).toBeDisabled();
  await press('Add “Tariq”');

  await act(async () => create.release());
  await waitFor(() => expect(button('Save expense')).toBeEnabled());
  expect(screen.getByLabelText('Share for Sara')).toHaveDisplayValue('12');
  await fireEvent.changeText(screen.getByLabelText('Find or add a person'), '');
  expect(screen.getByRole('button', { name: 'Sara', selected: true })).not.toBeBusy();

  await press('Save expense');
  expect(await savedTransaction()).toMatchObject({
    type: 'EXPENSE',
    amountMinor: 3000,
    note: 'Dinner split',
    shares: [
      { personId: rafi, amountMinor: 0, name: 'Rafi' },
      { personId: await personId('Sara'), amountMinor: 1200, name: 'Sara' },
    ],
  });
  expect((await listPeople()).map(({ name }) => name)).toEqual(['Rafi', 'Sara']);
});

test('a failed person creation in Split rolls back the pending person and keeps other shares and edits', async () => {
  const rafi = (await createPerson('Rafi')).id;
  const { press, type } = await openSplit();
  await type('Find or add a person', 'Sara');
  const create = holdQueries({ table: 'people' });
  await press('Add “Sara”');

  await fireEvent.changeText(screen.getByLabelText('Share for Sara'), '12');
  await fireEvent.changeText(screen.getByLabelText('Share for Rafi'), '10');
  await type('Note', 'Keep split');
  expect(button('Save expense')).toBeDisabled();

  await act(async () => create.fail(Error('Disk full')));
  expect(await screen.findByText('Error: Disk full')).toBeOnTheScreen();
  expect(screen.queryByRole('button', { name: 'Sara' })).toBeNull();
  expect(screen.queryByLabelText('Share for Sara')).toBeNull();
  expect(screen.getByRole('button', { name: 'Rafi', selected: true })).toBeOnTheScreen();
  expect(screen.getByLabelText('Share for Rafi')).toHaveDisplayValue('10');
  expect(screen.getByLabelText('Note')).toHaveDisplayValue('Keep split');
  expect(button('Save expense')).toBeEnabled();

  await press('Save expense');
  expect(await savedTransaction()).toMatchObject({
    type: 'EXPENSE',
    amountMinor: 3000,
    note: 'Keep split',
    shares: [{ personId: rafi, amountMinor: 1000 }],
  });
  expect(await listPeople()).toEqual([{ id: rafi, name: 'Rafi' }]);
});

const dinnerDay = epochDay(new Date(2025, 10, 19));

/** Saves a 30.00 Dinner from Cash on 19 November 2025, split with the people, and returns its id. */
function addDinner(categoryId: number, shares: { personId: number; amountMinor: number }[]) {
  return addedId(() =>
    addQuickTransaction(
      {
        type: 'EXPENSE',
        amountMinor: 3000,
        accountId: cash,
        categoryId,
        date: dateFromEpochDay(dinnerDay),
        note: 'Dinner',
        shares,
      },
      '',
    ),
  );
}

/** Saves the payment from the person into Cash for a share of the Expense, on the next day. */
function addReimbursement(expenseId: number, personId: number, amountMinor: number) {
  return addQuickTransaction(
    {
      type: 'INCOME',
      amountMinor,
      accountId: cash,
      categoryId: null,
      date: dateFromEpochDay(dinnerDay + 1),
      note: null,
      reimbursement: { expenseId, personId },
    },
    '',
  );
}

test('links Income through the expense picker, fills the only outstanding share and saves an overpayment', async () => {
  const rafi = (await createPerson('Rafi')).id;
  const nabila = (await createPerson('Nabila')).id;
  const diningOut = await addCategory('Dining out', 'EXPENSE', { parentId: food, emoji: '🍽' });
  const dinner = await addDinner(diningOut, [
    { personId: rafi, amountMinor: 1000 },
    { personId: nabila, amountMinor: 1000 },
  ]);
  await addReimbursement(dinner, rafi, 400);
  await addReimbursement(dinner, nabila, 1000);
  const { mode, amount, press, user, type } = await open();
  await mode('Income');
  await screen.findByRole('button', { name: 'Salary' });
  await amount(['2']);
  const expenses = holdQueries();
  await press('Link to expense');
  expect(screen.getByText('Loading expenses…')).toBeOnTheScreen();
  await type('Search expenses', '19 Nov');
  await act(async () => expenses.release());
  expect(await screen.findByRole('header', { name: 'Still owed' })).toBeOnTheScreen();
  await user.press(await screen.findByRole('button', { name: /Food › Dining out, Dinner/ }));
  expect(screen.queryByRole('button', { name: 'Salary' })).toBeNull();
  await waitFor(() => expect(button('Amount')).toHaveAccessibilityValue({ text: '6.00' }));
  await amount(['9']);
  expect(screen.getByText(/Rafi owes .* on this expense/)).toBeOnTheScreen();
  await press('Save reimbursement');
  expect(await savedTransaction()).toMatchObject({
    type: 'INCOME',
    kind: 'REIMBURSEMENT',
    amountMinor: 900,
    accountId: cash,
    categoryId: null,
    reimbursement: { expenseId: dinner, personId: rafi },
  });
});

test('a cross-Currency dividend uses one amount and saves Income in the liquid Account', async () => {
  const [fund] = await addAccounts({ ...investment('Fund'), currencyCode: 'EUR' });
  // The last dividend chose Salary.
  await addQuickTransaction(
    {
      type: 'INCOME',
      amountMinor: 100,
      accountId: bank,
      investmentAccountId: fund,
      categoryId: salary,
      date: dateFromEpochDay(today - 10),
      note: null,
    },
    '',
  );
  mockParams = { mode: 'TRANSFER', accountId: String(fund), toId: String(cash) };
  const lastCategory = holdQueries({ table: 'investment_dividends' });
  const { amount, mode, press } = await open();
  expect(await screen.findByRole('radio', { name: 'Capital withdrawal' })).toBeChecked();
  await mode('Expense');
  expect(screen.queryByRole('button', { name: /Fund, EUR/ })).toBeNull();
  await mode('Transfer');
  await mode('Dividend payout');
  await amount(['5']);
  expect(button('Save dividend')).toBeDisabled();
  await act(async () => lastCategory.release());
  expect(await screen.findByRole('button', { name: 'Salary', selected: true })).toBeOnTheScreen();
  const guardWhenLeaving = jest.fn();
  jest.mocked(router.back).mockImplementationOnce(() => {
    guardWhenLeaving(jest.mocked(usePreventRemove).mock.lastCall?.[0]);
  });
  await press('Save dividend');
  await waitFor(() => expect(guardWhenLeaving).toHaveBeenCalledWith(false));
  expect(await savedTransaction()).toMatchObject({
    type: 'INCOME',
    accountId: cash,
    amountMinor: 500,
    categoryId: salary,
    dividendInvestmentName: 'Fund',
  });
});

test('only a Liquid Account destination offers a Dividend, and a card clears the choice', async () => {
  const [fund] = await addAccounts(investment('Fund'), creditCard('Visa', null));
  mockParams = { mode: 'TRANSFER', accountId: String(fund), toId: String(cash) };
  const { mode, user } = await open();
  await mode('Dividend payout');
  expect(screen.getByRole('radio', { name: 'Dividend payout' })).toBeChecked();
  const destination = () => within(screen.getByLabelText('Transfer destination'));
  await user.press(destination().getByRole('button', { name: /^Visa/ }));
  expect(screen.queryByRole('radio', { name: 'Dividend payout' })).toBeNull();
  await user.press(destination().getByRole('button', { name: /^Cash/ }));
  expect(screen.getByRole('radio', { name: 'Capital withdrawal' })).toBeChecked();
});
