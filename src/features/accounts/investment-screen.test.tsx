import type { ReactNode } from 'react';
import { act, screen, userEvent } from '@testing-library/react-native';
import {
  archiveAccount,
  createAccount,
  deleteAccount,
  listManagedAccounts,
  setFavoriteAccount,
  type AccountInput,
} from '@/lib/accounts';
import { epochDay } from '@/lib/database';
import { recordValuation } from '@/lib/investments';
import { createQueryClient } from '@/lib/query-client';
import { addQuickTransaction } from '@/lib/quick-add-tags';
import { addTransfer } from '@/lib/transfers';
import { failQueries, holdQueries, sqlite } from '@/test/expo-sqlite-stand-in';
import { freshDatabase } from '@/test/fresh-database';
import { addTransaction } from '@/test/ledger-rows';
import { renderWithQueries } from '@/test/render-with-queries';
import { InvestmentScreen } from './investment-screen';
import { AccountsScreen } from './index';

jest.mock('expo-sqlite', () => jest.requireActual('@/test/expo-sqlite-stand-in'));
const mockPush = jest.fn();
const mockBack = jest.fn();
let mockAccountId = '';
jest.mock('expo-router', () => ({
  Link: ({ children }: { children: ReactNode }) => children,
  router: {
    push: (...args: unknown[]) => mockPush(...args),
    back: (...args: unknown[]) => mockBack(...args),
  },
  Stack: {
    Screen: ({ options }: { options?: { headerRight?: () => ReactNode } }) =>
      options?.headerRight?.() ?? null,
  },
  useLocalSearchParams: () => ({ accountId: mockAccountId }),
}));
jest.mock('expo-symbols', () => ({ SymbolView: () => null }));
jest.mock('react-native-safe-area-context', () => ({
  useSafeAreaInsets: () => ({ top: 0, right: 0, bottom: 0, left: 0 }),
}));
// Jest resolves the iOS sheet. The shared sheet is a React Native Modal that RNTL renders.
jest.mock('@/components/app-sheet', () => jest.requireActual('@/components/app-sheet.tsx'));

const pastDay = new Date(2026, 10, 9, 12);

const fund = (openingBalance: string): AccountInput => ({
  name: 'Fund',
  currencyCode: 'USD',
  openingBalance,
  kind: 'INVESTMENT',
});
const bank: AccountInput = {
  name: 'Bank',
  currencyCode: 'USD',
  openingBalance: '500',
  kind: 'LIQUID',
};

/** Replaces the Cash Account of a new install with these Accounts, and returns the new ids. */
async function replaceAccounts(...inputs: AccountInput[]) {
  for (const { id } of await listManagedAccounts()) await deleteAccount(id);
  for (const input of inputs) await createAccount(input);
  const accounts = await listManagedAccounts();
  return inputs.map((input) => accounts.find((account) => account.name === input.name)!.id);
}

async function storedAccount(name: string) {
  return (await listManagedAccounts()).find((account) => account.name === name);
}

function payDividend(investmentAccountId: number, accountId: number, amountMinor: number) {
  return addQuickTransaction(
    {
      type: 'INCOME',
      amountMinor,
      accountId,
      categoryId: null,
      investmentAccountId,
      date: pastDay,
      note: null,
    },
    '',
  );
}

async function openInvestment(id: number, client = createQueryClient()) {
  mockAccountId = String(id);
  return renderWithQueries(<InvestmentScreen />, client);
}

/** Opens Accounts first, as the app does, so that the Investment screen has the overview. */
async function visitAccounts() {
  const client = createQueryClient();
  const accounts = await renderWithQueries(<AccountsScreen />, client);
  await screen.findByText('Fund');
  await accounts.unmount();
  return client;
}

/** The text of the metric row with this label, such as "Invested$1,500.00". */
const metric = (label: string) => screen.getByText(label).parent;

beforeEach(async () => {
  mockPush.mockReset();
  mockBack.mockReset();
  mockAccountId = '';
  await freshDatabase();
});

test('Investment detail shows disabled actions until the reads finish', async () => {
  const [fundId] = await replaceAccounts(fund('100'));
  const client = await visitAccounts();
  const read = holdQueries();
  await openInvestment(fundId, client);

  expect(await screen.findByRole('progressbar', { name: 'Loading investment' })).toBeOnTheScreen();
  expect(screen.getByText('Current value')).toBeOnTheScreen();
  expect(screen.getByText('History')).toBeOnTheScreen();
  expect(screen.getByText('Add a liquid Account to receive dividends.')).toBeOnTheScreen();
  expect(screen.getByRole('button', { name: 'Update value' })).toBeDisabled();
  expect(screen.getByRole('button', { name: 'Invest more' })).toBeDisabled();
  expect(screen.getByRole('button', { name: 'Dividend' })).toBeDisabled();
  expect(screen.getByRole('button', { name: 'Withdraw' })).toBeDisabled();
  expect(screen.queryByText('Value growth')).toBeNull();
  expect(screen.queryByText('Total return')).toBeNull();

  await act(async () => read.release());
  expect(await screen.findByRole('button', { name: 'Update value' })).toBeEnabled();
  expect(screen.getByRole('button', { name: 'Invest more' })).toBeEnabled();
  expect(screen.getByRole('button', { name: 'Dividend' })).toBeDisabled();
  expect(screen.getByRole('button', { name: 'Withdraw' })).toBeEnabled();
  expect(screen.queryByRole('progressbar', { name: 'Loading investment' })).toBeNull();
});

test('an archived Liquid Account does not count while the Investment loads or after', async () => {
  const [fundId, bankId] = await replaceAccounts(fund('100'), bank);
  await archiveAccount(bankId);
  const client = await visitAccounts();
  const read = holdQueries();
  await openInvestment(fundId, client);

  expect(await screen.findByRole('progressbar', { name: 'Loading investment' })).toBeOnTheScreen();
  expect(screen.getByText('Add a liquid Account to receive dividends.')).toBeOnTheScreen();

  await act(async () => read.release());
  expect(await screen.findByRole('button', { name: 'Update value' })).toBeEnabled();
  expect(screen.getByText('Add a liquid Account to receive dividends.')).toBeOnTheScreen();
});

test('unvalued bucket shows Invested and Dividends paid, and hides Total return and Value growth', async () => {
  const [fundId, bankId] = await replaceAccounts(fund('1500'), bank);
  await payDividend(fundId, bankId, 12000);
  await openInvestment(fundId);

  expect(await screen.findByText('Invested')).toBeOnTheScreen();
  expect(metric('Invested')).toHaveTextContent('Invested$1,500.00');
  expect(metric('Dividends paid')).toHaveTextContent('Dividends paid$120.00');
  expect(screen.queryByText('Total return')).toBeNull();
  expect(screen.queryByText('Value growth')).toBeNull();
});

test('valued bucket shows Invested, Total return, Value growth, and Dividends paid', async () => {
  const [fundId, bankId] = await replaceAccounts(fund('1500'), bank);
  await recordValuation(fundId, 170000, epochDay(pastDay));
  await payDividend(fundId, bankId, 12000);
  await openInvestment(fundId);

  expect(await screen.findByText('Total return')).toBeOnTheScreen();
  expect(screen.getByText('$1,700.00')).toBeOnTheScreen();
  expect(metric('Invested')).toHaveTextContent('Invested$1,500.00');
  expect(metric('Total return')).toHaveTextContent('Total return$320.00');
  expect(metric('Value growth')).toHaveTextContent('Value growth$200.00');
  expect(metric('Dividends paid')).toHaveTextContent('Dividends paid$120.00');
});

test('empty bucket labels primary action Invest and disables Withdraw', async () => {
  const [fundId] = await replaceAccounts(fund('0'), bank);
  await openInvestment(fundId);
  expect(await screen.findByRole('button', { name: 'Invest' })).toBeEnabled();
  expect(screen.getByRole('button', { name: 'Withdraw' })).toBeDisabled();
});

test('actions prefill Quick Add for Invest more, Dividend, and Withdraw', async () => {
  const user = userEvent.setup();
  const [fundId, bankId] = await replaceAccounts(fund('100'), bank);
  await setFavoriteAccount(bankId);
  await openInvestment(fundId);
  await user.press(await screen.findByRole('button', { name: 'Invest more' }));
  expect(mockPush).toHaveBeenLastCalledWith({
    pathname: '/quick-add',
    params: { mode: 'TRANSFER', toId: String(fundId), accountId: String(bankId) },
  });
  await user.press(screen.getByRole('button', { name: 'Dividend' }));
  expect(mockPush).toHaveBeenLastCalledWith({
    pathname: '/quick-add',
    params: { mode: 'TRANSFER', accountId: String(fundId), dividend: '1', toId: String(bankId) },
  });
  await user.press(screen.getByRole('button', { name: 'Withdraw' }));
  expect(mockPush).toHaveBeenLastCalledWith({
    pathname: '/quick-add',
    params: { mode: 'TRANSFER', accountId: String(fundId), toId: String(bankId) },
  });
});

test('history labels transfers by direction and renders transaction notes inline', async () => {
  const [fundId, bankId] = await replaceAccounts(fund('0'), bank);
  await addTransfer({
    amountMinor: 50000,
    fromAccountId: bankId,
    toAccountId: fundId,
    note: '2026 5-yr cert',
    date: pastDay,
  });
  await addTransfer({
    amountMinor: 30000,
    fromAccountId: fundId,
    toAccountId: bankId,
    note: '2021 cert matured',
    date: pastDay,
  });
  await openInvestment(fundId);

  expect(await screen.findByText('2026 5-yr cert')).toBeOnTheScreen();
  expect(screen.getByText('2021 cert matured')).toBeOnTheScreen();
  expect(screen.getByText('Withdrew')).toBeOnTheScreen();
  expect(screen.getAllByText('Invested')).toHaveLength(2);
  expect(screen.getByText('+$500.00')).toBeOnTheScreen();
  expect(screen.getByText('−$300.00')).toBeOnTheScreen();
});

test('Save value stays disabled while the balance loads and the draft stays editable', async () => {
  const user = userEvent.setup();
  const [fundId] = await replaceAccounts(fund('100'));
  await openInvestment(fundId);
  const read = holdQueries();
  await user.press(await screen.findByRole('button', { name: 'Update value' }));

  expect(await screen.findByRole('progressbar', { name: 'Loading balance' })).toBeOnTheScreen();
  expect(screen.getByRole('button', { name: 'Save value' })).toBeDisabled();
  expect(screen.getByRole('button', { name: 'Yesterday' })).toBeEnabled();
  expect(screen.getByRole('button', { name: 'Cancel' })).toBeEnabled();
  const input = screen.getByLabelText('New total');
  await user.clear(input);
  await user.type(input, '120');

  await act(async () => read.release());
  expect(await screen.findByText('+$20.00')).toBeOnTheScreen();
  expect(screen.getByRole('button', { name: 'Save value' })).toBeEnabled();
  expect(screen.getByLabelText('New total')).toHaveDisplayValue('120');
});

test('a failed balance refresh uses the sheet fallback and retry keeps the draft', async () => {
  const user = userEvent.setup();
  const [fundId, bankId] = await replaceAccounts(fund('100'), bank);
  await openInvestment(fundId);
  await user.press(await screen.findByRole('button', { name: 'Update value' }));
  const input = screen.getByLabelText('New total');
  await user.clear(input);
  await user.type(input, '120');
  expect(await screen.findByText('+$20.00')).toBeOnTheScreen();
  expect(screen.getByRole('button', { name: 'Save value' })).toBeEnabled();

  // The Transfer writes legs without reading them, so only the refresh after it fails.
  const recover = failQueries(new Error('Balance unavailable'), { table: 'legs' });
  await act(() =>
    addTransfer({ amountMinor: 1000, fromAccountId: bankId, toAccountId: fundId, note: null }),
  );
  expect(await screen.findByText('Could not load the balance.')).toBeOnTheScreen();
  expect(screen.queryByRole('button', { name: 'Save value' })).toBeNull();
  expect(screen.getByLabelText('New total')).toHaveDisplayValue('120');
  expect(screen.getByRole('button', { name: 'Yesterday' })).toBeEnabled();

  recover();
  await user.press(screen.getByRole('button', { name: 'Retry balance' }));
  expect(await screen.findByText('+$10.00')).toBeOnTheScreen();
  expect(screen.getByRole('button', { name: 'Save value' })).toBeEnabled();
});

test('an Investment can be archived from its Edit sheet with non-zero warning', async () => {
  const user = userEvent.setup();
  const [fundId] = await replaceAccounts(fund('100'));
  await openInvestment(fundId);

  await user.press(await screen.findByRole('button', { name: 'Edit' }));
  await user.press(screen.getByRole('button', { name: 'Archive investment' }));
  expect(screen.getByText('Archive Fund?')).toBeOnTheScreen();
  expect(screen.getByText(/Non-zero balance \(\$100\.00\)/)).toBeOnTheScreen();
  await user.press(screen.getByRole('button', { name: 'Archive' }));

  expect(mockBack).toHaveBeenCalledTimes(1);
  expect(await storedAccount('Fund')).toMatchObject({ archived: true });
});

test('an archived Investment shows Restore instead of active transfer actions', async () => {
  const user = userEvent.setup();
  const [fundId] = await replaceAccounts(fund('0'));
  await archiveAccount(fundId);
  await openInvestment(fundId);

  expect(await screen.findByText('Archived')).toBeOnTheScreen();
  expect(screen.queryByRole('button', { name: 'Update value' })).toBeNull();
  await user.press(screen.getByRole('button', { name: 'Restore investment' }));

  expect(await screen.findByRole('button', { name: 'Update value' })).toBeOnTheScreen();
  expect(screen.queryByText('Archived')).toBeNull();
});

test('an empty Investment can be deleted from its Edit sheet and returns to Accounts', async () => {
  const user = userEvent.setup();
  const [fundId] = await replaceAccounts(fund('0'));
  await openInvestment(fundId);

  await user.press(await screen.findByRole('button', { name: 'Edit' }));
  await user.press(screen.getByRole('button', { name: 'Delete investment' }));
  expect(screen.getByText('Delete Fund?')).toBeOnTheScreen();
  expect(screen.getByText(/No Transactions use this Investment\./)).toBeOnTheScreen();
  await user.press(screen.getByRole('button', { name: 'Delete' }));

  expect(mockBack).toHaveBeenCalledTimes(1);
  expect(await storedAccount('Fund')).toBeUndefined();
});

test('a used Investment hides Delete investment in its Edit sheet', async () => {
  const user = userEvent.setup();
  const [fundId] = await replaceAccounts(fund('100'));
  await recordValuation(fundId, 15000, epochDay(pastDay));
  await openInvestment(fundId);

  await user.press(await screen.findByRole('button', { name: 'Edit' }));
  expect(screen.getByRole('button', { name: 'Archive investment' })).toBeOnTheScreen();
  expect(screen.queryByRole('button', { name: 'Delete investment' })).not.toBeOnTheScreen();
});

test('a failed Investment delete keeps the confirmation sheet open with Close and does not go back', async () => {
  const user = userEvent.setup();
  const [fundId] = await replaceAccounts(fund('0'));
  await openInvestment(fundId);

  await user.press(await screen.findByRole('button', { name: 'Edit' }));
  await user.press(screen.getByRole('button', { name: 'Delete investment' }));
  // Another write uses the Investment after the screen read it.
  addTransaction(sqlite, { type: 'INCOME', amountMinor: 100, date: 20000, accountId: fundId });
  await user.press(screen.getByRole('button', { name: 'Delete' }));

  expect(
    await screen.findByText(
      /A Transaction now uses this Investment, so it cannot be deleted\. Archive it instead\./,
    ),
  ).toBeOnTheScreen();
  expect(mockBack).not.toHaveBeenCalled();
  expect(screen.queryByRole('button', { name: 'Delete' })).not.toBeOnTheScreen();
  await user.press(screen.getByRole('button', { name: 'Close' }));
  expect(screen.queryByText('Delete Fund?')).not.toBeOnTheScreen();
});
