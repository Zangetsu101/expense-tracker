import { createContext, useState, type ReactElement, type ReactNode } from 'react';
import { act, fireEvent, screen, userEvent, waitFor, within } from '@testing-library/react-native';
import { Alert, BackHandler, Pressable } from 'react-native';
import { usePreventRemove } from 'expo-router/react-navigation';
import { SafeAreaProvider } from 'react-native-safe-area-context';
import type { QueryClient } from '@tanstack/react-query';
import { notifyDataChanged } from '@/lib/data-changes';
import { dateFromEpochDay } from '@/lib/database';
import { investmentHistory, loadValuation, recordValuation } from '@/lib/investments';
import { createPerson, loadLendingEntry, type LendingKind } from '@/lib/lending';
import { addQuickTransaction } from '@/lib/quick-add-tags';
import { loadEditableTransaction, saveTransactionEdit } from '@/lib/transaction-edit';
import { addTransfer, loadTransfer } from '@/lib/transfers';
import {
  addAccounts,
  addCategory,
  addedId,
  addLending,
  creditCard,
  investment,
  liquid,
  replaceAccounts,
} from '@/test/app-data';
import {
  failCommits,
  failQueries,
  failReadsAfterNextCommit,
  holdQueries,
  holdQueriesAfterNextCommit,
} from '@/test/expo-sqlite-stand-in';
import { freshDatabase } from '@/test/fresh-database';
import { required } from '@/test/required';
import { renderWithQueries } from '@/test/render-with-queries';
import TransactionScreen from './screen';

type HeaderOptions = {
  title?: string;
  headerLeft?: () => ReactElement;
  headerRight?: () => ReactElement;
};
const MockParamsContext = createContext<{ id?: string; kind?: string }>({});
let mockHeader: HeaderOptions = {};
const mockNavigation = { dispatch: jest.fn(), goBack: jest.fn() };
const mockRouterPush = jest.fn();
jest.mock('expo-sqlite', () => jest.requireActual('@/test/expo-sqlite-stand-in'));
jest.mock('expo-router', () => {
  const { View, Text } = jest.requireActual<typeof import('react-native')>('react-native');
  return {
    Link: ({ children, href }: { children: ReactNode; href: object }) => (
      <Text accessibilityRole="link" accessibilityHint={JSON.stringify(href)}>
        {children}
      </Text>
    ),
    router: { push: (...args: unknown[]) => mockRouterPush(...args) },
    useLocalSearchParams: () =>
      jest.requireActual<typeof import('react')>('react').use(MockParamsContext),
    Stack: {
      // Render the header controls so that tests can press them.
      Screen: ({ options }: { options: HeaderOptions }) => {
        mockHeader = options;
        return (
          <View accessibilityLabel="Header">
            {options.headerLeft?.()}
            {options.headerRight?.()}
          </View>
        );
      },
    },
  };
});
jest.mock('expo-router/react-navigation', () => ({
  useHeaderHeight: () => 88,
  useNavigation: () => mockNavigation,
  usePreventRemove: jest.fn(),
}));
// The date field opens the native date picker, which Jest cannot render.
jest.mock('@/components/quick-add-date', () => {
  const { Pressable, Text } = jest.requireActual<typeof import('react-native')>('react-native');
  return {
    QuickAddDate: ({
      value,
      onChange,
      disabled,
    }: {
      value: Date;
      onChange: (date: Date) => void;
      disabled?: boolean;
    }) => (
      <Pressable
        accessibilityRole="button"
        accessibilityLabel="Use 2 January 2024"
        accessibilityState={{ disabled: !!disabled }}
        disabled={disabled}
        onPress={() => onChange(new Date(2024, 0, 2, 12))}
      >
        <Text>{value.toDateString()}</Text>
      </Pressable>
    ),
  };
});
jest.mock('@expo/ui', () => {
  const { Pressable, Switch, Text, View } =
    jest.requireActual<typeof import('react-native')>('react-native');
  const Box = ({ children }: { children: ReactNode }) => <View>{children}</View>;
  return {
    Host: Box,
    Column: Box,
    Text: ({ children }: { children: ReactNode }) => <Text>{children}</Text>,
    Switch: ({
      label,
      value,
      onValueChange,
      disabled,
    }: {
      label: string;
      value: boolean;
      onValueChange: (value: boolean) => void;
      disabled?: boolean;
    }) => (
      <Switch
        accessibilityLabel={label}
        accessibilityState={{ disabled: !!disabled }}
        value={value}
        onValueChange={onValueChange}
        disabled={disabled}
      />
    ),
    BottomSheet: ({ children, isPresented }: { children: ReactNode; isPresented: boolean }) =>
      isPresented ? <View>{children}</View> : null,
    Button: ({ label, onPress }: { label: string; onPress: () => void }) => (
      <Pressable accessibilityRole="button" accessibilityLabel={label} onPress={onPress} />
    ),
  };
});

/** The epoch day of the seeded Transactions. */
const day = 20000;

const safeArea = {
  frame: { x: 0, y: 0, width: 390, height: 844 },
  insets: { top: 0, left: 0, right: 0, bottom: 0 },
};

/** Renders the screen with a route param. A button for each of `ids` changes the param. */
function Route({ initialId, kind, ids }: { initialId: string; kind?: string; ids: number[] }) {
  const [id, setId] = useState(initialId);
  return (
    <MockParamsContext value={{ id, kind }}>
      <SafeAreaProvider initialMetrics={safeArea}>
        {ids.map((next) => (
          <Pressable
            key={next}
            accessibilityRole="button"
            accessibilityLabel={`Open receipt ${next}`}
            onPress={() => setId(String(next))}
          />
        ))}
        <TransactionScreen />
      </SafeAreaProvider>
    </MockParamsContext>
  );
}

let cash: number;
let bank: number;
let food: number;
let alert: jest.SpyInstance<ReturnType<typeof Alert.alert>, Parameters<typeof Alert.alert>>;
type HardwareBackHandler = Parameters<typeof BackHandler.addEventListener>[1];
let hardwareBackHandlers: HardwareBackHandler[] = [];
beforeEach(async () => {
  await freshDatabase();
  [cash, bank] = await replaceAccounts(liquid('Cash'), liquid('Bank'), {
    ...creditCard('Card', null),
    currencyCode: 'EUR',
  });
  food = await addCategory('Food', 'EXPENSE');
  for (const mock of [
    usePreventRemove,
    mockNavigation.dispatch,
    mockNavigation.goBack,
    mockRouterPush,
  ])
    jest.mocked(mock).mockReset();
  mockHeader = {};
  hardwareBackHandlers = [];
  alert = jest.spyOn(Alert, 'alert').mockImplementation(() => {});
  jest.spyOn(BackHandler, 'addEventListener').mockImplementation((_, handler) => {
    hardwareBackHandlers.push(handler);
    return {
      remove: () => {
        const index = hardwareBackHandlers.lastIndexOf(handler);
        if (index !== -1) hardwareBackHandlers.splice(index, 1);
      },
    };
  });
});
afterEach(() => {
  jest.restoreAllMocks();
});

type QuickAdd = Parameters<typeof addQuickTransaction>[0];

/** Adds a 10.00 Food Expense from Cash, and returns its id. */
function addExpense(input: Partial<QuickAdd> = {}) {
  return addedId(() =>
    addQuickTransaction(
      {
        type: 'EXPENSE',
        amountMinor: 1000,
        accountId: cash,
        categoryId: food,
        date: dateFromEpochDay(day),
        note: null,
        ...input,
      },
      '',
    ),
  );
}

/** Adds a reimbursement into Bank for the Expense, and returns its id. */
function addReimbursement(expenseId: number, personId: number | null, amountMinor: number) {
  return addExpense({
    type: 'INCOME',
    amountMinor,
    accountId: bank,
    categoryId: null,
    date: dateFromEpochDay(day + 1),
    reimbursement: { expenseId, personId },
  });
}

/** Adds a 5.00 Transfer from Cash to Bank, and returns its id. */
function addCashToBank(input: Partial<Parameters<typeof addTransfer>[0]> = {}) {
  return addedId(() =>
    addTransfer({
      amountMinor: 500,
      fromAccountId: cash,
      toAccountId: bank,
      note: 'move',
      date: dateFromEpochDay(day),
      ...input,
    }),
  );
}

/** Saves a lending Transaction between Cash and the person, and returns its id. */
function lendWithCash(personId: number, kind: LendingKind, amountMinor: number) {
  return addLending({ date: day, personId, kind, amountMinor, accountId: cash });
}

/** Changes the note of a Transaction through the app. */
async function changeNote(id: number, note: string) {
  const original = (await loadEditableTransaction(id))!;
  await saveTransactionEdit(original, { note, excludeFromReport: false, tagText: '' });
}

async function renderScreen(id: number | string, kind?: string, ids: number[] = []) {
  return renderWithQueries(<Route initialId={String(id)} kind={kind} ids={ids} />);
}

/** Waits until the screen has no read in progress, such as the refresh after a data change. */
async function settled(client: QueryClient) {
  await waitFor(() => expect(client.isFetching()).toBe(0));
}

const notFound = 'Transaction not found or cannot be viewed here.';
const noteInput = () => screen.getByLabelText('Note');
const headerCancel = () => screen.getAllByRole('button', { name: 'Cancel' })[0];
const preventRemove = () => jest.mocked(usePreventRemove).mock.calls.at(-1)!;
const lastAlert = () => alert.mock.calls.at(-1);

async function chooseAlert(label: string) {
  const button = lastAlert()?.[2]?.find((item) => item.text === label);
  expect(button?.onPress).toBeDefined();
  await act(async () => button!.onPress!());
}

async function openEditor(user: ReturnType<typeof userEvent.setup>) {
  await user.press(await screen.findByRole('button', { name: 'Edit' }));
}

async function pressHardwareBack() {
  const handler = hardwareBackHandlers.at(-1);
  expect(handler).toBeDefined();
  await act(async () => {
    handler!({} as Parameters<HardwareBackHandler>[0]);
  });
}

async function editAmount(user: ReturnType<typeof userEvent.setup>, value: string) {
  await user.press(await screen.findByRole('button', { name: 'Amount' }));
  await user.press(screen.getByRole('button', { name: 'Clear calculation' }));
  for (const digit of value) await user.press(screen.getByRole('button', { name: digit }));
  await user.press(screen.getByRole('button', { name: 'Done' }));
}

/** The route of the link whose text matches `name`. */
function linkTarget(name: RegExp) {
  const [link] = screen.getAllByRole('link', { name });
  return JSON.parse(link.props.accessibilityHint);
}

test('first load shows a skeleton, then the receipt with Edit', async () => {
  const id = await addExpense({ note: 'Lunch' });
  const read = holdQueries();
  await renderScreen(id);

  expect(screen.getByLabelText('Loading receipt')).toBeOnTheScreen();
  expect(mockHeader.title).toBe('Receipt');
  expect(screen.queryByRole('button', { name: 'Edit' })).not.toBeOnTheScreen();
  await act(async () => read.release());

  expect(await screen.findByText('Lunch')).toBeOnTheScreen();
  expect(screen.queryByLabelText('Loading receipt')).not.toBeOnTheScreen();
  expect(screen.getByRole('button', { name: 'Edit' })).toBeEnabled();
});

describe('reads', () => {
  test('an invalid id shows Not found without a read', async () => {
    holdQueries();
    await renderScreen('abc');

    expect(screen.getByText(notFound)).toBeOnTheScreen();
  });

  test('a missing Transaction shows Not found', async () => {
    await renderScreen(1);

    expect(await screen.findByText(notFound)).toBeOnTheScreen();
    expect(screen.queryByRole('button', { name: 'Edit' })).not.toBeOnTheScreen();
  });

  test('a failed load shows an error, and Retry shows the receipt', async () => {
    const user = userEvent.setup();
    const id = await addExpense({ note: 'Lunch' });
    const recover = failQueries(new Error('Read failed'));
    await renderScreen(id);

    expect(await screen.findByText('Could not load the receipt.')).toBeOnTheScreen();
    expect(screen.queryByRole('button', { name: 'Edit' })).not.toBeOnTheScreen();
    recover();
    await user.press(screen.getByRole('button', { name: 'Retry' }));

    expect(await screen.findByText('Lunch')).toBeOnTheScreen();
    expect(screen.getByRole('button', { name: 'Edit' })).toBeEnabled();
    expect(screen.queryByText('Could not load the receipt.')).not.toBeOnTheScreen();
  });

  test('a failed refresh keeps the receipt, disables Edit, and Retry reads again', async () => {
    const user = userEvent.setup();
    const id = await addExpense({ note: 'Lunch' });
    await renderScreen(id);
    await screen.findByText('Lunch');

    const recover = failReadsAfterNextCommit(new Error('Refresh failed'));
    await act(() => changeNote(id, 'Dinner'));

    expect(await screen.findByText('Could not refresh the receipt.')).toBeOnTheScreen();
    expect(screen.getByText('Lunch')).toBeOnTheScreen();
    expect(screen.getByRole('button', { name: 'Edit' })).toBeDisabled();
    recover();
    await user.press(screen.getByRole('button', { name: 'Retry' }));

    expect(await screen.findByText('Dinner')).toBeOnTheScreen();
    expect(screen.queryByText('Could not refresh the receipt.')).not.toBeOnTheScreen();
    expect(screen.getByRole('button', { name: 'Edit' })).toBeEnabled();
  });

  test('a data change shows the new receipt and disables Edit while it reads', async () => {
    const id = await addExpense({ note: 'Lunch' });
    await renderScreen(id);
    await screen.findByText('Lunch');

    const refresh = holdQueriesAfterNextCommit();
    await act(() => changeNote(id, 'Dinner'));
    await waitFor(() => expect(screen.getByRole('button', { name: 'Edit' })).toBeDisabled());
    expect(screen.getByText('Lunch')).toBeOnTheScreen();

    await act(async () => refresh.release());
    expect(await screen.findByText('Dinner')).toBeOnTheScreen();
    expect(screen.getByRole('button', { name: 'Edit' })).toBeEnabled();
  });

  test('a refresh does not change an open form', async () => {
    const user = userEvent.setup();
    const id = await addExpense();
    const { client } = await renderScreen(id);
    await openEditor(user);
    await user.type(noteInput(), 'draft');

    await act(() => changeNote(id, 'Elsewhere'));
    await settled(client);

    expect(noteInput()).toHaveDisplayValue('draft');
    expect(mockHeader.title).toBe('Edit expense');
    await user.press(headerCancel());
    await chooseAlert('Discard');
    expect(screen.getByText('Elsewhere')).toBeOnTheScreen();
  });

  test('a receipt change during a pending read shows the new receipt, not a late old result', async () => {
    const user = userEvent.setup();
    const firstId = await addExpense({ note: 'First' });
    const secondId = await addExpense({ note: 'Second' });
    const first = holdQueries();
    await renderScreen(firstId, undefined, [secondId]);
    expect(screen.getByLabelText('Loading receipt')).toBeOnTheScreen();

    const second = holdQueries();
    await user.press(screen.getByRole('button', { name: `Open receipt ${secondId}` }));
    expect(screen.getByLabelText('Loading receipt')).toBeOnTheScreen();
    await act(async () => second.release());
    expect(await screen.findByText('Second')).toBeOnTheScreen();

    await act(async () => first.release());
    expect(screen.getByText('Second')).toBeOnTheScreen();
    expect(screen.queryByText('First')).not.toBeOnTheScreen();
  });

  test('a return to a receipt whose read failed reads again', async () => {
    const user = userEvent.setup();
    const back = await addExpense({ note: 'Back' });
    const other = await addExpense({ note: 'Other' });
    const recover = failQueries(new Error('Read failed'));
    await renderScreen(back, undefined, [back, other]);
    expect(await screen.findByText('Could not load the receipt.')).toBeOnTheScreen();

    recover();
    await user.press(screen.getByRole('button', { name: `Open receipt ${other}` }));
    expect(await screen.findByText('Other')).toBeOnTheScreen();
    await user.press(screen.getByRole('button', { name: `Open receipt ${back}` }));

    expect(await screen.findByText('Back')).toBeOnTheScreen();
    expect(screen.queryByText('Could not load the receipt.')).not.toBeOnTheScreen();
  });
});

describe('Transaction edit', () => {
  test('hardware back sees the current dirty draft, and Keep editing allows another confirmation', async () => {
    const user = userEvent.setup();
    await renderScreen(await addExpense());
    await openEditor(user);
    await user.type(noteInput(), 'draft');

    await pressHardwareBack();
    expect(lastAlert()?.[0]).toBe('Discard changes?');
    await chooseAlert('Keep editing');
    alert.mockClear();
    await pressHardwareBack();
    expect(lastAlert()?.[0]).toBe('Discard changes?');
    await chooseAlert('Discard');

    expect(mockHeader.title).toBe('Receipt');
    expect(screen.getByRole('button', { name: 'Edit' })).toBeOnTheScreen();
  });

  test('a navigation discard resumes the original action', async () => {
    const repeat = jest.fn();
    const user = userEvent.setup();
    await renderScreen(await addExpense());
    await openEditor(user);
    await user.type(screen.getByLabelText('Add a tag'), 'food');

    expect(preventRemove()[0]).toBe(true);
    await act(async () => preventRemove()[1]!({ data: { action: { type: 'GO_BACK' } }, repeat }));
    await chooseAlert('Discard');

    expect(repeat).toHaveBeenCalledTimes(1);
  });

  test('a clean Cancel returns to the receipt without confirmation', async () => {
    const user = userEvent.setup();
    await renderScreen(await addExpense());
    await openEditor(user);
    await user.press(headerCancel());

    expect(alert).not.toHaveBeenCalled();
    expect(mockHeader.title).toBe('Receipt');
  });

  test('a failed read after a committed save keeps the draft locked, and Retry receipt does not save again', async () => {
    const user = userEvent.setup();
    const id = await addExpense();
    await renderScreen(id);
    await openEditor(user);
    await user.type(noteInput(), 'draft');

    const recover = failReadsAfterNextCommit(new Error('Reload failed'));
    await user.press(screen.getByRole('button', { name: 'Save' }));

    expect(await screen.findByText(/Saved, but could not reload the receipt/)).toBeOnTheScreen();
    expect(noteInput()).toHaveDisplayValue('draft');
    expect(noteInput()).not.toBeEnabled();
    expect(preventRemove()[0]).toBe(false);
    recover();
    await user.press(screen.getByRole('button', { name: 'Retry receipt' }));

    // A second save of the same draft fails, because the stored note no longer matches.
    expect(await screen.findByText('draft')).toBeOnTheScreen();
    expect(mockHeader.title).toBe('Receipt');
    expect(screen.queryByText(/Reload before saving/)).not.toBeOnTheScreen();
  });

  test.each([
    ['header', (user: ReturnType<typeof userEvent.setup>) => user.press(headerCancel())],
    ['back', () => pressHardwareBack()],
  ])(
    'after a committed save and a failed read, an exit by %s shows the cached receipt with a refresh alert',
    async (_, exit) => {
      const user = userEvent.setup();
      await renderScreen(await addExpense({ note: 'old note' }));
      await openEditor(user);
      await user.clear(noteInput());
      await user.type(noteInput(), 'saved note');
      const recover = failReadsAfterNextCommit(new Error('Reload failed'));
      await user.press(screen.getByRole('button', { name: 'Save' }));
      await screen.findByText(/Saved, but could not reload the receipt/);

      await exit(user);

      expect(alert).not.toHaveBeenCalled();
      expect(mockHeader.title).toBe('Receipt');
      expect(screen.getByText('old note')).toBeOnTheScreen();
      expect(screen.getByText('Could not refresh the receipt.')).toBeOnTheScreen();
      expect(screen.getByRole('button', { name: 'Edit' })).toBeDisabled();
      recover();
      await user.press(screen.getByRole('button', { name: 'Retry' }));

      expect(await screen.findByText('saved note')).toBeOnTheScreen();
      await openEditor(user);
      expect(noteInput()).toHaveDisplayValue('saved note');
    },
  );

  test('a pending save blocks back and navigation, and a failed save keeps a draft that can save again', async () => {
    const repeat = jest.fn();
    const user = userEvent.setup();
    const id = await addExpense();
    await renderScreen(id);
    await openEditor(user);
    await user.type(noteInput(), 'draft');
    const save = holdQueries();
    await user.press(screen.getByRole('button', { name: 'Save' }));

    expect(preventRemove()[0]).toBe(true);
    await pressHardwareBack();
    await act(async () => preventRemove()[1]!({ data: { action: { type: 'GO_BACK' } }, repeat }));
    expect(alert).not.toHaveBeenCalled();
    expect(mockNavigation.dispatch).not.toHaveBeenCalled();
    expect(repeat).not.toHaveBeenCalled();
    expect(noteInput()).not.toBeEnabled();
    await act(async () => save.fail(new Error('Save failed')));

    expect(screen.getByText('Error: Save failed')).toBeOnTheScreen();
    expect(noteInput()).toHaveDisplayValue('draft');
    expect((await loadEditableTransaction(id))?.note).toBeNull();
    const reload = holdQueriesAfterNextCommit();
    await user.press(screen.getByRole('button', { name: 'Save' }));
    expect(screen.getByRole('button', { name: 'Save' })).toBeDisabled();
    expect(screen.queryByRole('button', { name: 'Retry' })).not.toBeOnTheScreen();
    await pressHardwareBack();
    expect(alert).not.toHaveBeenCalled();

    await act(async () => reload.release());
    expect(await screen.findByText('draft')).toBeOnTheScreen();
    expect(mockHeader.title).toBe('Receipt');
  });

  test('an invalid line item amount stays editable, and signed and zero items with quantities are saved', async () => {
    const user = userEvent.setup();
    const id = await addExpense();
    await renderScreen(id);
    expect(await screen.findByText('Line Items')).toBeOnTheScreen();
    expect(
      screen.queryByText('Line Items do not change the Transaction amount.'),
    ).not.toBeOnTheScreen();
    await openEditor(user);
    await user.press(screen.getByRole('button', { name: 'Line items' }));
    await user.press(screen.getByRole('button', { name: 'Add line item' }));
    await user.type(screen.getByLabelText('Line item 1 name'), 'Discount');
    await user.type(screen.getByLabelText('Line item 1 amount'), 'bad');
    expect(screen.getByRole('button', { name: 'Save' })).toBeDisabled();

    expect(mockHeader.title).toBe('Edit expense');
    await user.clear(screen.getByLabelText('Line item 1 amount'));
    await user.type(screen.getByLabelText('Line item 1 amount'), '-1.25');
    await user.type(screen.getByLabelText('Line item 1 quantity'), '2');
    await user.press(screen.getByRole('button', { name: 'Add line item' }));
    await user.type(screen.getByLabelText('Line item 2 name'), 'Free');
    await user.type(screen.getByLabelText('Line item 2 amount'), '0');
    await user.type(screen.getByLabelText('Add a tag'), 'food, weekly');
    await fireEvent(screen.getByLabelText('Exclude from reports'), 'valueChange', true);
    await user.press(screen.getByRole('button', { name: 'Save' }));
    expect(await screen.findByRole('button', { name: 'Edit' })).toBeEnabled();
    expect(screen.getByText('Line Items · 2')).toBeOnTheScreen();
    expect(screen.getByText('Line Items do not change the Transaction amount.')).toBeOnTheScreen();

    const saved = await loadEditableTransaction(id);
    expect(saved?.excludeFromReport).toBe(1);
    expect(saved?.tags.map((tag) => tag.name)).toEqual(['food', 'weekly']);
    expect(saved?.lineItems.map((item) => [item.name, item.amountMinor, item.quantity])).toEqual([
      ['Discount', -125, 2],
      ['Free', 0, null],
    ]);
  });

  test('the amount uses the calculator keypad and is saved', async () => {
    const user = userEvent.setup();
    const id = await addExpense();
    await renderScreen(id);
    await openEditor(user);
    const amount = () => screen.getByRole('button', { name: 'Amount' });
    expect(amount()).toHaveAccessibilityValue({ text: '10.00' });
    expect(preventRemove()[0]).toBe(false);

    await user.press(amount());
    for (const key of ['Clear calculation', '0', 'Done'])
      await user.press(screen.getByRole('button', { name: key }));
    expect(screen.getAllByText(/positive amount/)).toHaveLength(1);
    expect(screen.getByRole('alert')).toHaveTextContent(/positive amount/);
    expect(screen.getByRole('button', { name: 'Save' })).toBeDisabled();
    await user.press(amount());
    for (const key of ['Clear calculation', '1', '2', '.', '5', 'Done'])
      await user.press(screen.getByRole('button', { name: key }));

    expect(amount()).toHaveAccessibilityValue({ text: '12.50' });
    expect(preventRemove()[0]).toBe(true);
    await user.press(screen.getByRole('button', { name: 'Save' }));
    expect(await screen.findByRole('button', { name: 'Edit' })).toBeEnabled();
    expect((await loadEditableTransaction(id))?.amountMinor).toBe(1250);
  });

  test('the lending Person opens the person screen above the Receipt, and an amount edit can confirm overpaid credit', async () => {
    const user = userEvent.setup();
    const sam = await createPerson('Sam');
    const lent = await lendWithCash(sam.id, 'LEND', 1000);
    await lendWithCash(sam.id, 'RECEIVE_REPAYMENT', 600);
    await renderScreen(lent);
    await screen.findByText('Lent to Sam');
    expect(linkTarget(/Sam/)).toEqual({
      pathname: '/person',
      params: { id: sam.id, name: 'Sam' },
    });
    await openEditor(user);
    expect(screen.queryByLabelText('Exclude from reports')).not.toBeOnTheScreen();
    await editAmount(user, '5');
    await user.press(screen.getByRole('button', { name: 'Save' }));

    expect(lastAlert()?.[0]).toBe('Overpayment warning');
    expect(lastAlert()?.[1]).toContain('Sam');
    expect(lastAlert()?.[1]).toMatch(/Overpaid credit \$1\.00/);
    expect((await loadEditableTransaction(lent))?.amountMinor).toBe(1000);
    await chooseAlert('Save anyway');

    expect(await screen.findByRole('button', { name: 'Edit' })).toBeEnabled();
    expect((await loadEditableTransaction(lent))?.amountMinor).toBe(500);
  });
});

describe('Delete', () => {
  test('Delete on the receipt asks first, deletes, and closes without Not found', async () => {
    const user = userEvent.setup();
    const id = await addExpense({ note: 'Lunch' });
    const { client } = await renderScreen(id);

    await user.press(await screen.findByRole('button', { name: 'Delete expense' }));
    expect(lastAlert()?.[0]).toBe('Delete transaction?');
    expect(await loadEditableTransaction(id)).toMatchObject({ note: 'Lunch' });
    await chooseAlert('Delete');
    await settled(client);

    expect(await loadEditableTransaction(id)).toBeNull();
    expect(mockNavigation.goBack).toHaveBeenCalledTimes(1);
    expect(screen.queryByText(notFound)).not.toBeOnTheScreen();
    expect(screen.getByText('Lunch')).toBeOnTheScreen();
    expect(screen.getByRole('button', { name: 'Deleting…' })).toBeDisabled();
    expect(screen.getByRole('button', { name: 'Edit' })).toBeDisabled();
  });

  test('a pending Delete disables Edit and Delete and shows Deleting', async () => {
    const user = userEvent.setup();
    await renderScreen(await addExpense());
    await user.press(await screen.findByRole('button', { name: 'Delete expense' }));
    const pending = holdQueries();
    await chooseAlert('Delete');

    expect(screen.getByRole('button', { name: 'Deleting…' })).toBeDisabled();
    expect(screen.getByRole('button', { name: 'Edit' })).toBeDisabled();
    expect(mockNavigation.goBack).not.toHaveBeenCalled();
    await act(async () => pending.release());
    expect(mockNavigation.goBack).toHaveBeenCalledTimes(1);
  });

  test('Delete is disabled while the receipt refreshes and after a failed refresh', async () => {
    const user = userEvent.setup();
    await renderScreen(await addExpense());
    expect(await screen.findByRole('button', { name: 'Delete expense' })).toBeEnabled();

    const refresh = holdQueries();
    await act(async () => notifyDataChanged());
    await waitFor(() =>
      expect(screen.getByRole('button', { name: 'Delete expense' })).toBeDisabled(),
    );
    await act(async () => refresh.fail(new Error('Refresh failed')));

    expect(await screen.findByText('Could not refresh the receipt.')).toBeOnTheScreen();
    expect(screen.getByRole('button', { name: 'Delete expense' })).toBeDisabled();
    await user.press(screen.getByRole('button', { name: 'Retry' }));
    await waitFor(() =>
      expect(screen.getByRole('button', { name: 'Delete expense' })).toBeEnabled(),
    );
  });

  test('the edit form has no Delete', async () => {
    const user = userEvent.setup();
    await renderScreen(await addExpense());
    await openEditor(user);

    expect(mockHeader.title).toBe('Edit expense');
    expect(screen.queryByRole('button', { name: /^Delete/ })).not.toBeOnTheScreen();
  });

  test('a lending receipt names the lending transaction', async () => {
    const sam = await createPerson('Sam');
    await renderScreen(await lendWithCash(sam.id, 'LEND', 1000));

    expect(
      await screen.findByRole('button', { name: 'Delete lending transaction' }),
    ).toBeOnTheScreen();
  });

  test('a Valuation deletes from its receipt, and Edit Valuation has no Delete', async () => {
    const user = userEvent.setup();
    const [brokerage] = await addAccounts(investment('Brokerage'));
    await recordValuation(brokerage, 124000, day);
    const [{ id }] = await investmentHistory(brokerage);
    await renderScreen(id);

    await openEditor(user);
    expect(mockHeader.title).toBe('Edit Valuation');
    expect(screen.queryByRole('button', { name: 'Delete Valuation' })).not.toBeOnTheScreen();
    await user.press(headerCancel());

    await user.press(await screen.findByRole('button', { name: 'Delete Valuation' }));
    await chooseAlert('Delete');
    expect(mockNavigation.goBack).toHaveBeenCalledTimes(1);
    expect(await loadValuation(id)).toBeNull();
  });

  test('a Delete of lending principal confirms the overpaid credit before it deletes', async () => {
    const user = userEvent.setup();
    const sam = await createPerson('Sam');
    const lent = await lendWithCash(sam.id, 'LEND', 250);
    await lendWithCash(sam.id, 'RECEIVE_REPAYMENT', 250);
    await renderScreen(lent);
    await user.press(await screen.findByRole('button', { name: 'Delete lending transaction' }));
    await chooseAlert('Delete');

    expect(lastAlert()?.[0]).toBe('Overpayment warning');
    expect(lastAlert()?.[1]).toMatch(/Overpaid credit \$2\.50/);
    expect(mockNavigation.goBack).not.toHaveBeenCalled();
    expect(await loadEditableTransaction(lent)).toMatchObject({ amountMinor: 250 });
    await chooseAlert('Delete');

    expect(mockNavigation.goBack).toHaveBeenCalledTimes(1);
    expect(await loadEditableTransaction(lent)).toBeNull();
  });

  test('a failed Delete stays on the receipt', async () => {
    const user = userEvent.setup();
    const id = await addExpense();
    await renderScreen(id);
    await user.press(await screen.findByRole('button', { name: 'Delete expense' }));
    failCommits(new Error('Delete failed'));
    await chooseAlert('Delete');

    expect(lastAlert()?.[0]).toBe('Could not delete');
    expect(mockNavigation.goBack).not.toHaveBeenCalled();
    expect(screen.getByRole('button', { name: 'Delete expense' })).toBeEnabled();
    expect(screen.getByRole('button', { name: 'Edit' })).toBeEnabled();
    expect(await loadEditableTransaction(id)).toMatchObject({ amountMinor: 1000 });
  });
});

describe('Transfer', () => {
  test('a Transfer opens a read-only Transfer receipt with Edit', async () => {
    const user = userEvent.setup();
    await renderScreen(await addCashToBank());

    expect(await screen.findByText('Transfer · USD')).toBeOnTheScreen();
    expect(mockHeader.title).toBe('Receipt');
    await openEditor(user);

    expect(mockHeader.title).toBe('Edit transfer');
    expect(await screen.findByRole('button', { name: 'Amount' })).toHaveAccessibilityValue({
      text: '5.00',
    });
  });

  test('the transfer edit shows a skeleton while the accounts load', async () => {
    const user = userEvent.setup();
    await renderScreen(await addCashToBank());
    await screen.findByText('Transfer · USD');
    const read = holdQueries();
    await openEditor(user);

    expect(screen.getByLabelText('Loading accounts')).toBeOnTheScreen();
    expect(screen.queryByText('Loading accounts…')).not.toBeOnTheScreen();
    expect(headerCancel()).toBeEnabled();
    await act(async () => read.release());
    expect(await screen.findByRole('button', { name: 'Amount' })).toHaveAccessibilityValue({
      text: '5.00',
    });
  });

  test('a Transfer edit saves swapped accounts, amount, note and date, then shows the new receipt', async () => {
    const user = userEvent.setup();
    const id = await addCashToBank();
    await renderScreen(id);
    await openEditor(user);
    await editAmount(user, '7.5');
    await user.clear(noteInput());
    await user.type(noteInput(), 'rent');
    await user.press(
      within(screen.getByLabelText('Source account')).getByRole('button', { name: 'Bank, USD' }),
    );
    await user.press(
      within(screen.getByLabelText('Transfer destination')).getByRole('button', {
        name: 'Cash, USD',
      }),
    );
    await user.press(screen.getByRole('button', { name: 'Use 2 January 2024' }));
    await user.press(screen.getByRole('button', { name: 'Save' }));

    expect(await screen.findByText('rent')).toBeOnTheScreen();
    expect(mockHeader.title).toBe('Receipt');
    expect(await loadTransfer(id)).toMatchObject({
      amountMinor: 750,
      receivedAmountMinor: null,
      fromAccountName: 'Bank',
      toAccountName: 'Cash',
      note: 'rent',
      // 2 January 2024 is epoch day 19724.
      date: 19724,
    });
  });

  test('a committed Transfer save with a failed read locks the date and retries without saving again', async () => {
    const user = userEvent.setup();
    const id = await addCashToBank();
    await renderScreen(id);
    await openEditor(user);
    await editAmount(user, '9');
    const recover = failReadsAfterNextCommit(new Error('Reload failed'));
    await user.press(screen.getByRole('button', { name: 'Save' }));

    expect(await screen.findByText(/Saved, but could not reload the receipt/)).toBeOnTheScreen();
    expect(screen.getByRole('button', { name: 'Use 2 January 2024' })).toBeDisabled();
    expect(screen.getByRole('button', { name: 'Amount' })).not.toBeEnabled();
    recover();
    await user.press(screen.getByRole('button', { name: 'Retry receipt' }));

    expect(await screen.findByRole('button', { name: 'Edit' })).toBeEnabled();
    expect(mockHeader.title).toBe('Receipt');
    expect(screen.queryByText(/Reload before saving/)).not.toBeOnTheScreen();
    expect((await loadTransfer(id))?.amountMinor).toBe(900);
  });

  test('the destination choices include other currencies and leave out the source', async () => {
    const user = userEvent.setup();
    await renderScreen(await addCashToBank());
    await openEditor(user);
    await screen.findByRole('button', { name: 'Amount' });
    const destination = within(screen.getByLabelText('Transfer destination'));
    expect(destination.getByRole('button', { name: 'Bank, USD' })).toBeOnTheScreen();
    expect(destination.getByRole('button', { name: 'Card, EUR' })).toBeOnTheScreen();
    expect(destination.queryByRole('button', { name: 'Cash, USD' })).not.toBeOnTheScreen();
  });

  test('a dirty Transfer edit asks before it discards, and a clean Cancel does not', async () => {
    const user = userEvent.setup();
    await renderScreen(await addCashToBank());
    await openEditor(user);
    await screen.findByRole('button', { name: 'Amount' });
    await user.press(headerCancel());
    expect(alert).not.toHaveBeenCalled();
    expect(mockHeader.title).toBe('Receipt');

    await openEditor(user);
    await editAmount(user, '9');
    await pressHardwareBack();
    expect(lastAlert()?.[0]).toBe('Discard changes?');
    await chooseAlert('Discard');
    expect(mockHeader.title).toBe('Receipt');
  });

  test('a Transfer receipt can delete the Transfer', async () => {
    const user = userEvent.setup();
    const id = await addCashToBank();
    await renderScreen(id);
    await user.press(await screen.findByRole('button', { name: 'Delete transfer' }));
    await chooseAlert('Delete');

    expect(mockNavigation.goBack).toHaveBeenCalledTimes(1);
    expect(await loadTransfer(id)).toBeNull();
  });

  test('a failed Transfer save keeps the draft editable', async () => {
    const user = userEvent.setup();
    const id = await addCashToBank();
    await renderScreen(id);
    await openEditor(user);
    await editAmount(user, '9');
    failCommits(new Error('Save failed'));
    await user.press(screen.getByRole('button', { name: 'Save' }));

    expect(await screen.findByText('Error: Save failed')).toBeOnTheScreen();
    expect(screen.getByRole('button', { name: 'Use 2 January 2024' })).toBeEnabled();
    expect(screen.getByRole('button', { name: 'Amount' })).toHaveAccessibilityValue({
      text: '9.00',
    });
    expect(mockHeader.title).toBe('Edit transfer');
    expect((await loadTransfer(id))?.amountMinor).toBe(500);
  });

  test('a cross-Currency receipt derives its rate and edit treats both saved amounts as typed', async () => {
    const user = userEvent.setup();
    const [euro] = await addAccounts(liquid('Euro', '0', 'EUR'));
    const id = await addCashToBank({ toAccountId: euro, receivedAmountMinor: 1000 });
    await renderScreen(id);
    expect(await screen.findByText('Transfer · USD → EUR')).toBeOnTheScreen();
    expect(screen.getByText('1 USD = 2.00 EUR')).toBeOnTheScreen();
    expect(screen.getByText(/10.00 received/)).toBeOnTheScreen();
    await openEditor(user);
    await waitFor(() => expect(screen.getByRole('button', { name: 'Cash pays' })).toBeEnabled());
    expect(screen.getByText('2.00')).toBeOnTheScreen();
    expect(screen.queryByText(/\(from /)).not.toBeOnTheScreen();
    await user.press(screen.getByRole('button', { name: 'Cash pays' }));
    await user.press(screen.getByRole('button', { name: '9' }));
    await user.press(screen.getByRole('button', { name: 'Done' }));
    expect(screen.getByRole('button', { name: 'Euro receives' })).toHaveAccessibilityValue({
      text: '10.00',
    });
    expect(screen.getByText('1.1111')).toBeOnTheScreen();
    await user.press(screen.getByRole('button', { name: 'Rate' }));
    await user.press(screen.getByRole('button', { name: '4' }));
    await user.press(screen.getByRole('button', { name: 'Done' }));
    expect(screen.getByRole('button', { name: 'Cash pays' })).toHaveAccessibilityValue({
      text: '2.50',
    });
    await user.press(screen.getByRole('button', { name: 'Save' }));

    expect(await screen.findByRole('button', { name: 'Edit' })).toBeEnabled();
    expect(await loadTransfer(id)).toMatchObject({ amountMinor: 250, receivedAmountMinor: 1000 });
  });

  test('opening and closing a rounded rate leaves both saved amounts unchanged', async () => {
    const user = userEvent.setup();
    const [euro] = await addAccounts(liquid('Euro', '0', 'EUR'));
    await renderScreen(
      await addCashToBank({
        amountMinor: 100000000,
        receivedAmountMinor: 100000001,
        toAccountId: euro,
      }),
    );
    await openEditor(user);
    await waitFor(() => expect(screen.getByRole('button', { name: 'Rate' })).toBeEnabled());
    await user.press(screen.getByRole('button', { name: 'Rate' }));
    await user.press(screen.getByRole('button', { name: 'Done' }));
    expect(screen.getByRole('button', { name: 'Cash pays' })).toHaveAccessibilityValue({
      text: '1000000.00',
    });
    expect(screen.getByRole('button', { name: 'Euro receives' })).toHaveAccessibilityValue({
      text: '1000000.01',
    });
    await user.press(headerCancel());
    expect(alert).not.toHaveBeenCalled();
  });

  test('a failed Account read in the edit form can retry', async () => {
    const user = userEvent.setup();
    await renderScreen(await addCashToBank());
    await screen.findByText('Transfer · USD');
    const recover = failQueries(new Error('Accounts unavailable'), { table: 'accounts' });
    await openEditor(user);
    const retry = await screen.findByRole('button', { name: 'Retry accounts' });
    recover();
    await user.press(retry);

    expect(await screen.findByRole('button', { name: 'Amount' })).toHaveAccessibilityValue({
      text: '5.00',
    });
  });

  test('a failed Account refresh keeps Save and the draft available and can retry', async () => {
    const user = userEvent.setup();
    await renderScreen(await addCashToBank());
    await openEditor(user);
    await editAmount(user, '9');
    await user.clear(noteInput());
    await user.type(noteInput(), 'Keep draft');
    const refresh = holdQueries();
    await act(async () => notifyDataChanged());
    expect(screen.getByRole('button', { name: 'Save' })).toBeEnabled();
    await act(async () => refresh.fail(new Error('Refresh failed')));

    expect(await screen.findByRole('button', { name: 'Retry accounts' })).toBeOnTheScreen();
    expect(screen.getByRole('button', { name: 'Amount' })).toHaveAccessibilityValue({
      text: '9.00',
    });
    expect(noteInput()).toHaveDisplayValue('Keep draft');
    await user.press(screen.getByRole('button', { name: 'Retry accounts' }));
    await waitFor(() =>
      expect(screen.queryByRole('button', { name: 'Retry accounts' })).not.toBeOnTheScreen(),
    );
    expect(screen.getByRole('button', { name: 'Save' })).toBeEnabled();
  });
});

describe('Write-off', () => {
  /** Lends 5.00 to Sam, and writes all of it off. Returns the ids of the Write-off and Sam. */
  async function addWriteOff() {
    const sam = await createPerson('Sam');
    await lendWithCash(sam.id, 'LEND', 500);
    const id = await addLending({
      date: day,
      personId: sam.id,
      kind: 'WRITE_OFF_LENT',
      amountMinor: 500,
      currencyCode: 'USD',
      note: 'Agreed',
    });
    return { id, samId: sam.id };
  }

  test('a write-off opens in Receipt without a Transaction or report field', async () => {
    const { id, samId } = await addWriteOff();
    await renderScreen(id, 'write-off');

    expect(await screen.findByText('No Account movement')).toBeOnTheScreen();
    expect(screen.getByText('Wrote off what Sam owes')).toBeOnTheScreen();
    expect(linkTarget(/Sam/)).toEqual({
      pathname: '/person',
      params: { id: samId, name: 'Sam' },
    });
    expect(screen.queryByText('Reports')).not.toBeOnTheScreen();
  });

  test('an edit that adds overpaid credit asks first, then saves and shows the new receipt', async () => {
    const user = userEvent.setup();
    const { id } = await addWriteOff();
    await renderScreen(id, 'write-off');
    await openEditor(user);
    expect(mockHeader.title).toBe('Edit write-off');
    await editAmount(user, '7');
    await user.type(noteInput(), ' in full');
    await user.press(screen.getByRole('button', { name: 'Save' }));

    expect(lastAlert()?.[0]).toBe('Overpayment warning');
    expect(lastAlert()?.[1]).toMatch(/Overpaid credit \$2\.00/);
    expect((await loadLendingEntry(id))?.amountMinor).toBe(500);
    await chooseAlert('Write off anyway');

    expect(await screen.findByRole('button', { name: 'Edit' })).toBeEnabled();
    expect(mockHeader.title).toBe('Receipt');
    expect(screen.getByText('Agreed in full')).toBeOnTheScreen();
    expect(await loadLendingEntry(id)).toMatchObject({ amountMinor: 700, note: 'Agreed in full' });
  });

  test('Cancel on the overpaid credit warning keeps the draft and saves nothing', async () => {
    const user = userEvent.setup();
    const { id } = await addWriteOff();
    await renderScreen(id, 'write-off');
    await openEditor(user);
    await editAmount(user, '7');
    await user.press(screen.getByRole('button', { name: 'Save' }));
    await chooseAlert('Cancel');

    expect(mockHeader.title).toBe('Edit write-off');
    expect(screen.getByRole('button', { name: 'Amount' })).toHaveAccessibilityValue({
      text: '7.00',
    });
    expect(screen.getByRole('button', { name: 'Save' })).toBeEnabled();
    expect((await loadLendingEntry(id))?.amountMinor).toBe(500);
  });

  test('Delete asks first, deletes the write-off and closes', async () => {
    const user = userEvent.setup();
    const { id } = await addWriteOff();
    await renderScreen(id, 'write-off');
    await user.press(await screen.findByRole('button', { name: 'Delete write-off' }));

    expect(lastAlert()?.[0]).toBe('Delete write-off?');
    expect(await loadLendingEntry(id)).toMatchObject({ amountMinor: 500, note: 'Agreed' });
    await chooseAlert('Delete');

    expect(mockNavigation.goBack).toHaveBeenCalledTimes(1);
    expect(await loadLendingEntry(id)).toBeUndefined();
  });
});

describe('Split and reimbursement', () => {
  test('a split expense shows its shares and a collapsed list of linked reimbursements', async () => {
    const user = userEvent.setup();
    const rafi = await createPerson('Rafi');
    const expense = await addExpense({ shares: [{ personId: rafi.id, amountMinor: 400 }] });
    const reimbursement = await addReimbursement(expense, rafi.id, 150);
    await renderScreen(expense);

    expect(await screen.findByText('Split · USD')).toBeOnTheScreen();
    expect(screen.getByText('Rafi')).toBeOnTheScreen();
    const panel = screen.getByRole('button', { name: 'Reimbursements · 1' });
    expect(panel).not.toBeExpanded();
    expect(screen.queryByText('Reimbursement from Rafi ›')).not.toBeOnTheScreen();

    await user.press(panel);
    expect(screen.getByText('Reimbursement from Rafi ›')).toBeOnTheScreen();
    expect(linkTarget(/Reimbursement from Rafi/)).toEqual({
      pathname: '/transaction/[id]',
      params: { id: String(reimbursement) },
    });
  });

  test.each([false, true])(
    'a reimbursement links back to its expense and respects report exclusion %s',
    async (excludeFromReport) => {
      const user = userEvent.setup();
      const rafi = await createPerson('Rafi');
      const expense = await addExpense({
        note: 'Dinner',
        excludeFromReport,
        shares: [{ personId: rafi.id, amountMinor: 400 }],
      });
      await renderScreen(await addReimbursement(expense, rafi.id, 150));

      expect(await screen.findByText('Reimbursement from Rafi')).toBeOnTheScreen();
      expect(screen.getByText('Reimbursement for')).toBeOnTheScreen();
      expect(
        screen.getByText(excludeFromReport ? 'Excluded from reports' : /^Lowers Food in /),
      ).toBeOnTheScreen();
      await user.press(screen.getByRole('button', { name: /^Dinner, Food/ }));
      expect(mockRouterPush).toHaveBeenCalledWith({
        pathname: '/transaction/[id]',
        params: { id: String(expense) },
      });
    },
  );

  test('a failed Account picker keeps the Expense draft and the Category picker usable', async () => {
    const user = userEvent.setup();
    const travel = await addCategory('Travel', 'EXPENSE');
    const id = await addExpense();
    await renderScreen(id);
    await screen.findByRole('button', { name: 'Edit' });
    const recover = failQueries(new Error('Accounts unavailable'), { table: 'accounts' });
    await openEditor(user);
    await user.press(await screen.findByRole('button', { name: 'Travel' }));
    expect(screen.getByRole('button', { name: 'Save' })).toBeEnabled();
    await user.type(noteInput(), 'Trip');
    const retry = await screen.findByRole('button', { name: 'Retry accounts' });
    recover();
    await user.press(retry);

    expect(
      await screen.findByRole('button', { name: 'Cash, USD', selected: true }),
    ).toBeOnTheScreen();
    expect(noteInput()).toHaveDisplayValue('Trip');
    await user.press(screen.getByRole('button', { name: 'Save' }));
    expect(await screen.findByText('Trip')).toBeOnTheScreen();
    expect(await loadEditableTransaction(id)).toMatchObject({
      accountId: cash,
      categoryId: travel,
    });
  });

  test('a reimbursed split locks the person chip but lets the user reduce the share', async () => {
    const user = userEvent.setup();
    const rafi = await createPerson('Rafi');
    const id = await addExpense({ shares: [{ personId: rafi.id, amountMinor: 400 }] });
    await addReimbursement(id, rafi.id, 300);
    await renderScreen(id);
    await openEditor(user);
    await user.press(await screen.findByRole('button', { name: 'Rafi, Locked', selected: true }));
    expect(lastAlert()?.[0]).toBe('Person has linked reimbursements');
    await fireEvent.changeText(screen.getByLabelText('Share for Rafi'), '2');
    expect(screen.getByText(/Rafi already paid/)).toBeOnTheScreen();
    expect(screen.queryByRole('button', { name: 'Card, EUR' })).not.toBeOnTheScreen();
    await user.press(screen.getByRole('button', { name: 'Save' }));

    expect(await screen.findByRole('button', { name: 'Edit' })).toBeEnabled();
    expect((await loadEditableTransaction(id))?.shares).toEqual([
      expect.objectContaining({ personId: rafi.id, amountMinor: 200 }),
    ]);
  });

  test('adding a split to an Expense filters Accounts to its Currency', async () => {
    const user = userEvent.setup();
    await createPerson('Rafi');
    await renderScreen(await addExpense());
    await openEditor(user);
    expect(await screen.findByRole('button', { name: 'Card, EUR' })).toBeOnTheScreen();
    await user.press(screen.getByRole('button', { name: 'Split with people' }));
    await user.press(await screen.findByRole('button', { name: 'Rafi' }));
    expect(screen.queryByRole('button', { name: 'Card, EUR' })).not.toBeOnTheScreen();
  });

  test('unlinking an excluded reimbursement requires an Income Category', async () => {
    const user = userEvent.setup();
    const salary = await addCategory('Salary', 'INCOME');
    const expense = await addExpense({ excludeFromReport: true });
    const id = await addReimbursement(expense, null, 150);
    await renderScreen(id);
    expect(await screen.findByRole('button', { name: 'Delete reimbursement' })).toBeOnTheScreen();
    await openEditor(user);
    expect(mockHeader.title).toBe('Edit reimbursement');
    expect(screen.getByLabelText('Exclude from reports')).toBeDisabled();
    expect(screen.getByText('Excluded from reports, like the linked expense.')).toBeOnTheScreen();
    expect(screen.queryByRole('button', { name: 'Card, EUR' })).not.toBeOnTheScreen();

    await user.press(screen.getByRole('button', { name: 'Remove link (convert to Income)' }));
    expect(mockHeader.title).toBe('Edit income');
    expect(screen.getByRole('button', { name: 'Save' })).toBeDisabled();
    await user.press(await screen.findByRole('button', { name: 'Salary' }));
    await user.press(screen.getByRole('button', { name: 'Save' }));

    expect(await screen.findByRole('button', { name: 'Delete income' })).toBeOnTheScreen();
    expect(await loadEditableTransaction(id)).toMatchObject({
      kind: 'INCOME',
      categoryId: salary,
      reimbursement: null,
    });
  });

  test('Split evenly updates a share field even when blur did not fire', async () => {
    const user = userEvent.setup();
    const rafi = await createPerson('Rafi');
    await renderScreen(await addExpense({ shares: [{ personId: rafi.id, amountMinor: 400 }] }));
    await openEditor(user);
    const field = screen.getByLabelText('Share for Rafi');
    await fireEvent.changeText(field, '3');
    expect(field).toHaveDisplayValue('3');
    await user.press(screen.getByRole('button', { name: 'Split evenly' }));
    expect(field).toHaveDisplayValue('5.00');
  });
});

test('the edit form of a Dividend offers only Dividend destinations', async () => {
  const user = userEvent.setup();
  const [fund] = await addAccounts(investment('Fund'));
  await renderScreen(
    await addExpense({ type: 'INCOME', categoryId: null, investmentAccountId: fund }),
  );
  expect(await screen.findByText('Dividend from Fund')).toBeOnTheScreen();
  await openEditor(user);
  expect(await screen.findByRole('button', { name: 'Bank, USD' })).toBeOnTheScreen();
  expect(screen.queryByRole('button', { name: 'Card, EUR' })).not.toBeOnTheScreen();
});

describe('Tags', () => {
  /** Adds a Food Expense from Cash with these tags, and returns its id. */
  const addTagged = (tagText: string, input: Partial<QuickAdd> = {}) =>
    addedId(() =>
      addQuickTransaction(
        {
          type: 'EXPENSE',
          amountMinor: 1000,
          accountId: cash,
          categoryId: food,
          date: dateFromEpochDay(day),
          note: 'Dinner',
          ...input,
        },
        tagText,
      ),
    );
  const tagId = async (id: number, name: string) =>
    required(required(await loadEditableTransaction(id)).tags.find((tag) => tag.name === name)).id;

  test('each tag is a chip that opens the Transactions with only that tag', async () => {
    const user = userEvent.setup();
    const id = await addTagged('japan-trip, food');
    await renderScreen(id);

    expect(await screen.findByRole('button', { name: '#japan-trip' })).toBeOnTheScreen();
    await user.press(screen.getByRole('button', { name: '#food' }));

    expect(mockRouterPush).toHaveBeenCalledWith({
      pathname: '/transactions',
      params: { tagId: String(await tagId(id, 'food')) },
    });
  });

  test('a Transfer shows its tags as chips too', async () => {
    const user = userEvent.setup();
    const id = await addCashToBank({ tagText: 'savings' });
    await renderScreen(id);

    await user.press(await screen.findByRole('button', { name: '#savings' }));
    expect(mockRouterPush).toHaveBeenCalledWith({
      pathname: '/transactions',
      params: { tagId: String(required(required(await loadTransfer(id)).tags[0]).id) },
    });
  });

  test('a Transaction with no tags says so, with no chips', async () => {
    await renderScreen(await addTagged(''));

    expect(await screen.findByText('No tags')).toBeOnTheScreen();
    expect(screen.queryByRole('button', { name: /^#/ })).not.toBeOnTheScreen();
  });

  test('the card of the reimbursed Expense shows the tags of the Expense', async () => {
    const rafi = await createPerson('Rafi');
    const expense = await addTagged('office, reimbursable, client', {
      shares: [{ personId: rafi.id, amountMinor: 400 }],
    });
    await renderScreen(await addReimbursement(expense, rafi.id, 150));

    const card = await screen.findByRole('button', { name: /^Dinner, Food/ });
    expect(card).toHaveAccessibleName(/Tags: office, reimbursable, client$/);
    expect(within(card).getByText('#office')).toBeOnTheScreen();
    expect(within(card).getByText('+1')).toBeOnTheScreen();
  });
});
