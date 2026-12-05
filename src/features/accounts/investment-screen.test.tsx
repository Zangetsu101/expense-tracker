import { act, screen, userEvent } from '@testing-library/react-native';
import { archiveAccount, deleteAccount, restoreAccount } from '@/lib/accounts';
import { epochDay } from '@/lib/database';
import { investmentHistory } from '@/lib/investments';
import { createQueryClient } from '@/lib/query-client';
import { accountBalances } from '@/lib/reports';
import { renderWithQueries } from '@/test/render-with-queries';
import { InvestmentScreen } from './investment-screen';
import { accountsOverviewQuery, type AccountsOverview } from './queries';

const mockPush = jest.fn();
const mockBack = jest.fn();
jest.mock('expo-router', () => ({
  Link: ({ children }: { children: React.ReactNode }) => children,
  router: {
    push: (...args: unknown[]) => mockPush(...args),
    back: (...args: unknown[]) => mockBack(...args),
  },
  Stack: {
    Screen: ({ options }: { options?: { headerRight?: () => React.ReactNode } }) =>
      options?.headerRight?.() ?? null,
  },
  useLocalSearchParams: () => ({ accountId: '1' }),
}));
jest.mock('react-native-safe-area-context', () => ({
  useSafeAreaInsets: () => ({ bottom: 0 }),
}));
jest.mock('@/components/app-sheet', () => ({
  AppSheet: ({ children }: { children: React.ReactNode }) => children,
}));
jest.mock('@/lib/investments', () => ({
  ...jest.requireActual<typeof import('@/lib/investments')>('@/lib/investments'),
  investmentHistory: jest.fn(async () => []),
}));
jest.mock('@/lib/accounts', () => ({
  ...jest.requireActual<typeof import('@/lib/accounts')>('@/lib/accounts'),
  archiveAccount: jest.fn(),
  deleteAccount: jest.fn(),
  restoreAccount: jest.fn(),
}));
jest.mock('@/lib/reports', () => ({ accountBalances: jest.fn() }));

function cachedOverview(options?: {
  balanceMinor?: number;
  investedMinor?: number;
  growthMinor?: number;
  hasValuations?: boolean;
  dividends?: { currencyCode: string; amountMinor: number }[];
  withLiquid?: boolean;
  /** Archives the liquid Account that `withLiquid` adds. */
  liquidArchived?: boolean;
  isDeletable?: number;
}) {
  const today = epochDay(new Date());
  const client = createQueryClient();
  const balanceMinor = options?.balanceMinor ?? 10000;
  const investedMinor = options?.investedMinor ?? balanceMinor;
  const growthMinor = options?.growthMinor ?? 0;
  const hasValuations = options?.hasValuations ?? growthMinor !== 0;
  const accounts: AccountsOverview['accounts'] = [
    {
      id: 1,
      name: 'Fund',
      currencyCode: 'USD',
      openingBalanceMinor: investedMinor,
      isFavorite: 0,
      archived: false,
      isDeletable: options?.isDeletable ?? 0,
      kind: 'INVESTMENT',
    },
    ...(options?.withLiquid
      ? [
          {
            id: 2,
            name: 'Bank',
            currencyCode: 'USD',
            openingBalanceMinor: 50000,
            isFavorite: 1,
            archived: !!options?.liquidArchived,
            kind: 'LIQUID' as const,
          },
        ]
      : []),
  ];
  const balances = new Map<number, number>([
    [1, balanceMinor],
    ...(options?.withLiquid ? ([[2, 50000]] as [number, number][]) : []),
  ]);
  const overview = {
    accounts,
    balances,
    bills: [],
    investments: [
      {
        id: 1,
        currencyCode: 'USD',
        investedMinor,
        growthMinor,
        hasValuations,
        dividends: options?.dividends ?? [],
      },
    ],
    rate: null,
  } satisfies AccountsOverview;
  client.setQueryDefaults(['accounts', 'overview'], { staleTime: Infinity });
  client.setQueryData(accountsOverviewQuery(today).queryKey, overview);
  return { client, today };
}

beforeEach(() => {
  mockPush.mockReset();
});

const balance = { id: 1, name: 'Fund', currencyCode: 'USD', balanceMinor: 10000 };

test('Investment detail shows disabled actions until the reads finish', async () => {
  const { client } = cachedOverview();
  const history = Promise.withResolvers<Awaited<ReturnType<typeof investmentHistory>>>();
  jest.mocked(investmentHistory).mockReturnValueOnce(history.promise);
  await renderWithQueries(<InvestmentScreen />, client);

  try {
    expect(
      await screen.findByRole('progressbar', { name: 'Loading investment' }),
    ).toBeOnTheScreen();
    expect(screen.getByText('Current value')).toBeOnTheScreen();
    expect(screen.getByText('History')).toBeOnTheScreen();
    expect(screen.getByText('Add a liquid Account to receive dividends.')).toBeOnTheScreen();
    expect(screen.getByRole('button', { name: 'Update value' })).toBeDisabled();
    expect(screen.getByRole('button', { name: 'Invest more' })).toBeDisabled();
    expect(screen.getByRole('button', { name: 'Dividend' })).toBeDisabled();
    expect(screen.getByRole('button', { name: 'Withdraw' })).toBeDisabled();
    expect(screen.queryByText('Value growth')).toBeNull();
    expect(screen.queryByText('Total return')).toBeNull();
  } finally {
    await act(async () => history.resolve([]));
  }
  expect(await screen.findByRole('button', { name: 'Update value' })).toBeEnabled();
  expect(screen.getByRole('button', { name: 'Invest more' })).toBeEnabled();
  expect(screen.getByRole('button', { name: 'Dividend' })).toBeDisabled();
  expect(screen.getByRole('button', { name: 'Withdraw' })).toBeEnabled();
  expect(screen.queryByRole('progressbar', { name: 'Loading investment' })).toBeNull();
});

test('an archived liquid Account does not count while the Investment loads or after', async () => {
  const { client } = cachedOverview({ withLiquid: true, liquidArchived: true });
  const history = Promise.withResolvers<Awaited<ReturnType<typeof investmentHistory>>>();
  jest.mocked(investmentHistory).mockReturnValueOnce(history.promise);
  await renderWithQueries(<InvestmentScreen />, client);

  try {
    expect(
      await screen.findByRole('progressbar', { name: 'Loading investment' }),
    ).toBeOnTheScreen();
    expect(screen.getByText('Add a liquid Account to receive dividends.')).toBeOnTheScreen();
  } finally {
    await act(async () => history.resolve([]));
  }
  expect(await screen.findByRole('button', { name: 'Update value' })).toBeEnabled();
  expect(screen.getByText('Add a liquid Account to receive dividends.')).toBeOnTheScreen();
});

test('unvalued bucket hides Total return and Value growth', async () => {
  const { client } = cachedOverview({
    balanceMinor: 150000,
    investedMinor: 150000,
    dividends: [{ currencyCode: 'USD', amountMinor: 12000 }],
  });
  await renderWithQueries(<InvestmentScreen />, client);
  expect(await screen.findByText('Invested')).toBeOnTheScreen();
  expect(screen.getByText('Dividends paid')).toBeOnTheScreen();
  expect(screen.queryByText('Total return')).toBeNull();
  expect(screen.queryByText('Value growth')).toBeNull();
});

test('valued bucket shows Invested, Total return, Value growth, and Dividends paid', async () => {
  const { client } = cachedOverview({
    balanceMinor: 170000,
    investedMinor: 150000,
    growthMinor: 20000,
    hasValuations: true,
    dividends: [{ currencyCode: 'USD', amountMinor: 12000 }],
  });
  await renderWithQueries(<InvestmentScreen />, client);
  expect(await screen.findByText('Total return')).toBeOnTheScreen();
  expect(screen.getByText('Value growth')).toBeOnTheScreen();
  expect(screen.getByText('Invested')).toBeOnTheScreen();
  expect(screen.getByText('Dividends paid')).toBeOnTheScreen();
});

test('empty bucket labels primary action Invest and disables Withdraw', async () => {
  const { client } = cachedOverview({ balanceMinor: 0, investedMinor: 0, withLiquid: true });
  await renderWithQueries(<InvestmentScreen />, client);
  expect(await screen.findByRole('button', { name: 'Invest' })).toBeEnabled();
  expect(screen.getByRole('button', { name: 'Withdraw' })).toBeDisabled();
});

test('actions prefill Quick Add for Invest more, Dividend, and Withdraw', async () => {
  const user = userEvent.setup();
  const { client } = cachedOverview({ balanceMinor: 10000, withLiquid: true });
  await renderWithQueries(<InvestmentScreen />, client);
  await user.press(await screen.findByRole('button', { name: 'Invest more' }));
  expect(mockPush).toHaveBeenLastCalledWith({
    pathname: '/quick-add',
    params: { mode: 'TRANSFER', toId: '1', accountId: '2' },
  });
  await user.press(screen.getByRole('button', { name: 'Dividend' }));
  expect(mockPush).toHaveBeenLastCalledWith({
    pathname: '/quick-add',
    params: { mode: 'TRANSFER', accountId: '1', dividend: '1', toId: '2' },
  });
  await user.press(screen.getByRole('button', { name: 'Withdraw' }));
  expect(mockPush).toHaveBeenLastCalledWith({
    pathname: '/quick-add',
    params: { mode: 'TRANSFER', accountId: '1', toId: '2' },
  });
});

test('history labels transfers by direction and renders transaction notes inline', async () => {
  const { client } = cachedOverview({ withLiquid: true });
  jest.mocked(investmentHistory).mockResolvedValueOnce([
    {
      id: 10,
      kind: 'TRANSFER',
      date: 20400,
      amountMinor: 50000,
      currencyCode: 'USD',
      otherAccount: 'Bank',
      note: '2026 5-yr cert',
    },
    {
      id: 11,
      kind: 'TRANSFER',
      date: 20390,
      amountMinor: -30000,
      currencyCode: 'USD',
      otherAccount: 'Bank',
      note: '2021 cert matured',
    },
    {
      id: 12,
      kind: 'INCOME',
      date: 20395,
      amountMinor: 1500,
      currencyCode: 'USD',
      otherAccount: 'Bank',
      note: null,
    },
  ]);
  await renderWithQueries(<InvestmentScreen />, client);
  expect(await screen.findByText('2026 5-yr cert')).toBeOnTheScreen();
  expect(screen.getByText('2021 cert matured')).toBeOnTheScreen();
  expect(screen.getByText('Withdrew')).toBeOnTheScreen();
  expect(screen.getAllByText('Invested').length).toBeGreaterThanOrEqual(2);
});

test('Save value stays disabled while the balance loads and the draft stays editable', async () => {
  const { client } = cachedOverview();
  const pending = Promise.withResolvers<Awaited<ReturnType<typeof accountBalances>>>();
  jest.mocked(accountBalances).mockReturnValueOnce(pending.promise);
  const user = userEvent.setup();
  await renderWithQueries(<InvestmentScreen />, client);
  await user.press(await screen.findByRole('button', { name: 'Update value' }));

  try {
    expect(await screen.findByRole('progressbar', { name: 'Loading balance' })).toBeOnTheScreen();
    expect(screen.getByRole('button', { name: 'Save value' })).toBeDisabled();
    expect(screen.getByRole('button', { name: 'Yesterday' })).toBeEnabled();
    expect(screen.getByRole('button', { name: 'Cancel' })).toBeEnabled();
    const input = screen.getByLabelText('New total');
    await user.clear(input);
    await user.type(input, '120');
  } finally {
    await act(async () => pending.resolve([balance]));
  }
  expect(await screen.findByText('+$20.00')).toBeOnTheScreen();
  expect(screen.getByRole('button', { name: 'Save value' })).toBeEnabled();
  expect(screen.getByLabelText('New total')).toHaveDisplayValue('120');
});

test('a failed balance refresh uses the sheet fallback and retry keeps the draft', async () => {
  const { client, today } = cachedOverview();
  const read = jest.mocked(accountBalances);
  read.mockResolvedValueOnce([balance]);
  const user = userEvent.setup();
  await renderWithQueries(<InvestmentScreen />, client);
  await user.press(await screen.findByRole('button', { name: 'Update value' }));
  const input = screen.getByLabelText('New total');
  await user.clear(input);
  await user.type(input, '120');
  expect(await screen.findByRole('button', { name: 'Save value' })).toBeEnabled();

  read.mockRejectedValueOnce(new Error('Balance unavailable'));
  await act(() => client.refetchQueries({ queryKey: ['accounts', 'balances', today] }));
  expect(await screen.findByText('Could not load the balance.')).toBeOnTheScreen();
  expect(screen.queryByRole('button', { name: 'Save value' })).toBeNull();
  expect(screen.getByLabelText('New total')).toHaveDisplayValue('120');
  expect(screen.getByRole('button', { name: 'Yesterday' })).toBeEnabled();

  read.mockResolvedValueOnce([{ ...balance, balanceMinor: 11000 }]);
  await user.press(screen.getByRole('button', { name: 'Retry balance' }));
  expect(await screen.findByText('+$10.00')).toBeOnTheScreen();
  expect(screen.getByRole('button', { name: 'Save value' })).toBeEnabled();
});

test('an Investment can be archived from its Edit sheet with non-zero warning', async () => {
  mockBack.mockReset();
  jest.mocked(archiveAccount).mockReset().mockResolvedValue();
  const { client } = cachedOverview({ balanceMinor: 10000 });
  const user = userEvent.setup();
  await renderWithQueries(<InvestmentScreen />, client);

  await user.press(await screen.findByRole('button', { name: 'Edit' }));
  await user.press(screen.getByRole('button', { name: 'Archive investment' }));
  expect(screen.getByText('Archive Fund?')).toBeOnTheScreen();
  expect(screen.getByText(/Non-zero balance \(\$100\.00\)/)).toBeOnTheScreen();
  await user.press(screen.getByRole('button', { name: 'Archive' }));
  expect(archiveAccount).toHaveBeenCalledWith(1);
  expect(mockBack).toHaveBeenCalled();
});

test('an archived Investment shows Restore instead of active transfer actions', async () => {
  jest.mocked(restoreAccount).mockReset().mockResolvedValue();
  const { client, today } = cachedOverview({ balanceMinor: 0 });
  client.setQueryData(accountsOverviewQuery(today).queryKey, (prev) =>
    prev
      ? {
          ...prev,
          accounts: prev.accounts.map((a) => (a.id === 1 ? { ...a, archived: true } : a)),
        }
      : prev,
  );
  const user = userEvent.setup();
  await renderWithQueries(<InvestmentScreen />, client);

  expect(await screen.findByText('Archived')).toBeOnTheScreen();
  expect(screen.queryByRole('button', { name: 'Update value' })).toBeNull();
  await user.press(screen.getByRole('button', { name: 'Restore investment' }));
  expect(restoreAccount).toHaveBeenCalledWith(1);
});

test('an empty Investment can be deleted from its Edit sheet and returns to Accounts', async () => {
  mockBack.mockReset();
  jest.mocked(deleteAccount).mockReset().mockResolvedValue();
  const { client } = cachedOverview({ balanceMinor: 0, investedMinor: 0, isDeletable: 1 });
  const user = userEvent.setup();
  await renderWithQueries(<InvestmentScreen />, client);

  await user.press(await screen.findByRole('button', { name: 'Edit' }));
  await user.press(screen.getByRole('button', { name: 'Delete investment' }));
  expect(screen.getByText('Delete Fund?')).toBeOnTheScreen();
  expect(screen.getByText(/No Transactions use this Investment\./)).toBeOnTheScreen();
  await user.press(screen.getByRole('button', { name: 'Delete' }));
  expect(deleteAccount).toHaveBeenCalledWith(1);
  expect(mockBack).toHaveBeenCalled();
});

test('a used Investment hides Delete investment in its Edit sheet', async () => {
  const { client } = cachedOverview({ balanceMinor: 10000, isDeletable: 0 });
  const user = userEvent.setup();
  await renderWithQueries(<InvestmentScreen />, client);

  await user.press(await screen.findByRole('button', { name: 'Edit' }));
  expect(screen.getByRole('button', { name: 'Archive investment' })).toBeOnTheScreen();
  expect(screen.queryByRole('button', { name: 'Delete investment' })).not.toBeOnTheScreen();
});

test('a failed Investment delete keeps the confirmation sheet open with Close and does not go back', async () => {
  mockBack.mockReset();
  jest
    .mocked(deleteAccount)
    .mockReset()
    .mockRejectedValueOnce(
      new Error(
        'A Transaction now uses this Investment, so it cannot be deleted. Archive it instead.',
      ),
    );
  const { client } = cachedOverview({ balanceMinor: 0, investedMinor: 0, isDeletable: 1 });
  const user = userEvent.setup();
  await renderWithQueries(<InvestmentScreen />, client);

  await user.press(await screen.findByRole('button', { name: 'Edit' }));
  await user.press(screen.getByRole('button', { name: 'Delete investment' }));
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
