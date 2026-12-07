import { useState, type ReactNode } from 'react';
import { Pressable } from 'react-native';
import { act, screen, userEvent, waitFor } from '@testing-library/react-native';
import type { AppSheetProps } from '@/components/app-sheet';
import {
  archiveAccount,
  createAccount,
  deleteAccount,
  listManagedAccounts,
  restoreAccount,
  setFavoriteAccount,
  updateAccount,
  type ManagedAccount,
} from '@/lib/accounts';
import { emptyCardSettings } from '@/lib/account-kind';
import { creditCardBills, type CardBill } from '@/lib/credit-cards';
import { notifyDataChanged } from '@/lib/data-changes';
import { epochDay } from '@/lib/database';
import { getDisplayRate } from '@/lib/display-rate-store';
import { investmentBalances, type InvestmentBalance } from '@/lib/investments';
import { listPeopleWithLendingTotals } from '@/lib/lending';
import { QueryTimeContext } from '@/lib/query-time';
import { accountBalances, type AccountBalance } from '@/lib/reports';
import { renderWithQueries } from '@/test/render-with-queries';
import { AccountsScreen } from './index';

const mockPush = jest.fn();
jest.mock('expo-router', () => ({
  Link: ({ children }: { children: ReactNode }) => children,
  router: { push: (...args: unknown[]) => mockPush(...args) },
  Stack: {
    Screen: ({ options }: { options?: { headerRight?: () => ReactNode } }) =>
      options?.headerRight?.() ?? null,
  },
}));
jest.mock('expo-symbols', () => ({ SymbolView: () => null }));
jest.mock('react-native-safe-area-context', () => ({
  useSafeAreaInsets: () => ({ top: 0, right: 0, bottom: 0, left: 0 }),
}));
jest.mock('@/components/app-sheet', () => {
  const { Pressable, View } = jest.requireActual<typeof import('react-native')>('react-native');
  return {
    AppSheet: ({ children, onDismiss }: AppSheetProps) => (
      <View>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel="Dismiss sheet"
          onPress={onDismiss}
        />
        {children}
      </View>
    ),
  };
});
jest.mock('@/lib/investments', () => ({
  ...jest.requireActual<typeof import('@/lib/investments')>('@/lib/investments'),
  investmentBalances: jest.fn(async () => []),
}));
jest.mock('@/lib/accounts', () => {
  const actual = jest.requireActual<typeof import('@/lib/accounts')>('@/lib/accounts');
  return {
    isCardPayer: actual.isCardPayer,
    reverseAmountSign: actual.reverseAmountSign,
    listManagedAccounts: jest.fn(),
    createAccount: jest.fn(),
    updateAccount: jest.fn(),
    setFavoriteAccount: jest.fn(),
    archiveAccount: jest.fn(),
    deleteAccount: jest.fn(),
    restoreAccount: jest.fn(),
  };
});
jest.mock('@/lib/lending', () => ({
  listPeopleWithLendingTotals: jest.fn(),
}));
jest.mock('@/lib/credit-cards', () => ({
  ...jest.requireActual<typeof import('@/lib/credit-cards')>('@/lib/credit-cards'),
  creditCardBills: jest.fn(async () => []),
}));
jest.mock('@/lib/reports', () => ({ accountBalances: jest.fn() }));
jest.mock('@/lib/display-rate-store', () => ({
  getDisplayRate: jest.fn(async () => null),
  saveDisplayRate: jest.fn(),
  clearDisplayRate: jest.fn(),
}));

const cash: ManagedAccount = {
  id: 1,
  name: 'Cash',
  currencyCode: 'USD',
  openingBalanceMinor: 0,
  isFavorite: 1,
  archived: false,
  kind: 'LIQUID',
};
const bank: ManagedAccount = {
  id: 2,
  name: 'Bank',
  currencyCode: 'USD',
  openingBalanceMinor: 0,
  isFavorite: 0,
  archived: false,
  kind: 'LIQUID',
};
const balance = (account: ManagedAccount, balanceMinor: number): AccountBalance => ({
  id: account.id,
  name: account.name,
  currencyCode: account.currencyCode,
  balanceMinor,
});
const cardBill = (
  account: Extract<ManagedAccount, { kind: 'CREDIT_CARD' }>,
  owedMinor = 0,
): CardBill => ({
  accountId: account.id,
  ...account.card,
  billMinor: owedMinor,
  owedMinor,
  unbilledMinor: 0,
  creditMinor: 0,
  statementMinor: 0,
  beforeFirstStatement: false,
  statementDate: null,
  nextStatementDate: null,
  dueDate: null,
  overdue: false,
});
const investmentMetric = (account: ManagedAccount, investedMinor = 0): InvestmentBalance => ({
  id: account.id,
  currencyCode: account.currencyCode,
  investedMinor,
  growthMinor: 0,
  hasValuations: false,
  dividends: [],
});

const day1 = new Date(2026, 10, 9, 12);
const day2 = new Date(2026, 10, 10, 12);

beforeEach(() => {
  mockPush.mockReset();
  jest.mocked(listPeopleWithLendingTotals).mockReset().mockResolvedValue([]);
  jest.mocked(getDisplayRate).mockReset().mockResolvedValue(null);
  jest.mocked(creditCardBills).mockReset().mockResolvedValue([]);
  jest.mocked(investmentBalances).mockReset().mockResolvedValue([]);
  for (const fn of [
    listManagedAccounts,
    accountBalances,
    createAccount,
    updateAccount,
    setFavoriteAccount,
    archiveAccount,
    deleteAccount,
    restoreAccount,
  ])
    jest.mocked(fn).mockReset();
});

async function renderScreen(ui = <AccountsScreen />) {
  return renderWithQueries(ui);
}

function DayParent({ days }: { days: Date[] }) {
  const [index, setIndex] = useState(0);
  return (
    <QueryTimeContext value={days[index]}>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel="Next day"
        onPress={() => setIndex((current) => (current + 1) % days.length)}
      />
      <AccountsScreen />
    </QueryTimeContext>
  );
}

test('first load shows a skeleton and then the accounts with balances', async () => {
  const accounts = Promise.withResolvers<ManagedAccount[]>();
  jest.mocked(listManagedAccounts).mockReturnValue(accounts.promise);
  jest.mocked(accountBalances).mockResolvedValue([balance(cash, 1500)]);
  await renderScreen();

  expect(screen.getByLabelText('Loading accounts')).toBeOnTheScreen();
  expect(screen.getByRole('button', { name: 'Add account' })).toBeEnabled();
  await act(async () => accounts.resolve([cash]));

  expect(await screen.findByText('Available cash & bank')).toBeOnTheScreen();
  expect(screen.queryByLabelText('Loading accounts')).not.toBeOnTheScreen();
  expect(screen.getByText('Cash & banks')).toBeOnTheScreen();
  expect(screen.getByText('★ Default')).toBeOnTheScreen();
  expect(screen.getAllByText(/15\.00/)).toHaveLength(2);
});

test('no accounts shows the empty text', async () => {
  jest.mocked(listManagedAccounts).mockResolvedValue([]);
  jest.mocked(accountBalances).mockResolvedValue([]);
  await renderScreen();

  expect(await screen.findByText('No accounts yet.')).toBeOnTheScreen();
  expect(screen.queryByText('Available cash & bank')).not.toBeOnTheScreen();
});

test('a missing balance fails the read, and Retry reads again', async () => {
  const user = userEvent.setup();
  jest.mocked(listManagedAccounts).mockResolvedValue([cash, bank]);
  jest.mocked(accountBalances).mockResolvedValueOnce([balance(cash, 1500)]);
  await renderScreen();

  expect(await screen.findByText('Could not load accounts.')).toBeOnTheScreen();
  expect(screen.getByRole('button', { name: 'Add account' })).toBeEnabled();
  jest.mocked(accountBalances).mockResolvedValueOnce([balance(cash, 1500), balance(bank, 700)]);
  await user.press(screen.getByRole('button', { name: 'Retry accounts' }));

  expect(await screen.findByText('2 accounts')).toBeOnTheScreen();
  expect(screen.queryByText('Could not load accounts.')).not.toBeOnTheScreen();
});

test('the add account sheet stays open with its text through an error and a retry', async () => {
  const user = userEvent.setup();
  jest.mocked(listManagedAccounts).mockRejectedValueOnce(new Error('Disk error'));
  jest.mocked(accountBalances).mockResolvedValue([balance(cash, 1500)]);
  await renderScreen();
  await screen.findByText('Could not load accounts.');

  await user.press(screen.getByRole('button', { name: 'Add account' }));
  await user.type(screen.getByLabelText('Account name'), 'Savings');
  jest.mocked(listManagedAccounts).mockResolvedValueOnce([cash]);
  await user.press(screen.getByRole('button', { name: 'Retry accounts' }));

  expect(await screen.findByText('1 account')).toBeOnTheScreen();
  expect(screen.getByLabelText('Account name')).toHaveDisplayValue('Savings');
});

test('a created account shows after the data change, without a second read in the screen', async () => {
  const user = userEvent.setup();
  jest.mocked(listManagedAccounts).mockResolvedValueOnce([cash]);
  jest.mocked(accountBalances).mockResolvedValue([balance(cash, 1500), balance(bank, 0)]);
  jest.mocked(createAccount).mockImplementation(async () => {
    jest.mocked(listManagedAccounts).mockResolvedValueOnce([cash, bank]);
    notifyDataChanged();
  });
  await renderScreen();
  await screen.findByText('1 account');

  await user.press(screen.getByRole('button', { name: 'Add account' }));
  await user.type(screen.getByLabelText('Account name'), 'Bank');
  await user.type(screen.getByLabelText('Currency code'), 'USD');
  await user.press(screen.getByRole('button', { name: 'Create account' }));

  expect(await screen.findByText('2 accounts')).toBeOnTheScreen();
  expect(createAccount).toHaveBeenCalledWith({
    name: 'Bank',
    currencyCode: 'USD',
    openingBalance: '0',
    kind: 'LIQUID',
  });
  expect(screen.queryByLabelText('Account name')).not.toBeOnTheScreen();
  expect(listManagedAccounts).toHaveBeenCalledTimes(2);
});

test('a failed create keeps the sheet open with the error', async () => {
  const user = userEvent.setup();
  jest.mocked(listManagedAccounts).mockResolvedValue([cash]);
  jest.mocked(accountBalances).mockResolvedValue([balance(cash, 1500)]);
  jest.mocked(createAccount).mockRejectedValue(new Error('Enter a three-letter currency code.'));
  await renderScreen();
  await screen.findByText('1 account');

  await user.press(screen.getByRole('button', { name: 'Add account' }));
  await user.type(screen.getByLabelText('Account name'), 'Bank');
  await user.press(screen.getByRole('button', { name: 'Create account' }));

  expect(await screen.findByText('Error: Enter a three-letter currency code.')).toBeOnTheScreen();
  expect(screen.getByLabelText('Account name')).toHaveDisplayValue('Bank');
});

test('tapping an Account opens Actions sheet for transactions, favorite, edit, and archive', async () => {
  const user = userEvent.setup();
  jest.mocked(listManagedAccounts).mockResolvedValueOnce([cash, bank]);
  jest.mocked(accountBalances).mockResolvedValue([balance(cash, 1500), balance(bank, 700)]);
  jest.mocked(setFavoriteAccount).mockImplementation(async () => {
    jest.mocked(listManagedAccounts).mockResolvedValueOnce([
      { ...bank, isFavorite: 1 },
      { ...cash, isFavorite: 0 },
    ]);
    notifyDataChanged();
  });
  await renderScreen();

  await user.press(await screen.findByRole('button', { name: 'Bank' }));
  await user.press(screen.getByRole('button', { name: 'View transactions' }));
  expect(mockPush).toHaveBeenCalledWith({ pathname: '/transactions', params: { accountId: '2' } });

  await user.press(screen.getByRole('button', { name: 'Bank' }));
  await user.press(screen.getByRole('button', { name: 'Set as Quick add favorite' }));
  expect(setFavoriteAccount).toHaveBeenCalledWith(2);
  await waitFor(() =>
    expect(
      screen.queryByRole('button', { name: 'Set as Quick add favorite' }),
    ).not.toBeOnTheScreen(),
  );
});

test('a failed favorite change shows the error inside the Actions sheet', async () => {
  const user = userEvent.setup();
  jest.mocked(listManagedAccounts).mockResolvedValue([cash, bank]);
  jest.mocked(accountBalances).mockResolvedValue([balance(cash, 1500), balance(bank, 700)]);
  jest.mocked(setFavoriteAccount).mockRejectedValue(new Error('Account not found.'));
  await renderScreen();

  await user.press(await screen.findByRole('button', { name: 'Bank' }));
  await user.press(screen.getByRole('button', { name: 'Set as Quick add favorite' }));

  expect(await screen.findByText('Error: Account not found.')).toBeOnTheScreen();
});

test('archiving warns on non-zero balance, favorite, and card parent, then moves Account to Archived', async () => {
  const user = userEvent.setup();
  const card = {
    ...bank,
    id: 3,
    name: 'Visa',
    kind: 'CREDIT_CARD',
    card: { parentAccountId: 1, statementDay: null, dueDay: null },
  } satisfies ManagedAccount;
  jest.mocked(listManagedAccounts).mockResolvedValueOnce([cash, card]);
  jest.mocked(accountBalances).mockResolvedValue([balance(cash, 1500), balance(card, -700)]);
  jest.mocked(creditCardBills).mockResolvedValue([cardBill(card, 700)]);
  jest.mocked(archiveAccount).mockImplementation(async () => {
    jest.mocked(listManagedAccounts).mockResolvedValueOnce([
      { ...card, isFavorite: 1, card: { ...card.card, parentAccountId: null } },
      { ...cash, archived: true, isFavorite: 0 },
    ]);
    notifyDataChanged();
  });
  jest.mocked(restoreAccount).mockImplementation(async () => {
    jest.mocked(listManagedAccounts).mockResolvedValueOnce([
      { ...card, isFavorite: 1, card: { ...card.card, parentAccountId: null } },
      { ...cash, archived: false, isFavorite: 0 },
    ]);
    notifyDataChanged();
  });
  await renderScreen();

  await user.press(await screen.findByRole('button', { name: 'Cash' }));
  await user.press(screen.getByRole('button', { name: 'Archive account' }));
  expect(screen.getByText('Archive Cash?')).toBeOnTheScreen();
  expect(screen.getByText(/Non-zero balance \(\$15\.00\)/)).toBeOnTheScreen();
  expect(screen.getByText(/Quick add favorite/)).toBeOnTheScreen();
  expect(screen.getByText(/Default settlement account for Visa/)).toBeOnTheScreen();

  await user.press(screen.getByRole('button', { name: 'Archive' }));
  expect(archiveAccount).toHaveBeenCalledWith(1);

  const disclosure = await screen.findByRole('button', { name: 'Archived (1)' });
  expect(disclosure).toBeOnTheScreen();
  await user.press(disclosure);
  await user.press(screen.getByRole('button', { name: 'Cash, archived' }));
  await user.press(screen.getByRole('button', { name: 'Restore account' }));
  expect(restoreAccount).toHaveBeenCalledWith(1);
  await waitFor(() =>
    expect(screen.queryByRole('button', { name: 'Archived (1)' })).not.toBeOnTheScreen(),
  );
});

test('all accounts archived shows empty active card with Archived disclosure below', async () => {
  const archivedCash = { ...cash, archived: true, isFavorite: 0 };
  jest.mocked(listManagedAccounts).mockResolvedValue([archivedCash]);
  jest.mocked(accountBalances).mockResolvedValue([balance(archivedCash, 0)]);
  await renderScreen();

  expect(await screen.findByText('No active accounts')).toBeOnTheScreen();
  expect(screen.getByRole('button', { name: 'Archived (1)' })).toBeOnTheScreen();
});

test('Hero combines two Currencies when Display Rate is set and shows raw breakdown', async () => {
  const bdtCash: ManagedAccount = { ...cash, id: 1, name: 'Cash', currencyCode: 'BDT' };
  const usdWise: ManagedAccount = { ...bank, id: 2, name: 'Wise', currencyCode: 'USD' };
  jest.mocked(listManagedAccounts).mockResolvedValue([bdtCash, usdWise]);
  jest.mocked(accountBalances).mockResolvedValue([balance(bdtCash, 10000), balance(usdWise, 1000)]);
  jest.mocked(getDisplayRate).mockResolvedValue({ base: 'USD', quote: 'BDT', rate: 120 });
  await renderScreen();

  expect(await screen.findByText('৳1,300.00')).toBeOnTheScreen();
  expect(screen.getByText('৳100.00 + $10.00')).toBeOnTheScreen();
  expect(screen.getByRole('button', { name: 'Display rate' })).toBeOnTheScreen();
});

test('Cancel closes the add sheet without a write, and a negative opening balance stays', async () => {
  const user = userEvent.setup();
  jest.mocked(listManagedAccounts).mockResolvedValue([cash]);
  jest.mocked(accountBalances).mockResolvedValue([balance(cash, 1500)]);
  await renderScreen();
  await screen.findByText('1 account');

  await user.press(screen.getByRole('button', { name: 'Add account' }));
  await user.clear(screen.getByLabelText('Opening balance'));
  await user.type(screen.getByLabelText('Opening balance'), '-20');
  expect(screen.getByLabelText('Opening balance')).toHaveDisplayValue('-20');
  await user.press(screen.getByRole('button', { name: 'Cancel' }));

  expect(screen.queryByLabelText('Opening balance')).not.toBeOnTheScreen();
  expect(createAccount).not.toHaveBeenCalled();
});

test('a pending create blocks Cancel and dismissal, and a failed create allows a second try', async () => {
  const user = userEvent.setup();
  jest.mocked(listManagedAccounts).mockResolvedValue([cash]);
  jest.mocked(accountBalances).mockResolvedValue([balance(cash, 1500)]);
  const create = Promise.withResolvers<void>();
  jest.mocked(createAccount).mockReturnValueOnce(create.promise);
  await renderScreen();
  await screen.findByText('1 account');

  await user.press(screen.getByRole('button', { name: 'Add account' }));
  await user.type(screen.getByLabelText('Account name'), 'Draft');
  await user.press(screen.getByRole('button', { name: 'Create account' }));
  expect(screen.getByRole('button', { name: 'Cancel' })).toBeDisabled();
  await user.press(screen.getByRole('button', { name: 'Dismiss sheet' }));
  expect(screen.getByLabelText('Account name')).toBeOnTheScreen();

  await act(async () => create.reject(new Error('Create failed')));
  expect(await screen.findByText('Error: Create failed')).toBeOnTheScreen();
  expect(screen.getByLabelText('Account name')).toHaveDisplayValue('Draft');
  expect(screen.getByRole('button', { name: 'Cancel' })).toBeEnabled();

  jest.mocked(createAccount).mockResolvedValueOnce();
  await user.press(screen.getByRole('button', { name: 'Create account' }));
  await waitFor(() => expect(screen.queryByLabelText('Account name')).not.toBeOnTheScreen());
  expect(createAccount).toHaveBeenCalledTimes(2);
});

test('a failed refresh keeps the accounts and shows an alert with Retry', async () => {
  const user = userEvent.setup();
  jest.mocked(listManagedAccounts).mockResolvedValueOnce([cash]);
  jest.mocked(accountBalances).mockResolvedValue([balance(cash, 1500)]);
  await renderScreen();
  await screen.findByText('1 account');

  jest.mocked(listManagedAccounts).mockRejectedValueOnce(new Error('Disk error'));
  await act(async () => notifyDataChanged());

  expect(await screen.findByText('Could not refresh accounts.')).toBeOnTheScreen();
  expect(screen.getByText('Cash')).toBeOnTheScreen();

  jest.mocked(listManagedAccounts).mockResolvedValueOnce([cash, bank]);
  jest.mocked(accountBalances).mockResolvedValue([balance(cash, 1500), balance(bank, 700)]);
  await user.press(screen.getByRole('button', { name: 'Retry' }));

  expect(await screen.findByText('2 accounts')).toBeOnTheScreen();
  expect(screen.queryByText('Could not refresh accounts.')).not.toBeOnTheScreen();
});

describe('a change of day', () => {
  function balancesByDay() {
    const reads = new Map<number, PromiseWithResolvers<AccountBalance[]>[]>();
    jest.mocked(accountBalances).mockImplementation((today) => {
      const read = Promise.withResolvers<AccountBalance[]>();
      reads.set(today!, [...(reads.get(today!) ?? []), read]);
      return read.promise;
    });
    return (date: Date) => reads.get(epochDay(date))?.at(-1);
  }

  test('keeps the previous balances until the balances of the new day arrive', async () => {
    const user = userEvent.setup();
    jest.mocked(listManagedAccounts).mockResolvedValue([cash]);
    const read = balancesByDay();
    await renderScreen(<DayParent days={[day1, day2]} />);
    await act(async () => read(day1)!.resolve([balance(cash, 1500)]));
    expect(await screen.findByText('Cash')).toBeOnTheScreen();

    await user.press(screen.getByRole('button', { name: 'Next day' }));
    expect(screen.getAllByText(/15\.00/)).toHaveLength(2);
    expect(screen.queryByLabelText('Loading accounts')).not.toBeOnTheScreen();

    await act(async () => read(day2)!.resolve([balance(cash, 2500)]));
    await waitFor(() => expect(screen.getAllByText(/25\.00/)).toHaveLength(2));
  });
});

test('Lending retries its own read and keeps Accounts usable', async () => {
  const user = userEvent.setup();
  jest.mocked(listManagedAccounts).mockResolvedValue([cash]);
  jest.mocked(accountBalances).mockResolvedValue([balance(cash, 1500)]);
  jest.mocked(listPeopleWithLendingTotals).mockRejectedValueOnce(new Error('Lending failed'));
  await renderScreen();

  expect(await screen.findByText('Could not load lending')).toBeOnTheScreen();
  expect(screen.getByText('Cash')).toBeOnTheScreen();
  expect(screen.getByRole('button', { name: 'Add account' })).toBeEnabled();
  await user.press(screen.getByRole('button', { name: 'Retry' }));
  expect(await screen.findByRole('button', { name: 'Lending' })).toBeOnTheScreen();
  expect(listManagedAccounts).toHaveBeenCalledTimes(1);
});

test('the default source of a new card is only an active Liquid Account', async () => {
  const user = userEvent.setup();
  const visa = {
    ...bank,
    id: 3,
    name: 'Visa',
    kind: 'CREDIT_CARD',
    card: { parentAccountId: null, statementDay: null, dueDay: null },
  } satisfies ManagedAccount;
  jest.mocked(listManagedAccounts).mockResolvedValue([cash, { ...bank, archived: true }, visa]);
  jest.mocked(accountBalances).mockResolvedValue([cash, bank, visa].map((a) => balance(a, 0)));
  jest.mocked(creditCardBills).mockResolvedValue([cardBill(visa)]);
  await renderScreen();
  await screen.findByRole('button', { name: 'Cash' });
  await user.press(screen.getByRole('button', { name: 'Add account' }));
  await user.press(screen.getByRole('radio', { name: 'Credit card' }));
  expect(screen.getByRole('button', { name: 'Cash, USD, favorite' })).toBeOnTheScreen();
  expect(screen.queryByRole('button', { name: 'Bank, USD' })).not.toBeOnTheScreen();
  expect(screen.queryByRole('button', { name: 'Visa, USD' })).not.toBeOnTheScreen();
});

test('Cash & banks lists only active Liquid Accounts', async () => {
  jest.mocked(listManagedAccounts).mockResolvedValue([bank, { ...cash, archived: true }]);
  jest.mocked(accountBalances).mockResolvedValue([balance(bank, 0), balance(cash, 0)]);
  await renderScreen();
  expect(await screen.findByRole('button', { name: 'Bank' })).toBeOnTheScreen();
  expect(screen.queryByRole('button', { name: 'Cash' })).not.toBeOnTheScreen();
  expect(screen.getByRole('button', { name: 'Archived (1)' })).toBeOnTheScreen();
});

test('Investments lists only active Investments', async () => {
  const fund = { ...bank, id: 4, name: 'Fund', kind: 'INVESTMENT' } satisfies ManagedAccount;
  jest.mocked(listManagedAccounts).mockResolvedValue([cash, { ...fund, archived: true }]);
  jest.mocked(accountBalances).mockResolvedValue([balance(cash, 0), balance(fund, 0)]);
  jest.mocked(investmentBalances).mockResolvedValue([investmentMetric(fund)]);
  await renderScreen();
  expect(await screen.findByRole('button', { name: 'Cash' })).toBeOnTheScreen();
  expect(screen.queryByText('Investments')).not.toBeOnTheScreen();
  expect(screen.getByRole('button', { name: 'Archived (1)' })).toBeOnTheScreen();
});

test('archiving warns only about active cards that pay from the Account', async () => {
  const user = userEvent.setup();
  const card = {
    ...bank,
    id: 3,
    name: 'Visa',
    kind: 'CREDIT_CARD',
    card: { parentAccountId: 1, statementDay: null, dueDay: null },
  } satisfies ManagedAccount;
  const oldCard = { ...card, id: 4, name: 'Old card', archived: true } satisfies ManagedAccount;
  jest.mocked(listManagedAccounts).mockResolvedValue([cash, card, oldCard]);
  jest.mocked(accountBalances).mockResolvedValue([cash, card, oldCard].map((a) => balance(a, 0)));
  jest.mocked(creditCardBills).mockResolvedValue([cardBill(card), cardBill(oldCard)]);
  await renderScreen();
  await user.press(await screen.findByRole('button', { name: 'Cash' }));
  await user.press(screen.getByRole('button', { name: 'Archive account' }));
  expect(screen.getByText(/Default settlement account for Visa/)).toBeOnTheScreen();
  expect(screen.queryByText(/Old card/)).not.toBeOnTheScreen();
});

test('create a card with a parent in another Currency, statement days and an opening amount owed', async () => {
  const user = userEvent.setup();
  jest.mocked(listManagedAccounts).mockResolvedValue([cash]);
  jest.mocked(accountBalances).mockResolvedValue([balance(cash, 1500)]);
  jest.mocked(createAccount).mockResolvedValue();
  await renderScreen();
  await screen.findByText('1 account');
  await user.press(screen.getByRole('button', { name: 'Add account' }));
  await user.press(screen.getByRole('radio', { name: 'Credit card' }));
  await user.type(screen.getByLabelText('Account name'), 'Visa');
  await user.type(screen.getByLabelText('Currency code'), 'BDT');
  await user.clear(screen.getByLabelText('Owed now'));
  await user.type(screen.getByLabelText('Owed now'), '25.50');
  await user.press(screen.getByRole('button', { name: 'Cash, USD, favorite' }));
  expect(screen.getByRole('button', { name: 'Cash, USD, favorite' })).toBeSelected();
  await user.type(screen.getByLabelText('Statement day'), '20');
  await user.type(screen.getByLabelText('Due day'), '5');
  await user.press(screen.getByRole('button', { name: 'Create account' }));
  await waitFor(() =>
    expect(createAccount).toHaveBeenCalledWith(
      expect.objectContaining({
        currencyCode: 'BDT',
        kind: 'CREDIT_CARD',
        card: { parentAccountId: 1, statementDay: 20, dueDay: 5 },
        openingBalance: '-25.50',
      }),
    ),
  );
});

test('convert an imported Account without changing its signed opening balance and rename it', async () => {
  const user = userEvent.setup();
  const imported = { ...bank, openingBalanceMinor: -2500 };
  jest.mocked(listManagedAccounts).mockResolvedValue([cash, imported]);
  jest.mocked(accountBalances).mockResolvedValue([balance(cash, 1500), balance(bank, -4000)]);
  jest.mocked(updateAccount).mockResolvedValue();
  await renderScreen();
  await user.press(await screen.findByRole('button', { name: 'Bank' }));
  await user.press(screen.getByRole('button', { name: 'Edit details' }));
  await user.press(screen.getByRole('radio', { name: 'Credit card' }));
  expect(screen.getByLabelText('Opening amount owed')).toHaveDisplayValue('25');
  expect(screen.getByLabelText('Currency code')).toHaveProp('editable', false);
  await user.clear(screen.getByLabelText('Account name'));
  await user.type(screen.getByLabelText('Account name'), 'Visa');
  await user.press(screen.getByRole('button', { name: 'Save account' }));
  await waitFor(() =>
    expect(updateAccount).toHaveBeenCalledWith(
      2,
      expect.objectContaining({ name: 'Visa', kind: 'CREDIT_CARD', openingBalance: '-25' }),
    ),
  );
});

test('editing a Credit Card shows its settings, keeps its days across kind changes, and saves an Account without them', async () => {
  const user = userEvent.setup();
  const card = {
    ...bank,
    name: 'Visa',
    openingBalanceMinor: -700,
    kind: 'CREDIT_CARD',
    card: { parentAccountId: 1, statementDay: 20, dueDay: 5 },
  } satisfies ManagedAccount;
  jest.mocked(listManagedAccounts).mockResolvedValue([cash, card]);
  jest.mocked(accountBalances).mockResolvedValue([balance(cash, 1500), balance(card, -700)]);
  jest.mocked(creditCardBills).mockResolvedValue([cardBill(card, 700)]);
  jest.mocked(updateAccount).mockResolvedValue();
  await renderScreen();
  await user.press(await screen.findByRole('button', { name: 'Visa' }));
  await user.press(screen.getByRole('button', { name: 'Edit details' }));
  expect(screen.getByRole('radio', { name: 'Credit card' })).toBeChecked();
  expect(screen.getByLabelText('Opening amount owed')).toHaveDisplayValue('7');
  expect(screen.getByRole('button', { name: 'Cash, USD, favorite' })).toBeSelected();
  expect(screen.getByLabelText('Statement day')).toHaveDisplayValue('20');
  expect(screen.getByLabelText('Due day')).toHaveDisplayValue('5');

  await user.press(screen.getByRole('radio', { name: 'Account' }));
  expect(screen.queryByLabelText('Statement day')).not.toBeOnTheScreen();
  await user.press(screen.getByRole('radio', { name: 'Credit card' }));
  expect(screen.getByLabelText('Statement day')).toHaveDisplayValue('20');
  expect(screen.getByLabelText('Due day')).toHaveDisplayValue('5');
  expect(screen.getByRole('button', { name: 'Cash, USD, favorite' })).not.toBeSelected();
  await user.press(screen.getByRole('radio', { name: 'Account' }));
  await user.press(screen.getByRole('button', { name: 'Save account' }));
  await waitFor(() =>
    expect(updateAccount).toHaveBeenCalledWith(2, {
      id: 2,
      name: 'Visa',
      currencyCode: 'USD',
      openingBalance: '-7',
      kind: 'LIQUID',
    }),
  );
});

test('separates Credit cards from Cash & banks and offers Settle bill in Actions sheet', async () => {
  const user = userEvent.setup();
  const card = {
    ...bank,
    kind: 'CREDIT_CARD',
    card: { parentAccountId: 1, statementDay: null, dueDay: null },
  } satisfies ManagedAccount;
  jest.mocked(listManagedAccounts).mockResolvedValue([cash, card]);
  jest.mocked(accountBalances).mockResolvedValue([balance(cash, 1500), balance(card, -700)]);
  jest.mocked(creditCardBills).mockResolvedValueOnce([
    {
      accountId: 2,
      ...card.card,
      billMinor: 700,
      owedMinor: 700,
      unbilledMinor: 0,
      creditMinor: 0,
      statementMinor: 0,
      beforeFirstStatement: false,
      statementDate: null,
      nextStatementDate: null,
      dueDate: null,
      overdue: false,
    },
  ]);
  await renderScreen();
  expect(await screen.findByText('Credit cards')).toBeOnTheScreen();
  expect(screen.getByText('$7.00 billed')).toBeOnTheScreen();
  expect(screen.getAllByText('$15.00')).toHaveLength(2);

  await user.press(screen.getByRole('button', { name: 'Bank' }));
  await user.press(screen.getByRole('button', { name: 'Settle bill ($7.00)' }));
  expect(mockPush).toHaveBeenCalledWith({
    pathname: '/quick-add',
    params: { mode: 'TRANSFER', toId: '2', accountId: '1' },
  });
});

test('creating an Investment frames it as a pooled bucket with an Already invested balance', async () => {
  const user = userEvent.setup();
  jest.mocked(listManagedAccounts).mockResolvedValue([cash]);
  jest.mocked(accountBalances).mockResolvedValue([balance(cash, 1500)]);
  jest.mocked(createAccount).mockResolvedValue();
  await renderScreen();
  await screen.findByText('1 account');

  await user.press(screen.getByRole('button', { name: 'Add account' }));
  await user.press(screen.getByRole('radio', { name: 'Investment' }));
  expect(screen.getByLabelText('Already invested (before tracking here)')).toBeOnTheScreen();
  expect(screen.getByText(/Use one Investment per asset type/i)).toBeOnTheScreen();
  await user.type(screen.getByLabelText('Account name'), 'Savings Certificates');
  await user.type(screen.getByLabelText('Currency code'), 'BDT');
  await user.press(screen.getByRole('button', { name: 'Create investment' }));

  await waitFor(() =>
    expect(createAccount).toHaveBeenCalledWith(
      expect.objectContaining({
        name: 'Savings Certificates',
        currencyCode: 'BDT',
        kind: 'INVESTMENT',
      }),
    ),
  );
});

test('Actions sheet hides Delete account for used Accounts and deletes empty Accounts with warnings', async () => {
  const user = userEvent.setup();
  const usedCash: ManagedAccount = { ...cash, isDeletable: 0 };
  const emptyBank: ManagedAccount = {
    ...bank,
    openingBalanceMinor: 25000,
    isFavorite: 1,
    isDeletable: 1,
  };
  const card = {
    id: 3,
    name: 'Visa',
    currencyCode: 'USD',
    openingBalanceMinor: 0,
    isFavorite: 0,
    archived: false,
    isDeletable: 0,
    kind: 'CREDIT_CARD',
    card: { ...emptyCardSettings, parentAccountId: emptyBank.id },
  } satisfies ManagedAccount;
  const pendingDelete = Promise.withResolvers<void>();
  jest.mocked(listManagedAccounts).mockResolvedValueOnce([usedCash, emptyBank, card]);
  jest
    .mocked(accountBalances)
    .mockResolvedValue([balance(usedCash, 1500), balance(emptyBank, 25000), balance(card, 0)]);
  jest.mocked(creditCardBills).mockResolvedValue([cardBill(card)]);
  jest.mocked(deleteAccount).mockImplementation(async () => {
    await pendingDelete.promise;
    jest
      .mocked(listManagedAccounts)
      .mockResolvedValueOnce([
        usedCash,
        { ...card, card: { ...card.card, parentAccountId: null } },
      ]);
    notifyDataChanged();
  });
  await renderScreen();

  await user.press(await screen.findByRole('button', { name: 'Cash' }));
  expect(screen.getByRole('button', { name: 'Archive account' })).toBeOnTheScreen();
  expect(screen.queryByRole('button', { name: 'Delete account' })).not.toBeOnTheScreen();
  await user.press(screen.getByRole('button', { name: 'Close' }));

  await user.press(screen.getByRole('button', { name: 'Bank' }));
  await user.press(screen.getByRole('button', { name: 'Delete account' }));
  expect(screen.getByText('Delete Bank?')).toBeOnTheScreen();
  expect(screen.getByText(/Opening balance of \$250\.00 leaves your totals\./)).toBeOnTheScreen();
  expect(
    screen.getByText(/This is your Quick add favorite\. Another active Account takes over\./),
  ).toBeOnTheScreen();
  expect(
    screen.getByText(/Visa pays from this Account\. That link is cleared\./),
  ).toBeOnTheScreen();
  expect(screen.getByText(/No Transactions use this Account\./)).toBeOnTheScreen();
  expect(screen.getByText(/You cannot undo this\./)).toBeOnTheScreen();

  await user.press(screen.getByRole('button', { name: 'Delete' }));
  expect(deleteAccount).toHaveBeenCalledWith(2);
  expect(screen.getByRole('button', { name: 'Cancel' })).toBeDisabled();
  await user.press(screen.getByRole('button', { name: 'Dismiss sheet' }));
  expect(screen.getByText('Delete Bank?')).toBeOnTheScreen();

  await act(async () => pendingDelete.resolve());
  await waitFor(() => expect(screen.queryByText('Delete Bank?')).not.toBeOnTheScreen());
  expect(screen.queryByRole('button', { name: 'Bank' })).not.toBeOnTheScreen();
});

test('a failed delete hides warnings and bullets, shows the error, and offers only Close', async () => {
  const user = userEvent.setup();
  const emptyBank: ManagedAccount = { ...bank, openingBalanceMinor: 500, isDeletable: 1 };
  jest.mocked(listManagedAccounts).mockResolvedValue([cash, emptyBank]);
  jest.mocked(accountBalances).mockResolvedValue([balance(cash, 0), balance(emptyBank, 500)]);
  jest
    .mocked(deleteAccount)
    .mockRejectedValueOnce(
      new Error(
        'A Transaction now uses this Account, so it cannot be deleted. Archive it instead.',
      ),
    );
  await renderScreen();

  await user.press(await screen.findByRole('button', { name: 'Bank' }));
  await user.press(screen.getByRole('button', { name: 'Delete account' }));
  await user.press(screen.getByRole('button', { name: 'Delete' }));

  expect(
    await screen.findByText(
      /A Transaction now uses this Account, so it cannot be deleted\. Archive it instead\./,
    ),
  ).toBeOnTheScreen();
  expect(screen.queryByText(/Opening balance/)).not.toBeOnTheScreen();
  expect(screen.queryByText(/You cannot undo this\./)).not.toBeOnTheScreen();
  expect(screen.queryByRole('button', { name: 'Delete' })).not.toBeOnTheScreen();
  expect(screen.queryByRole('button', { name: 'Cancel' })).not.toBeOnTheScreen();

  await user.press(screen.getByRole('button', { name: 'Close' }));
  expect(screen.queryByText('Delete Bank?')).not.toBeOnTheScreen();
});

test('Archived sheet offers Delete account only for empty archived Accounts', async () => {
  const user = userEvent.setup();
  const archivedEmpty: ManagedAccount = { ...bank, archived: true, isDeletable: 1 };
  const archivedUsed: ManagedAccount = { ...cash, archived: true, isFavorite: 0, isDeletable: 0 };
  jest.mocked(listManagedAccounts).mockResolvedValueOnce([archivedEmpty, archivedUsed]);
  jest
    .mocked(accountBalances)
    .mockResolvedValue([balance(archivedEmpty, 0), balance(archivedUsed, 0)]);
  jest.mocked(deleteAccount).mockImplementation(async () => {
    jest.mocked(listManagedAccounts).mockResolvedValueOnce([archivedUsed]);
    notifyDataChanged();
  });
  await renderScreen();

  await user.press(await screen.findByRole('button', { name: 'Archived (2)' }));
  await user.press(screen.getByRole('button', { name: 'Cash, archived' }));
  expect(screen.queryByRole('button', { name: 'Delete account' })).not.toBeOnTheScreen();
  await user.press(screen.getByRole('button', { name: 'Close' }));

  await user.press(screen.getByRole('button', { name: 'Bank, archived' }));
  await user.press(screen.getByRole('button', { name: 'Delete account' }));
  expect(screen.getByText('Delete Bank?')).toBeOnTheScreen();
  await user.press(screen.getByRole('button', { name: 'Delete' }));
  expect(deleteAccount).toHaveBeenCalledWith(2);
  expect(await screen.findByRole('button', { name: 'Archived (1)' })).toBeOnTheScreen();
});
