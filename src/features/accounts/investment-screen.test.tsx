import type { ReactNode } from 'react';
import { act, screen, userEvent, waitFor } from '@testing-library/react-native';
import { archiveAccount, setFavoriteAccount } from '@/lib/accounts';
import { epochDay } from '@/lib/database';
import { recordValuation } from '@/lib/investments';
import { createQueryClient } from '@/lib/query-client';
import { addQuickTransaction } from '@/lib/quick-add-tags';
import { addTransfer } from '@/lib/transfers';
import { investment, liquid, replaceAccounts, storedAccount } from '@/test/app-data';
import {
  failQueries,
  failReadsAfterNextCommit,
  holdQueries,
  sqlite,
} from '@/test/expo-sqlite-stand-in';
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

const pastDay = new Date(2026, 10, 9, 12);

const fund = (openingBalance: string) => investment('Fund', openingBalance);
const bank = liquid('Bank', '500');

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
  expect(screen.getByText('No activity yet.')).toBeOnTheScreen();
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

  const recover = failReadsAfterNextCommit(new Error('Balance unavailable'));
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

test('a failed value keeps the draft, a change to the value removes the error, and a saved value closes the sheet', async () => {
  const user = userEvent.setup();
  const [fundId] = await replaceAccounts(fund('100'));
  await openInvestment(fundId);
  await user.press(await screen.findByRole('button', { name: 'Update value' }));
  const input = screen.getByLabelText('New total');
  await user.clear(input);
  await user.type(input, '120.123');
  expect(screen.getByText('Enter an amount with at most two decimal places.')).toBeOnTheScreen();
  await user.clear(input);
  await user.type(input, '120');
  expect(await screen.findByText('+$20.00')).toBeOnTheScreen();
  const hold = holdQueries();
  await user.press(screen.getByRole('button', { name: 'Save value' }));
  expect(await screen.findByRole('button', { name: 'Save value', busy: true })).toBeDisabled();
  expect(screen.getByRole('button', { name: 'Cancel' })).toBeDisabled();
  await act(async () => hold.fail(new Error('Disk full')));
  expect(await screen.findByText('Disk full')).toBeOnTheScreen();
  expect(input).toHaveDisplayValue('120');

  await user.type(input, '.50');
  await waitFor(() => expect(screen.queryByText('Disk full')).not.toBeOnTheScreen());
  await user.press(screen.getByRole('button', { name: 'Save value' }));
  await waitFor(() => expect(screen.queryByLabelText('New total')).not.toBeOnTheScreen());
  expect(await screen.findByText('$120.50')).toBeOnTheScreen();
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

test('a failed restore shows its error, and the user can restore again', async () => {
  const user = userEvent.setup();
  const [fundId] = await replaceAccounts(fund('0'));
  await archiveAccount(fundId);
  await openInvestment(fundId);
  const restore = async () =>
    user.press(await screen.findByRole('button', { name: 'Restore investment' }));
  const stopFailing = failQueries(new Error('Disk full'), { writes: true });
  await restore();
  expect(await screen.findByText('Disk full')).toBeOnTheScreen();
  stopFailing();
  await restore();
  expect(await screen.findByRole('button', { name: 'Update value' })).toBeOnTheScreen();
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
  expect(
    screen.queryByText('Leave 0 if funding via Transfer. Currency is fixed after creation.'),
  ).not.toBeOnTheScreen();
  expect(screen.getByRole('button', { name: 'Archive investment' })).toBeOnTheScreen();
  expect(screen.queryByRole('button', { name: 'Delete investment' })).not.toBeOnTheScreen();
});

test('a failed Investment delete keeps the confirmation sheet open with Close and does not go back', async () => {
  const user = userEvent.setup();
  const [fundId] = await replaceAccounts(fund('0'));
  await openInvestment(fundId);

  await user.press(await screen.findByRole('button', { name: 'Edit' }));
  await user.press(screen.getByRole('button', { name: 'Delete investment' }));
  // A Transaction uses the Investment after the screen read it. A public write would refresh
  // the screen, so the test writes to the store directly.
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

test.each(['Archive', 'Delete'])(
  'after a failed %s, the sheet offers it again when it opens again',
  async (action) => {
    const user = userEvent.setup();
    const [fundId] = await replaceAccounts(fund('0'));
    await openInvestment(fundId);
    const openConfirmation = async () => {
      await user.press(await screen.findByRole('button', { name: 'Edit' }));
      await user.press(screen.getByRole('button', { name: `${action} investment` }));
    };
    await openConfirmation();
    const hold = holdQueries();
    await user.press(screen.getByRole('button', { name: action }));
    expect(screen.getByRole('button', { name: 'Cancel' })).toBeDisabled();
    await act(async () => hold.fail(new Error('Disk full')));
    expect(await screen.findByText('Disk full')).toBeOnTheScreen();
    await user.press(screen.getByRole('button', { name: /^(Close|Cancel)$/ }));

    await openConfirmation();
    expect(screen.queryByText('Disk full')).not.toBeOnTheScreen();
    await user.press(screen.getByRole('button', { name: action }));
    await waitFor(() => expect(mockBack).toHaveBeenCalledTimes(1));
  },
);
