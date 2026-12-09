import { createContext, useState, type ReactElement, type ReactNode } from 'react';
import { act, fireEvent, screen, userEvent, waitFor, within } from '@testing-library/react-native';
import { Alert, BackHandler, Pressable } from 'react-native';
import { usePreventRemove } from 'expo-router/react-navigation';
import { SafeAreaProvider } from 'react-native-safe-area-context';
import { listCategoriesByRecentUse, type ManagedCategory } from '@/lib/categories';
import { listAccounts, type Account } from '@/lib/database';
import { notifyDataChanged } from '@/lib/data-changes';
import { loadValuation } from '@/lib/investments';
import {
  deleteLendingEntry,
  listPeople,
  loadLendingEntry,
  saveLendingEntry,
  type LendingEntry,
} from '@/lib/lending';
import type { LendingTotal } from '@/lib/lending-totals';
import { deleteTransaction } from '@/lib/transaction-delete';
import {
  loadEditableTransaction,
  saveTransactionEdit,
  type EditableTransaction,
} from '@/lib/transaction-edit';
import { loadFirstTransferRate } from '@/lib/transfer-rate-store';
import { loadTransfer, saveTransferEdit, type EditableTransfer } from '@/lib/transfers';
import { reimbursementReceipt } from '@/features/home/read-home';
import type { ListRow } from '@/features/home/list';
import { renderWithQueries } from '@/test/render-with-queries';
import TransactionScreen from './screen';
import { emptyCardSettings } from '@/lib/account-kind';

type HeaderOptions = {
  title?: string;
  headerLeft?: () => ReactElement;
  headerRight?: () => ReactElement;
};
const MockParamsContext = createContext<{ id?: string; kind?: string }>({});
let mockHeader: HeaderOptions = {};
const mockNavigation = { dispatch: jest.fn(), goBack: jest.fn() };
const mockRouterPush = jest.fn();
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
jest.mock('@/lib/database', () => {
  const actual = jest.requireActual<typeof import('@/lib/database')>('@/lib/database');
  return {
    epochDay: actual.epochDay,
    dateFromEpochDay: actual.dateFromEpochDay,
    listAccounts: jest.fn(),
  };
});
jest.mock('@/lib/investments', () => ({
  loadValuation: jest.fn().mockResolvedValue(null),
  saveValuationEdit: jest.fn(),
}));
jest.mock('@/lib/lending', () => ({
  loadLendingEntry: jest.fn(),
  listPeople: jest.fn(async () => []),
  listLendingTotals: jest.fn(async () => []),
  saveLendingEntry: jest.fn(),
  deleteLendingEntry: jest.fn(),
}));
jest.mock('@/lib/categories', () => ({ listCategoriesByRecentUse: jest.fn(async () => []) }));
jest.mock('@/features/home/read-home', () => ({ reimbursementReceipt: jest.fn() }));
jest.mock('@/lib/transaction-edit', () => ({
  loadEditableTransaction: jest.fn(),
  saveTransactionEdit: jest.fn(),
}));
jest.mock('@/lib/transfer-rate-store', () => ({ loadFirstTransferRate: jest.fn() }));
jest.mock('@/lib/credit-cards', () => ({ creditCardBills: jest.fn(async () => []) }));
jest.mock('@/lib/transfers', () => ({ loadTransfer: jest.fn(), saveTransferEdit: jest.fn() }));
jest.mock('@/lib/transaction-delete', () => ({ deleteTransaction: jest.fn() }));
jest.mock('react-native-worklets', () => jest.requireActual('react-native-worklets/src/mock'));
jest.mock('react-native-reanimated', () => jest.requireActual('react-native-reanimated/mock'));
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

const transaction: EditableTransaction = {
  id: 1,
  type: 'EXPENSE',
  kind: 'EXPENSE',
  shares: [],
  payments: [],
  reimbursement: null,
  amountMinor: 1000,
  currencyCode: 'USD',
  date: 20000,
  accountId: 1,
  categoryId: 3,
  accountName: 'Cash',
  categoryName: 'Food',
  note: '',
  tags: [],
  lineItems: [],
  excludeFromReport: 0,
  reportExclusionLocked: 0,
};
const transfer: EditableTransfer = {
  id: 1,
  type: 'TRANSFER',
  receivedAmountMinor: null,
  destinationCurrencyCode: 'USD',
  amountMinor: 500,
  date: 20000,
  fromAccountId: 1,
  fromAccountName: 'Cash',
  toAccountId: 2,
  toAccountName: 'Bank',
  currencyCode: 'USD',
  note: 'move',
  tags: [],
};
const accounts: Account[] = [
  { id: 1, name: 'Cash', currencyCode: 'USD', isFavorite: 0, archived: false, kind: 'LIQUID' },
  { id: 2, name: 'Bank', currencyCode: 'USD', isFavorite: 0, archived: false, kind: 'LIQUID' },
  {
    id: 3,
    name: 'Card',
    currencyCode: 'EUR',
    isFavorite: 0,
    archived: false,
    kind: 'CREDIT_CARD',
    card: emptyCardSettings,
  },
];

const safeArea = {
  frame: { x: 0, y: 0, width: 390, height: 844 },
  insets: { top: 0, left: 0, right: 0, bottom: 0 },
};

/** Renders the screen with a route param that test buttons can change. */
function Route({ initialId, kind }: { initialId: string; kind?: string }) {
  const [id, setId] = useState(initialId);
  return (
    <MockParamsContext value={{ id, kind }}>
      <SafeAreaProvider initialMetrics={safeArea}>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel="Open receipt 2"
          onPress={() => setId('2')}
        />
        <Pressable
          accessibilityRole="button"
          accessibilityLabel="Open receipt 1"
          onPress={() => setId('1')}
        />
        <TransactionScreen />
      </SafeAreaProvider>
    </MockParamsContext>
  );
}

let alert: jest.SpyInstance<ReturnType<typeof Alert.alert>, Parameters<typeof Alert.alert>>;
type HardwareBackHandler = Parameters<typeof BackHandler.addEventListener>[1];
let hardwareBackHandlers: HardwareBackHandler[] = [];
beforeEach(() => {
  for (const mock of [
    loadEditableTransaction,
    saveTransactionEdit,
    loadTransfer,
    saveTransferEdit,
    deleteTransaction,
    listAccounts,
    usePreventRemove,
    mockNavigation.dispatch,
    mockNavigation.goBack,
    mockRouterPush,
    reimbursementReceipt,
  ])
    jest.mocked(mock).mockReset();
  jest.mocked(loadEditableTransaction).mockResolvedValue(transaction);
  jest.mocked(loadTransfer).mockResolvedValue(null);
  jest.mocked(listAccounts).mockResolvedValue(accounts);
  jest.mocked(listCategoriesByRecentUse).mockReset().mockResolvedValue([]);
  jest.mocked(listPeople).mockReset().mockResolvedValue([]);
  jest.mocked(loadValuation).mockReset().mockResolvedValue(null);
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

async function renderScreen(id = '1', kind?: string) {
  const view = await renderWithQueries(<Route initialId={id} kind={kind} />);
  return view;
}

test('first load shows a skeleton, then the receipt with Edit', async () => {
  const read = Promise.withResolvers<EditableTransaction | null>();
  jest.mocked(loadEditableTransaction).mockReturnValue(read.promise);
  await renderScreen();

  expect(screen.getByLabelText('Loading receipt')).toBeOnTheScreen();
  expect(mockHeader.title).toBe('Receipt');
  expect(screen.queryByRole('button', { name: 'Edit' })).not.toBeOnTheScreen();
  await act(async () => read.resolve({ ...transaction, note: 'Lunch' }));

  expect(screen.queryByLabelText('Loading receipt')).not.toBeOnTheScreen();
  expect(screen.getByText('Lunch')).toBeOnTheScreen();
  expect(screen.getByRole('button', { name: 'Edit' })).toBeEnabled();
});

const noteInput = () => screen.getByLabelText('Note');
const headerCancel = () => screen.getAllByRole('button', { name: 'Cancel' })[0];
const preventRemove = () => jest.mocked(usePreventRemove).mock.calls.at(-1)!;

async function chooseAlert(label: string) {
  const button = alert.mock.calls.at(-1)?.[2]?.find((item) => item.text === label);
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

describe('reads', () => {
  test('an invalid id shows Not found without a read', async () => {
    await renderScreen('abc');

    expect(screen.getByText('Transaction not found or cannot be viewed here.')).toBeOnTheScreen();
    expect(loadEditableTransaction).not.toHaveBeenCalled();
  });

  test('a missing Transaction shows Not found', async () => {
    jest.mocked(loadEditableTransaction).mockResolvedValue(null);
    await renderScreen();

    expect(
      await screen.findByText('Transaction not found or cannot be viewed here.'),
    ).toBeOnTheScreen();
    expect(screen.queryByRole('button', { name: 'Edit' })).not.toBeOnTheScreen();
  });

  test('a failed load shows an error, and Retry shows the receipt', async () => {
    const user = userEvent.setup();
    jest.mocked(loadEditableTransaction).mockRejectedValueOnce(new Error('Read failed'));
    await renderScreen();

    expect(await screen.findByText('Could not load the receipt.')).toBeOnTheScreen();
    expect(screen.queryByRole('button', { name: 'Edit' })).not.toBeOnTheScreen();
    await user.press(screen.getByRole('button', { name: 'Retry' }));

    expect(await screen.findByRole('button', { name: 'Edit' })).toBeOnTheScreen();
    expect(screen.queryByText('Could not load the receipt.')).not.toBeOnTheScreen();
  });

  test('a failed refresh keeps the receipt, disables Edit, and Retry reads again', async () => {
    const user = userEvent.setup();
    jest.mocked(loadEditableTransaction).mockResolvedValue({ ...transaction, note: 'Lunch' });
    await renderScreen();
    await screen.findByText('Lunch');

    jest.mocked(loadEditableTransaction).mockRejectedValue(new Error('Refresh failed'));
    await act(async () => notifyDataChanged());

    expect(await screen.findByText('Could not refresh the receipt.')).toBeOnTheScreen();
    expect(screen.getByText('Lunch')).toBeOnTheScreen();
    expect(screen.getByRole('button', { name: 'Edit' })).toBeDisabled();
    jest.mocked(loadEditableTransaction).mockResolvedValue({ ...transaction, note: 'Dinner' });
    await user.press(screen.getByRole('button', { name: 'Retry' }));

    expect(await screen.findByText('Dinner')).toBeOnTheScreen();
    expect(screen.queryByText('Could not refresh the receipt.')).not.toBeOnTheScreen();
    expect(screen.getByRole('button', { name: 'Edit' })).toBeEnabled();
  });

  test('a data change shows the new receipt and disables Edit while it reads', async () => {
    jest.mocked(loadEditableTransaction).mockResolvedValue({ ...transaction, note: 'Lunch' });
    await renderScreen();
    await screen.findByText('Lunch');

    const refresh = Promise.withResolvers<EditableTransaction | null>();
    jest.mocked(loadEditableTransaction).mockReturnValue(refresh.promise);
    await act(async () => notifyDataChanged());
    await waitFor(() => expect(screen.getByRole('button', { name: 'Edit' })).toBeDisabled());

    await act(async () => refresh.resolve({ ...transaction, note: 'Dinner' }));
    expect(await screen.findByText('Dinner')).toBeOnTheScreen();
    expect(screen.getByRole('button', { name: 'Edit' })).toBeEnabled();
  });

  test('a refresh does not change an open form', async () => {
    const user = userEvent.setup();
    await renderScreen();
    await openEditor(user);
    await user.type(noteInput(), 'draft');

    jest.mocked(loadEditableTransaction).mockResolvedValue({ ...transaction, note: 'Elsewhere' });
    await act(async () => notifyDataChanged());
    await waitFor(() => expect(loadEditableTransaction).toHaveBeenCalledTimes(2));

    expect(noteInput()).toHaveDisplayValue('draft');
    expect(mockHeader.title).toBe('Edit expense');
  });

  test('a receipt change during a pending read shows the new receipt, not a late old result', async () => {
    const user = userEvent.setup();
    const first = Promise.withResolvers<EditableTransaction | null>();
    const second = Promise.withResolvers<EditableTransaction | null>();
    jest
      .mocked(loadEditableTransaction)
      .mockImplementation((id) => (id === 1 ? first.promise : second.promise));
    await renderScreen();
    expect(screen.getByLabelText('Loading receipt')).toBeOnTheScreen();

    await user.press(screen.getByRole('button', { name: 'Open receipt 2' }));
    expect(screen.getByLabelText('Loading receipt')).toBeOnTheScreen();
    await act(async () => second.resolve({ ...transaction, id: 2, note: 'Second' }));
    expect(await screen.findByText('Second')).toBeOnTheScreen();

    await act(async () => first.resolve({ ...transaction, note: 'First' }));
    expect(screen.getByText('Second')).toBeOnTheScreen();
    expect(screen.queryByText('First')).not.toBeOnTheScreen();
  });

  test('a return to a receipt whose read failed reads again', async () => {
    const user = userEvent.setup();
    jest.mocked(loadEditableTransaction).mockRejectedValueOnce(new Error('Read failed'));
    await renderScreen();
    expect(await screen.findByText('Could not load the receipt.')).toBeOnTheScreen();

    jest.mocked(loadEditableTransaction).mockResolvedValue({ ...transaction, note: 'Back' });
    await user.press(screen.getByRole('button', { name: 'Open receipt 2' }));
    expect(await screen.findByText('Back')).toBeOnTheScreen();
    await user.press(screen.getByRole('button', { name: 'Open receipt 1' }));

    expect(await screen.findByText('Back')).toBeOnTheScreen();
    expect(screen.queryByText('Could not load the receipt.')).not.toBeOnTheScreen();
  });
});

describe('Transaction edit', () => {
  test('hardware back sees the current dirty draft, and Keep editing allows another confirmation', async () => {
    const user = userEvent.setup();
    await renderScreen();
    await openEditor(user);
    await user.type(noteInput(), 'draft');

    await pressHardwareBack();
    expect(alert.mock.calls.at(-1)?.[0]).toBe('Discard changes?');
    await chooseAlert('Keep editing');
    alert.mockClear();
    await pressHardwareBack();
    expect(alert.mock.calls.at(-1)?.[0]).toBe('Discard changes?');
    await chooseAlert('Discard');

    expect(mockHeader.title).toBe('Receipt');
    expect(screen.getByRole('button', { name: 'Edit' })).toBeOnTheScreen();
  });

  test('a navigation discard resumes the original action', async () => {
    const repeat = jest.fn();
    const user = userEvent.setup();
    await renderScreen();
    await openEditor(user);
    await user.type(screen.getByLabelText('Tags, separated by commas'), 'food');

    expect(preventRemove()[0]).toBe(true);
    await act(async () => preventRemove()[1]!({ data: { action: { type: 'GO_BACK' } }, repeat }));
    await chooseAlert('Discard');

    expect(repeat).toHaveBeenCalledTimes(1);
  });

  test('a clean Cancel returns to the receipt without confirmation', async () => {
    const user = userEvent.setup();
    await renderScreen();
    await openEditor(user);
    await user.press(headerCancel());

    expect(alert).not.toHaveBeenCalled();
    expect(mockHeader.title).toBe('Receipt');
  });

  test('a failed read after a committed save keeps the draft locked, and Retry receipt does not save again', async () => {
    const user = userEvent.setup();
    jest.mocked(saveTransactionEdit).mockResolvedValue(undefined);
    await renderScreen();
    await openEditor(user);
    await user.type(noteInput(), 'draft');

    jest.mocked(loadEditableTransaction).mockRejectedValue(new Error('Reload failed'));
    await user.press(screen.getByRole('button', { name: 'Save' }));

    expect(await screen.findByText(/Saved, but could not reload the receipt/)).toBeOnTheScreen();
    expect(noteInput()).toHaveDisplayValue('draft');
    expect(noteInput()).not.toBeEnabled();
    expect(preventRemove()[0]).toBe(false);
    jest.mocked(loadEditableTransaction).mockResolvedValue({ ...transaction, note: 'draft' });
    await user.press(screen.getByRole('button', { name: 'Retry receipt' }));

    expect(saveTransactionEdit).toHaveBeenCalledTimes(1);
    expect(await screen.findByText('draft')).toBeOnTheScreen();
    expect(mockHeader.title).toBe('Receipt');
  });

  for (const exit of ['header', 'back'] as const) {
    test(`after a committed save and a failed read, an exit by ${exit} shows the cached receipt with a refresh alert`, async () => {
      const user = userEvent.setup();
      jest.mocked(saveTransactionEdit).mockResolvedValue(undefined);
      await renderScreen();
      await openEditor(user);
      await user.type(noteInput(), 'saved note');
      jest.mocked(loadEditableTransaction).mockRejectedValue(new Error('Reload failed'));
      await user.press(screen.getByRole('button', { name: 'Save' }));
      await screen.findByText(/Saved, but could not reload the receipt/);

      if (exit === 'header') await user.press(headerCancel());
      else await pressHardwareBack();

      expect(alert).not.toHaveBeenCalled();
      expect(mockHeader.title).toBe('Receipt');
      expect(screen.getByText('Could not refresh the receipt.')).toBeOnTheScreen();
      expect(screen.getByRole('button', { name: 'Edit' })).toBeDisabled();
      jest
        .mocked(loadEditableTransaction)
        .mockResolvedValue({ ...transaction, note: 'saved note' });
      await user.press(screen.getByRole('button', { name: 'Retry' }));

      expect(await screen.findByText('saved note')).toBeOnTheScreen();
      await openEditor(user);
      expect(noteInput()).toHaveDisplayValue('saved note');
      expect(saveTransactionEdit).toHaveBeenCalledTimes(1);
    });
  }

  test('a pending save blocks back and navigation, and a failed save keeps a draft that can save again', async () => {
    const repeat = jest.fn();
    const user = userEvent.setup();
    await renderScreen();
    await openEditor(user);
    await user.type(noteInput(), 'draft');
    const save = Promise.withResolvers<void>();
    jest.mocked(saveTransactionEdit).mockReturnValue(save.promise);
    await user.press(screen.getByRole('button', { name: 'Save' }));

    expect(preventRemove()[0]).toBe(true);
    await pressHardwareBack();
    await act(async () => preventRemove()[1]!({ data: { action: { type: 'GO_BACK' } }, repeat }));
    expect(alert).not.toHaveBeenCalled();
    expect(mockNavigation.dispatch).not.toHaveBeenCalled();
    expect(repeat).not.toHaveBeenCalled();
    expect(noteInput()).not.toBeEnabled();
    await act(async () => save.reject(new Error('Save failed')));

    expect(screen.getByText('Error: Save failed')).toBeOnTheScreen();
    expect(noteInput()).toHaveDisplayValue('draft');
    const reload = Promise.withResolvers<EditableTransaction | null>();
    jest.mocked(saveTransactionEdit).mockResolvedValue(undefined);
    jest.mocked(loadEditableTransaction).mockReturnValue(reload.promise);
    await user.press(screen.getByRole('button', { name: 'Save' }));
    expect(screen.getByRole('button', { name: 'Save' })).toBeDisabled();
    expect(screen.queryByRole('button', { name: 'Retry' })).not.toBeOnTheScreen();
    await pressHardwareBack();
    expect(alert).not.toHaveBeenCalled();

    await act(async () => reload.resolve({ ...transaction, note: 'draft' }));
    expect(await screen.findByText('draft')).toBeOnTheScreen();
    expect(mockHeader.title).toBe('Receipt');
  });

  test('an invalid line item amount stays editable, and signed and zero items with quantities reach save', async () => {
    const user = userEvent.setup();
    jest.mocked(saveTransactionEdit).mockResolvedValue(undefined);
    await renderScreen();
    await openEditor(user);
    await user.press(screen.getByRole('button', { name: 'Line items' }));
    await user.press(screen.getByRole('button', { name: 'Add line item' }));
    await user.type(screen.getByLabelText('Line item 1 name'), 'Discount');
    await user.type(screen.getByLabelText('Line item 1 amount'), 'bad');
    expect(screen.getByRole('button', { name: 'Save' })).toBeDisabled();

    expect(saveTransactionEdit).not.toHaveBeenCalled();
    expect(mockHeader.title).toBe('Edit expense');
    await user.clear(screen.getByLabelText('Line item 1 amount'));
    await user.type(screen.getByLabelText('Line item 1 amount'), '-1.25');
    await user.type(screen.getByLabelText('Line item 1 quantity'), '2');
    await user.press(screen.getByRole('button', { name: 'Add line item' }));
    await user.type(screen.getByLabelText('Line item 2 name'), 'Free');
    await user.type(screen.getByLabelText('Line item 2 amount'), '0');
    await user.type(screen.getByLabelText('Tags, separated by commas'), 'food, weekly');
    await fireEvent(screen.getByLabelText('Exclude from reports'), 'valueChange', true);
    await user.press(screen.getByRole('button', { name: 'Save' }));

    const [original, edit] = jest.mocked(saveTransactionEdit).mock.calls[0];
    expect(original).toEqual(transaction);
    expect(edit.excludeFromReport).toBe(true);
    expect(edit.tagText).toBe('food, weekly');
    expect(edit.lineItems?.map((item) => [item.amountMinor, item.quantity])).toEqual([
      [-125, 2],
      [0, null],
    ]);
  });

  test('the amount uses the calculator keypad and reaches save', async () => {
    const user = userEvent.setup();
    jest.mocked(saveTransactionEdit).mockResolvedValue(undefined);
    await renderScreen();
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
    expect(jest.mocked(saveTransactionEdit).mock.calls[0][1].amountMinor).toBe(1250);
  });

  test('the lending Person opens the person screen above the Receipt, and an amount edit can confirm overpaid credit', async () => {
    const user = userEvent.setup();
    const linked = {
      ...transaction,
      kind: 'LENDING' as const,
      lendingKind: 'LEND' as const,
      excludeFromReport: 1,
      personId: 7,
      personName: 'Sam',
      reportExclusionLocked: 1,
    };
    jest.mocked(loadEditableTransaction).mockResolvedValue(linked);
    jest
      .mocked(saveTransactionEdit)
      .mockResolvedValueOnce({
        status: 'confirmation_required',
        warnings: [
          {
            personId: 7,
            currencyCode: 'USD',
            direction: 'LENT',
            outstandingMinor: 0,
            overpaidMinor: 100,
            principalMinor: 500,
            repaidMinor: 600,
            writtenOffMinor: 0,
          },
        ],
      })
      .mockResolvedValueOnce(undefined);
    await renderScreen();
    const person = await screen.findByRole('link', { name: /Sam/ });
    expect(JSON.parse(person.props.accessibilityHint)).toEqual({
      pathname: '/person',
      params: { id: 7, name: 'Sam' },
    });
    await openEditor(user);
    expect(screen.queryByLabelText('Exclude from reports')).not.toBeOnTheScreen();
    await user.press(screen.getByRole('button', { name: 'Amount' }));
    for (const key of ['Clear calculation', '5', 'Done'])
      await user.press(screen.getByRole('button', { name: key }));
    await user.press(screen.getByRole('button', { name: 'Save' }));
    expect(alert.mock.calls.at(-1)?.[0]).toBe('Overpayment warning');
    expect(alert.mock.calls.at(-1)?.[1]).toContain('Sam');
    expect(saveTransactionEdit).toHaveBeenCalledTimes(1);
    expect(saveTransactionEdit).toHaveBeenLastCalledWith(
      linked,
      expect.objectContaining({
        note: '',
        excludeFromReport: true,
        tagText: '',
        lineItems: [],
        amountMinor: 500,
        confirmOverpayment: false,
      }),
    );
    await chooseAlert('Save anyway');
    expect(saveTransactionEdit).toHaveBeenLastCalledWith(
      linked,
      expect.objectContaining({
        note: '',
        excludeFromReport: true,
        tagText: '',
        lineItems: [],
        amountMinor: 500,
        confirmOverpayment: true,
      }),
    );
    expect(await screen.findByRole('button', { name: 'Edit' })).toBeEnabled();
  });
});

describe('Delete', () => {
  test('Delete on the receipt asks first, deletes, and closes without Not found', async () => {
    const user = userEvent.setup();
    jest.mocked(loadEditableTransaction).mockResolvedValue({ ...transaction, note: 'Lunch' });
    jest.mocked(deleteTransaction).mockImplementation(async () => {
      jest.mocked(loadEditableTransaction).mockResolvedValue(null);
      notifyDataChanged();
      return { status: 'deleted' };
    });
    await renderScreen();

    await user.press(await screen.findByRole('button', { name: 'Delete expense' }));
    expect(alert.mock.calls.at(-1)?.[0]).toBe('Delete transaction?');
    expect(deleteTransaction).not.toHaveBeenCalled();
    await chooseAlert('Delete');

    expect(deleteTransaction).toHaveBeenCalledWith(1, { confirmOverpayment: false });
    expect(mockNavigation.goBack).toHaveBeenCalledTimes(1);
    await waitFor(() => expect(loadEditableTransaction).toHaveBeenCalledTimes(2));
    await waitFor(() => expect(loadTransfer).toHaveBeenCalledTimes(1));
    expect(
      screen.queryByText('Transaction not found or cannot be viewed here.'),
    ).not.toBeOnTheScreen();
    expect(screen.getByText('Lunch')).toBeOnTheScreen();
    expect(screen.getByRole('button', { name: 'Deleting…' })).toBeDisabled();
    expect(screen.getByRole('button', { name: 'Edit' })).toBeDisabled();
  });

  test('a pending Delete disables Edit and Delete and shows Deleting', async () => {
    const user = userEvent.setup();
    const pending = Promise.withResolvers<Awaited<ReturnType<typeof deleteTransaction>>>();
    jest.mocked(deleteTransaction).mockReturnValue(pending.promise);
    await renderScreen();
    await user.press(await screen.findByRole('button', { name: 'Delete expense' }));
    await chooseAlert('Delete');

    expect(screen.getByRole('button', { name: 'Deleting…' })).toBeDisabled();
    expect(screen.getByRole('button', { name: 'Edit' })).toBeDisabled();
    await act(async () => pending.resolve({ status: 'deleted' }));
    expect(mockNavigation.goBack).toHaveBeenCalledTimes(1);
  });

  test('Delete is disabled while the receipt refreshes and after a failed refresh', async () => {
    const user = userEvent.setup();
    await renderScreen();
    expect(await screen.findByRole('button', { name: 'Delete expense' })).toBeEnabled();

    const refresh = Promise.withResolvers<EditableTransaction | null>();
    jest.mocked(loadEditableTransaction).mockReturnValue(refresh.promise);
    await act(async () => notifyDataChanged());
    await waitFor(() =>
      expect(screen.getByRole('button', { name: 'Delete expense' })).toBeDisabled(),
    );
    await act(async () => refresh.reject(new Error('Refresh failed')));

    expect(await screen.findByText('Could not refresh the receipt.')).toBeOnTheScreen();
    expect(screen.getByRole('button', { name: 'Delete expense' })).toBeDisabled();
    jest.mocked(loadEditableTransaction).mockResolvedValue(transaction);
    await user.press(screen.getByRole('button', { name: 'Retry' }));
    await waitFor(() =>
      expect(screen.getByRole('button', { name: 'Delete expense' })).toBeEnabled(),
    );
  });

  test('the edit form has no Delete', async () => {
    const user = userEvent.setup();
    await renderScreen();
    await openEditor(user);

    expect(mockHeader.title).toBe('Edit expense');
    expect(screen.queryByRole('button', { name: /^Delete/ })).not.toBeOnTheScreen();
  });

  test('a lending receipt names the lending transaction', async () => {
    jest.mocked(loadEditableTransaction).mockResolvedValue({
      ...transaction,
      kind: 'LENDING',
      lendingKind: 'LEND',
      personId: 7,
      personName: 'Sam',
    });
    await renderScreen();

    expect(
      await screen.findByRole('button', { name: 'Delete lending transaction' }),
    ).toBeOnTheScreen();
  });

  test('a Valuation deletes from its receipt, and Edit Valuation has no Delete', async () => {
    const user = userEvent.setup();
    jest.mocked(loadEditableTransaction).mockResolvedValue(null);
    jest.mocked(loadValuation).mockResolvedValue({
      id: 1,
      kind: 'VALUATION',
      type: 'VALUATION',
      accountId: 4,
      accountName: 'Brokerage',
      currencyCode: 'USD',
      amountMinor: 124000,
      date: transaction.date,
      note: null,
    });
    jest.mocked(deleteTransaction).mockResolvedValue({ status: 'deleted' });
    await renderScreen();

    await openEditor(user);
    expect(mockHeader.title).toBe('Edit Valuation');
    expect(screen.queryByRole('button', { name: 'Delete Valuation' })).not.toBeOnTheScreen();
    await user.press(headerCancel());

    await user.press(await screen.findByRole('button', { name: 'Delete Valuation' }));
    await chooseAlert('Delete');
    expect(deleteTransaction).toHaveBeenCalledWith(1, { confirmOverpayment: false });
    expect(mockNavigation.goBack).toHaveBeenCalledTimes(1);
  });

  test('a Delete of lending principal confirms the overpaid credit before it deletes', async () => {
    const user = userEvent.setup();
    jest.mocked(deleteTransaction).mockImplementation(async (_, options) =>
      options?.confirmOverpayment
        ? { status: 'deleted' }
        : {
            status: 'confirmation_required',
            warnings: [
              {
                personId: 1,
                currencyCode: 'USD',
                direction: 'LENT',
                principalMinor: 0,
                repaidMinor: 0,
                writtenOffMinor: 0,
                outstandingMinor: 0,
                overpaidMinor: 250,
              },
            ],
          },
    );
    await renderScreen();
    await user.press(await screen.findByRole('button', { name: 'Delete expense' }));
    await chooseAlert('Delete');

    expect(alert.mock.calls.at(-1)?.[0]).toBe('Overpayment warning');
    expect(alert.mock.calls.at(-1)?.[1]).toMatch(/Overpaid credit \$2\.50/);
    expect(mockNavigation.goBack).not.toHaveBeenCalled();
    await chooseAlert('Delete');

    expect(jest.mocked(deleteTransaction).mock.calls.map((call) => call[1])).toEqual([
      { confirmOverpayment: false },
      { confirmOverpayment: true },
    ]);
    expect(mockNavigation.goBack).toHaveBeenCalledTimes(1);
  });

  test('a failed Delete stays on the receipt', async () => {
    const user = userEvent.setup();
    jest.mocked(deleteTransaction).mockRejectedValue(new Error('Delete failed'));
    await renderScreen();
    await user.press(await screen.findByRole('button', { name: 'Delete expense' }));
    await chooseAlert('Delete');

    expect(alert.mock.calls.at(-1)?.[0]).toBe('Could not delete');
    expect(mockNavigation.goBack).not.toHaveBeenCalled();
    expect(screen.getByRole('button', { name: 'Delete expense' })).toBeEnabled();
    expect(screen.getByRole('button', { name: 'Edit' })).toBeEnabled();
  });
});

async function editAmount(user: ReturnType<typeof userEvent.setup>, value: string) {
  await user.press(await screen.findByRole('button', { name: 'Amount' }));
  await user.press(screen.getByRole('button', { name: 'Clear calculation' }));
  for (const digit of value) await user.press(screen.getByRole('button', { name: digit }));
  await user.press(screen.getByRole('button', { name: 'Done' }));
}

describe('Transfer', () => {
  beforeEach(() => {
    jest.mocked(loadEditableTransaction).mockResolvedValue(null);
    jest.mocked(loadTransfer).mockResolvedValue(transfer);
  });

  test('a Transfer opens a read-only Transfer receipt with Edit', async () => {
    const user = userEvent.setup();
    await renderScreen();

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
    const read = Promise.withResolvers<Account[]>();
    jest.mocked(listAccounts).mockReturnValue(read.promise);
    await renderScreen();
    await openEditor(user);

    expect(screen.getByLabelText('Loading accounts')).toBeOnTheScreen();
    expect(screen.queryByText('Loading accounts…')).not.toBeOnTheScreen();
    expect(headerCancel()).toBeEnabled();
    await act(async () => read.resolve(accounts));
    expect(screen.getByRole('button', { name: 'Amount' })).toHaveAccessibilityValue({
      text: '5.00',
    });
  });

  test('a Transfer edit saves swapped accounts, amount, note and date, then shows the new receipt', async () => {
    const user = userEvent.setup();
    jest.mocked(saveTransferEdit).mockResolvedValue(undefined);
    await renderScreen();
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
    jest.mocked(loadTransfer).mockResolvedValue({ ...transfer, amountMinor: 750, note: 'rent' });
    await user.press(screen.getByRole('button', { name: 'Save' }));

    expect(saveTransferEdit).toHaveBeenCalledWith(transfer, {
      amountMinor: 750,
      receivedAmountMinor: undefined,
      fromAccountId: 2,
      toAccountId: 1,
      note: 'rent',
      date: Math.floor(Date.UTC(2024, 0, 2) / 86400000),
      tagText: '',
    });
    expect(await screen.findByText('rent')).toBeOnTheScreen();
    expect(mockHeader.title).toBe('Receipt');
  });

  test('a committed Transfer save with a failed read locks the date and retries without saving again', async () => {
    const user = userEvent.setup();
    jest.mocked(saveTransferEdit).mockResolvedValue(undefined);
    await renderScreen();
    await openEditor(user);
    await editAmount(user, '9');
    jest.mocked(loadTransfer).mockRejectedValue(new Error('Reload failed'));
    await user.press(screen.getByRole('button', { name: 'Save' }));

    expect(await screen.findByText(/Saved, but could not reload the receipt/)).toBeOnTheScreen();
    expect(screen.getByRole('button', { name: 'Use 2 January 2024' })).toBeDisabled();
    expect(screen.getByRole('button', { name: 'Amount' })).not.toBeEnabled();
    jest.mocked(loadTransfer).mockResolvedValue({ ...transfer, amountMinor: 900, note: 'nine' });
    await user.press(screen.getByRole('button', { name: 'Retry receipt' }));

    expect(saveTransferEdit).toHaveBeenCalledTimes(1);
    expect(await screen.findByText('nine')).toBeOnTheScreen();
    expect(mockHeader.title).toBe('Receipt');
  });

  test('the destination choices include other currencies and leave out the source', async () => {
    const user = userEvent.setup();
    await renderScreen();
    await openEditor(user);
    await screen.findByRole('button', { name: 'Amount' });
    const destination = within(screen.getByLabelText('Transfer destination'));
    expect(destination.getByRole('button', { name: 'Bank, USD' })).toBeOnTheScreen();
    expect(destination.getByRole('button', { name: 'Card, EUR' })).toBeOnTheScreen();
    expect(destination.queryByRole('button', { name: 'Cash, USD' })).not.toBeOnTheScreen();
  });

  test('a dirty Transfer edit asks before it discards, and a clean Cancel does not', async () => {
    const user = userEvent.setup();
    await renderScreen();
    await openEditor(user);
    await screen.findByRole('button', { name: 'Amount' });
    await user.press(headerCancel());
    expect(alert).not.toHaveBeenCalled();
    expect(mockHeader.title).toBe('Receipt');

    await openEditor(user);
    await editAmount(user, '9');
    await pressHardwareBack();
    expect(alert.mock.calls.at(-1)?.[0]).toBe('Discard changes?');
    await chooseAlert('Discard');
    expect(mockHeader.title).toBe('Receipt');
  });

  test('a Transfer receipt can delete the Transfer', async () => {
    const user = userEvent.setup();
    jest.mocked(deleteTransaction).mockResolvedValue({ status: 'deleted' });
    await renderScreen();
    await user.press(await screen.findByRole('button', { name: 'Delete transfer' }));
    await chooseAlert('Delete');

    expect(deleteTransaction).toHaveBeenCalledWith(1, { confirmOverpayment: false });
    expect(mockNavigation.goBack).toHaveBeenCalledTimes(1);
  });

  test('a failed Transfer save keeps the draft editable', async () => {
    const user = userEvent.setup();
    jest.mocked(saveTransferEdit).mockRejectedValue(new Error('Save failed'));
    await renderScreen();
    await openEditor(user);
    await editAmount(user, '9');
    await user.press(screen.getByRole('button', { name: 'Save' }));

    expect(await screen.findByText('Error: Save failed')).toBeOnTheScreen();
    expect(screen.getByRole('button', { name: 'Use 2 January 2024' })).toBeEnabled();
    expect(screen.getByRole('button', { name: 'Amount' })).toHaveAccessibilityValue({
      text: '9.00',
    });
    expect(mockHeader.title).toBe('Edit transfer');
  });
});

describe('Write-off', () => {
  const writeOff: LendingEntry = {
    id: 1,
    personId: 7,
    personName: 'Sam',
    kind: 'WRITE_OFF_LENT',
    transactionId: null,
    amountMinor: 500,
    currencyCode: 'USD',
    date: 20000,
    note: 'Agreed',
    accountId: null,
    accountName: null,
  };
  const overpaid: LendingTotal = {
    personId: 7,
    currencyCode: 'USD',
    direction: 'LENT',
    principalMinor: 500,
    repaidMinor: 0,
    writtenOffMinor: 700,
    outstandingMinor: 0,
    overpaidMinor: 200,
  };
  beforeEach(() => {
    for (const mock of [loadLendingEntry, saveLendingEntry, deleteLendingEntry])
      jest.mocked(mock).mockReset();
    jest.mocked(loadLendingEntry).mockResolvedValue(writeOff);
  });

  test('a write-off opens in Receipt without a Transaction or report field', async () => {
    await renderScreen('1', 'write-off');
    expect(await screen.findByText('No Account movement')).toBeOnTheScreen();
    expect(screen.getByText('Wrote off what Sam owes')).toBeOnTheScreen();
    expect(screen.getByRole('link', { name: /Sam/ })).toBeOnTheScreen();
    expect(screen.queryByText('Reports')).not.toBeOnTheScreen();
    expect(loadEditableTransaction).not.toHaveBeenCalled();
  });

  test('an edit that adds overpaid credit asks first, then saves and shows the new receipt', async () => {
    const user = userEvent.setup();
    jest
      .mocked(saveLendingEntry)
      .mockResolvedValueOnce({ status: 'confirmation_required', warnings: [overpaid] })
      .mockResolvedValueOnce({ status: 'saved', id: 1 });
    await renderScreen('1', 'write-off');
    await openEditor(user);
    expect(mockHeader.title).toBe('Edit write-off');
    await editAmount(user, '7');
    await user.type(noteInput(), ' in full');
    jest.mocked(loadLendingEntry).mockResolvedValue({ ...writeOff, amountMinor: 700 });
    await user.press(screen.getByRole('button', { name: 'Save' }));

    expect(alert.mock.calls.at(-1)?.[0]).toBe('Overpayment warning');
    expect(saveLendingEntry).toHaveBeenCalledTimes(1);
    await chooseAlert('Write off anyway');

    const draft = {
      id: 1,
      original: { ...writeOff, type: 'WRITE_OFF' },
      personId: 7,
      kind: 'WRITE_OFF_LENT',
      currencyCode: 'USD',
      amountMinor: 700,
      date: 20000,
      note: 'Agreed in full',
    };
    expect(jest.mocked(saveLendingEntry).mock.calls).toEqual([
      [{ ...draft, confirmOverpayment: false }],
      [{ ...draft, confirmOverpayment: true }],
    ]);
    expect(await screen.findByRole('button', { name: 'Edit' })).toBeEnabled();
    expect(mockHeader.title).toBe('Receipt');
  });

  test('Cancel on the overpaid credit warning keeps the draft and saves nothing more', async () => {
    const user = userEvent.setup();
    jest
      .mocked(saveLendingEntry)
      .mockResolvedValue({ status: 'confirmation_required', warnings: [overpaid] });
    await renderScreen('1', 'write-off');
    await openEditor(user);
    await editAmount(user, '7');
    await user.press(screen.getByRole('button', { name: 'Save' }));
    await chooseAlert('Cancel');

    expect(saveLendingEntry).toHaveBeenCalledTimes(1);
    expect(mockHeader.title).toBe('Edit write-off');
    expect(screen.getByRole('button', { name: 'Amount' })).toHaveAccessibilityValue({
      text: '7.00',
    });
    expect(screen.getByRole('button', { name: 'Save' })).toBeEnabled();
  });

  test('Delete asks first, confirms overpaid credit, deletes the write-off and closes', async () => {
    const user = userEvent.setup();
    jest
      .mocked(deleteLendingEntry)
      .mockImplementation(async (_, options) =>
        options?.confirmOverpayment
          ? { status: 'deleted' }
          : { status: 'confirmation_required', warnings: [overpaid] },
      );
    await renderScreen('1', 'write-off');
    await user.press(await screen.findByRole('button', { name: 'Delete write-off' }));

    expect(alert.mock.calls.at(-1)?.[0]).toBe('Delete write-off?');
    expect(deleteLendingEntry).not.toHaveBeenCalled();
    await chooseAlert('Delete');
    expect(alert.mock.calls.at(-1)?.[0]).toBe('Overpayment warning');
    expect(mockNavigation.goBack).not.toHaveBeenCalled();
    await chooseAlert('Delete');

    expect(jest.mocked(deleteLendingEntry).mock.calls).toEqual([
      [1, { confirmDelete: true, confirmOverpayment: false }],
      [1, { confirmDelete: true, confirmOverpayment: true }],
    ]);
    expect(deleteTransaction).not.toHaveBeenCalled();
    expect(mockNavigation.goBack).toHaveBeenCalledTimes(1);
  });
});

test('a cross-Currency receipt derives its rate and edit treats both saved amounts as typed', async () => {
  const user = userEvent.setup();
  const saved: EditableTransfer = {
    ...transfer,
    toAccountId: 3,
    toAccountName: 'Card',
    destinationCurrencyCode: 'EUR',
    receivedAmountMinor: 1000,
  };
  jest.mocked(loadEditableTransaction).mockResolvedValue(null);
  jest.mocked(loadTransfer).mockResolvedValue(saved);
  jest
    .mocked(loadFirstTransferRate)
    .mockResolvedValue({ base: 'USD', quote: 'EUR', rate: 2, date: 20000 });
  await renderScreen();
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
  expect(screen.getByRole('button', { name: 'Card receives' })).toHaveAccessibilityValue({
    text: '10.00',
  });
  expect(screen.getByText('1.1111')).toBeOnTheScreen();
  await user.press(screen.getByRole('button', { name: 'Rate' }));
  await user.press(screen.getByRole('button', { name: '4' }));
  await user.press(screen.getByRole('button', { name: 'Done' }));
  expect(screen.getByRole('button', { name: 'Cash pays' })).toHaveAccessibilityValue({
    text: '2.50',
  });
  jest.mocked(saveTransferEdit).mockResolvedValue(undefined);
  jest.mocked(loadTransfer).mockResolvedValue({ ...saved, amountMinor: 250 });
  await user.press(screen.getByRole('button', { name: 'Save' }));
  expect(saveTransferEdit).toHaveBeenCalledWith(
    saved,
    expect.objectContaining({ amountMinor: 250, receivedAmountMinor: 1000 }),
  );
});

test('Transfer Account loading retries after failure', async () => {
  const user = userEvent.setup();
  jest.mocked(loadEditableTransaction).mockResolvedValue(null);
  jest.mocked(loadTransfer).mockResolvedValue(transfer);
  jest.mocked(listAccounts).mockRejectedValueOnce(new Error('Accounts unavailable'));
  await renderScreen();
  await openEditor(user);
  await user.press(await screen.findByRole('button', { name: 'Retry accounts' }));
  expect(await screen.findByRole('button', { name: 'Amount' })).toHaveAccessibilityValue({
    text: '5.00',
  });
});

test('Transfer Account refresh keeps Save and the draft available and can retry', async () => {
  const user = userEvent.setup();
  jest.mocked(loadEditableTransaction).mockResolvedValue(null);
  jest.mocked(loadTransfer).mockResolvedValue(transfer);
  await renderScreen();
  await openEditor(user);
  await editAmount(user, '9');
  await user.clear(noteInput());
  await user.type(noteInput(), 'Keep draft');
  const refresh = Promise.withResolvers<Account[]>();
  jest.mocked(listAccounts).mockReturnValueOnce(refresh.promise);
  await act(async () => notifyDataChanged());
  expect(screen.getByRole('button', { name: 'Save' })).toBeEnabled();
  await act(async () => refresh.reject(new Error('Refresh failed')));
  expect(await screen.findByRole('button', { name: 'Retry accounts' })).toBeOnTheScreen();
  expect(screen.getByRole('button', { name: 'Amount' })).toHaveAccessibilityValue({ text: '9.00' });
  expect(noteInput()).toHaveDisplayValue('Keep draft');
  await user.press(screen.getByRole('button', { name: 'Retry accounts' }));
  await waitFor(() =>
    expect(screen.queryByRole('button', { name: 'Retry accounts' })).not.toBeOnTheScreen(),
  );
  expect(screen.getByRole('button', { name: 'Save' })).toBeEnabled();
});

test('opening and closing a rounded rate leaves both saved amounts unchanged', async () => {
  const user = userEvent.setup();
  const saved: EditableTransfer = {
    ...transfer,
    amountMinor: 100000000,
    receivedAmountMinor: 100000001,
    toAccountId: 3,
    toAccountName: 'Card',
    destinationCurrencyCode: 'EUR',
  };
  jest.mocked(loadEditableTransaction).mockResolvedValue(null);
  jest.mocked(loadTransfer).mockResolvedValue(saved);
  jest.mocked(loadFirstTransferRate).mockResolvedValue({ base: 'USD', quote: 'EUR', rate: 2 });
  await renderScreen();
  await openEditor(user);
  await waitFor(() => expect(screen.getByRole('button', { name: 'Rate' })).toBeEnabled());
  await user.press(screen.getByRole('button', { name: 'Rate' }));
  await user.press(screen.getByRole('button', { name: 'Done' }));
  expect(screen.getByRole('button', { name: 'Cash pays' })).toHaveAccessibilityValue({
    text: '1000000.00',
  });
  expect(screen.getByRole('button', { name: 'Card receives' })).toHaveAccessibilityValue({
    text: '1000000.01',
  });
  await user.press(headerCancel());
  expect(alert).not.toHaveBeenCalled();
});

const listRow = (row: Partial<ListRow>): ListRow => ({
  id: 1,
  type: 'EXPENSE',
  amountMinor: 1000,
  receivedAmountMinor: null,
  destinationCurrencyCode: null,
  date: 20000,
  accountId: 1,
  transferAccountId: null,
  accountName: 'Cash',
  transferAccountName: null,
  currencyCode: 'USD',
  categoryName: 'Food',
  categoryPath: 'Food',
  parentCategoryName: null,
  categoryEmoji: null,
  note: null,
  excludeFromReport: 0,
  lendingKind: null,
  personName: null,
  ...row,
});

test('a split expense shows its shares and a collapsed list of linked reimbursements', async () => {
  const user = userEvent.setup();
  jest.mocked(reimbursementReceipt).mockResolvedValue({
    shares: [{ personId: 7, name: 'Rafi', amountMinor: 400, paidMinor: 150, leftMinor: 250 }],
    payments: [
      listRow({
        id: 2,
        type: 'INCOME',
        amountMinor: 150,
        date: 20001,
        accountName: 'Bank',
        reimbursement: {
          expenseId: 1,
          expenseDate: transaction.date,
          personName: 'Rafi',
          categoryName: 'Food',
        },
      }),
    ],
    expense: null,
    payer: null,
  });
  await renderScreen();

  expect(await screen.findByText('Split · USD')).toBeOnTheScreen();
  expect(screen.getByText('Rafi')).toBeOnTheScreen();
  const panel = screen.getByRole('button', { name: 'Reimbursements · 1' });
  expect(panel).not.toBeExpanded();
  expect(screen.queryByText('Reimbursement from Rafi ›')).not.toBeOnTheScreen();

  await user.press(panel);
  expect(screen.getByText('Reimbursement from Rafi ›')).toBeOnTheScreen();
  expect(
    screen.getAllByRole('link').some((link) => link.props.accessibilityHint?.includes('"id":"2"')),
  ).toBe(true);
});

test.each([0, 1])(
  'a reimbursement links back to its expense and respects report exclusion %i',
  async (excludeFromReport) => {
    const user = userEvent.setup();
    jest.mocked(loadEditableTransaction).mockResolvedValue({
      ...transaction,
      id: 2,
      type: 'INCOME',
      amountMinor: 150,
      categoryId: null,
      categoryName: null,
    });
    jest.mocked(reimbursementReceipt).mockResolvedValue({
      shares: [],
      payments: [],
      expense: listRow({ note: 'Dinner', excludeFromReport }),
      payer: 'Rafi',
    });
    await renderScreen('2');

    expect(await screen.findByText('Reimbursement from Rafi')).toBeOnTheScreen();
    expect(screen.getByText('Reimbursement for')).toBeOnTheScreen();
    expect(
      screen.getByText(excludeFromReport ? 'Excluded from reports' : /^Lowers Food in /),
    ).toBeOnTheScreen();
    await user.press(screen.getByRole('button', { name: /^Food, Dinner/ }));
    expect(mockRouterPush).toHaveBeenCalledWith({
      pathname: '/transaction/[id]',
      params: { id: '1' },
    });
  },
);

test('a failed Account picker keeps the Expense draft and the Category picker usable', async () => {
  const user = userEvent.setup();
  jest.mocked(listAccounts).mockRejectedValueOnce(new Error('Accounts unavailable'));
  const category: ManagedCategory = {
    id: 4,
    name: 'Travel',
    type: 'EXPENSE',
    emoji: null,
    parentId: null,
    parentName: null,
  };
  jest.mocked(listCategoriesByRecentUse).mockResolvedValue([category]);
  await renderScreen();
  await openEditor(user);
  await user.press(await screen.findByRole('button', { name: 'Travel' }));
  expect(screen.getByRole('button', { name: 'Save' })).toBeEnabled();
  await user.type(noteInput(), 'Trip');
  await user.press(await screen.findByRole('button', { name: 'Retry accounts' }));
  expect(
    await screen.findByRole('button', { name: 'Cash, USD', selected: true }),
  ).toBeOnTheScreen();
  expect(noteInput()).toHaveDisplayValue('Trip');
  await user.press(screen.getByRole('button', { name: 'Save' }));
  expect(jest.mocked(saveTransactionEdit).mock.calls[0][1]).toMatchObject({
    accountId: 1,
    categoryId: 4,
  });
});

test('a reimbursed split locks the person chip but lets the user reduce the share', async () => {
  const user = userEvent.setup();
  jest.mocked(listPeople).mockResolvedValue([{ id: 7, name: 'Rafi' }]);
  jest.mocked(loadEditableTransaction).mockResolvedValue({
    ...transaction,
    shares: [{ personId: 7, name: 'Rafi', amountMinor: 400 }],
    payments: [{ transactionId: 2, expenseId: 1, personId: 7, date: 20001, amountMinor: 300 }],
  });
  await renderScreen();
  await openEditor(user);
  await user.press(await screen.findByRole('button', { name: 'Rafi, Locked', selected: true }));
  expect(alert.mock.calls.at(-1)?.[0]).toBe('Person has linked reimbursements');
  const shareField = screen.getByLabelText('Share for Rafi');
  await fireEvent.changeText(shareField, '2');
  expect(screen.getByText(/Rafi already paid/)).toBeOnTheScreen();
  expect(screen.queryByRole('button', { name: 'Card, EUR' })).not.toBeOnTheScreen();
  await user.press(screen.getByRole('button', { name: 'Save' }));
  expect(jest.mocked(saveTransactionEdit).mock.calls[0][1].shares).toEqual([
    { personId: 7, amountMinor: 200 },
  ]);
});

test('adding a split to an Expense filters Accounts to its Currency', async () => {
  const user = userEvent.setup();
  jest.mocked(listPeople).mockResolvedValue([{ id: 7, name: 'Rafi' }]);
  await renderScreen();
  await openEditor(user);
  expect(await screen.findByRole('button', { name: 'Card, EUR' })).toBeOnTheScreen();
  await user.press(screen.getByRole('button', { name: 'Split with people' }));
  await user.press(await screen.findByRole('button', { name: 'Rafi' }));
  expect(screen.queryByRole('button', { name: 'Card, EUR' })).not.toBeOnTheScreen();
});

test('the edit form of a Dividend offers only Dividend destinations', async () => {
  const user = userEvent.setup();
  jest.mocked(loadEditableTransaction).mockResolvedValue({
    ...transaction,
    type: 'INCOME',
    kind: 'INCOME',
    categoryId: null,
    dividendInvestmentName: 'Fund',
  });
  await renderScreen();
  await openEditor(user);
  expect(await screen.findByRole('button', { name: 'Bank, USD' })).toBeOnTheScreen();
  expect(screen.queryByRole('button', { name: 'Card, EUR' })).not.toBeOnTheScreen();
});

test('unlinking an excluded reimbursement requires an Income Category', async () => {
  const user = userEvent.setup();
  jest.mocked(loadEditableTransaction).mockResolvedValue({
    ...transaction,
    id: 2,
    type: 'INCOME',
    kind: 'REIMBURSEMENT',
    categoryId: null,
    categoryName: null,
    reimbursement: { expenseId: 1, personId: null },
  });
  jest.mocked(reimbursementReceipt).mockResolvedValue({
    shares: [],
    payments: [],
    expense: listRow({ excludeFromReport: 1 }),
    payer: null,
  });
  jest
    .mocked(listCategoriesByRecentUse)
    .mockResolvedValue([
      { id: 5, name: 'Salary', type: 'INCOME', emoji: null, parentId: null, parentName: null },
    ]);
  await renderScreen('2');
  expect(await screen.findByRole('button', { name: 'Delete reimbursement' })).toBeOnTheScreen();
  await openEditor(user);
  expect(mockHeader.title).toBe('Edit reimbursement');
  const reportSwitch = screen.getByLabelText('Exclude from reports');
  expect(reportSwitch).toBeDisabled();
  expect(screen.getByText('Excluded from reports, like the linked expense.')).toBeOnTheScreen();
  expect(screen.queryByRole('button', { name: 'Card, EUR' })).not.toBeOnTheScreen();

  await user.press(screen.getByRole('button', { name: 'Remove link (convert to Income)' }));
  expect(mockHeader.title).toBe('Edit income');
  expect(screen.getByRole('button', { name: 'Save' })).toBeDisabled();
  await user.press(await screen.findByRole('button', { name: 'Salary' }));
  await user.press(screen.getByRole('button', { name: 'Save' }));
  expect(jest.mocked(saveTransactionEdit).mock.calls[0][1]).toMatchObject({
    categoryId: 5,
    reimbursement: null,
  });
});

test('Split evenly updates a share field even when blur did not fire', async () => {
  const user = userEvent.setup();
  jest.mocked(listPeople).mockResolvedValue([{ id: 7, name: 'Rafi' }]);
  jest.mocked(loadEditableTransaction).mockResolvedValue({
    ...transaction,
    amountMinor: 1000,
    shares: [{ personId: 7, name: 'Rafi', amountMinor: 400 }],
  });
  await renderScreen();
  await openEditor(user);
  const field = screen.getByLabelText('Share for Rafi');
  await fireEvent.changeText(field, '3');
  expect(field).toHaveDisplayValue('3');
  await user.press(screen.getByRole('button', { name: 'Split evenly' }));
  expect(field).toHaveDisplayValue('5.00');
});
