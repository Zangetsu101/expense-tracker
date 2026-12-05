import { screen, userEvent, waitFor } from '@testing-library/react-native';
import { router } from 'expo-router';
import { listManagedAccounts, type ManagedAccount } from '@/lib/accounts';
import { emptyCardSettings, type AccountKind } from '@/lib/account-kind';
import { spendDays } from '@/lib/reports';
import { notifyDataChanged } from '@/lib/data-changes';
import type { DisplayRate } from '@/lib/display-rate';
import { saveDisplayRate } from '@/lib/display-rate-store';
import { renderWithQueries } from '@/test/render-with-queries';
import { MoversScreen, NetWorthScreen, PaceScreen } from './index';
import type { LendingMove, NetWorthAccount } from './net-worth.ts';
import { netWorthData, reportSettings } from './read-reports.ts';

const mockParams: Record<string, string | undefined> = {};
jest.mock('expo-router', () => ({
  Stack: { Screen: () => null },
  router: { push: jest.fn() },
  useLocalSearchParams: () => mockParams,
}));
jest.mock('react-native-safe-area-context', () => ({
  useSafeAreaInsets: () => ({ top: 0, right: 0, bottom: 0, left: 0 }),
}));
jest.mock('@/lib/accounts', () => ({ listManagedAccounts: jest.fn() }));
jest.mock('@/components/app-sheet', () => jest.requireActual('@/components/app-sheet.tsx'));
jest.mock('@/lib/display-rate-store', () => ({ saveDisplayRate: jest.fn() }));
jest.mock('@/lib/transfer-rate-store', () => ({ loadLastTransferRate: async () => null }));
jest.mock('@/lib/reports', () => {
  // spendHistory uses the real periods and reads its rows through the spendDays mock.
  const { periodsBack } =
    jest.requireActual<typeof import('@/lib/usual-spending')>('@/lib/usual-spending');
  const spendDays = jest.fn();
  return {
    rangeReport: jest.fn(),
    spendDays,
    spendHistory: async (
      accountId: number | null,
      kind: 'week' | 'month',
      monthStart: number,
      today: number,
      back: number,
    ) => {
      const periods = periodsBack(kind, today, monthStart, back);
      return { periods, rows: await spendDays(accountId, periods.at(-1)!.start, periods[0].end) };
    },
  };
});
jest.mock('./read-reports.ts', () => ({
  reportSettings: jest.fn(),
  saveFiscalStart: jest.fn(),
  netWorthData: jest.fn(),
}));

type Spend = Awaited<ReturnType<typeof spendDays>>[number];
const cash: ManagedAccount = {
  id: 7,
  name: 'Cash',
  currencyCode: 'USD',
  openingBalanceMinor: 1000,
  isFavorite: 1,
  archived: false,
  kind: 'LIQUID',
};
const card: ManagedAccount = {
  id: 9,
  name: 'Card',
  currencyCode: 'USD',
  openingBalanceMinor: 0,
  isFavorite: 0,
  archived: false,
  kind: 'CREDIT_CARD',
  card: { parentAccountId: 7, statementDay: null, dueDay: null },
};
const day = (y: number, m: number, d: number) => Math.floor(Date.UTC(y, m - 1, d) / 86400000);
const spend = (date: number, amountMinor: number, category: Partial<Spend> = {}): Spend => ({
  currencyCode: 'USD',
  categoryId: 11,
  categoryName: 'Groceries',
  topId: 1,
  topName: 'Food',
  date,
  amountMinor,
  ...category,
});
const coffee = { categoryId: 12, categoryName: 'Coffee' };
/** 10.00 of Groceries and 2.00 of Coffee on the 2nd of each month. */
const usualMonths = (months: [number, number][]) =>
  months.flatMap(([y, m]) => [spend(day(y, m, 2), 1000), spend(day(y, m, 2), 200, coffee)]);
/** Usual spending in 3 months, then more this month. */
const history = [
  ...usualMonths([
    [2025, 12],
    [2026, 1],
    [2026, 2],
  ]),
  spend(day(2026, 3, 2), 2500),
  spend(day(2026, 3, 3), 100, coffee),
];

beforeAll(() => jest.useFakeTimers({ now: new Date(2026, 2, 15) }));
afterAll(() => jest.useRealTimers());

beforeEach(() => {
  for (const key of Object.keys(mockParams)) delete mockParams[key];
  mockParams.currency = 'USD';
  jest.mocked(listManagedAccounts).mockReset().mockResolvedValue([cash, card]);
  jest.mocked(reportSettings).mockReset().mockResolvedValue({ monthStart: 1, fiscalStart: 6 });
  jest.mocked(spendDays).mockReset().mockResolvedValue(history);
  jest
    .mocked(netWorthData)
    .mockReset()
    .mockImplementation(async (accountId, today) => ({
      accounts: [cash, card].filter((a) => accountId === null || a.id === accountId),
      changes: [
        { accountId: 7, month: 2026 * 12 + 1, changeMinor: 500 },
        { accountId: 9, month: 2026 * 12 + 2, changeMinor: -300 },
      ],
      lending: [
        { personId: 1, kind: 'LEND', currencyCode: 'USD', amountMinor: 400, date: day(2026, 3, 1) },
      ],
      rate: null,
      mainCurrency: 'USD',
      today,
    }));
  jest.mocked(router.push).mockReset();
});

test('Pace shows the comparison and the projection, and says when the usual month is passed', async () => {
  await renderWithQueries(<PaceScreen />);

  expect(await screen.findByText('$14.00 above usual')).toBeOnTheScreen();
  expect(screen.getByText('$26.00 by day 15 · usually $12.00')).toBeOnTheScreen();
  expect(screen.getByText(`about ${'$53.73'}`)).toBeOnTheScreen();
  expect(screen.getByText('You already spent more than the usual month.')).toBeOnTheScreen();
  expect(
    screen.getByText(
      'Usual is the median of the last 6 months at the same day. It uses 3 months now.',
    ),
  ).toBeOnTheScreen();
  expect(spendDays).toHaveBeenCalledWith(null, day(2025, 8, 1), day(2026, 4, 1));
});

test('Pace shows the amount left for each day while spending is below the usual month', async () => {
  jest
    .mocked(spendDays)
    .mockResolvedValue([
      ...history.filter((row) => row.date < day(2026, 3, 1)),
      ...[12, 1, 2].map((m) => spend(day(m === 12 ? 2025 : 2026, m, 20), 3000)),
      spend(day(2026, 3, 2), 1000),
    ]);
  await renderWithQueries(<PaceScreen />);

  expect(await screen.findByText('$2.00 below usual')).toBeOnTheScreen();
  expect(screen.getByText('Left per day to end at usual')).toBeOnTheScreen();
  // Usual for a month is $42.00. $10.00 is spent, and 16 days are left.
  expect(screen.getByText('$2.00')).toBeOnTheScreen();
});

test('Pace for one Account reads that Account, and a short history says what is missing', async () => {
  mockParams.accountId = '7';
  jest.mocked(spendDays).mockResolvedValue([spend(day(2026, 3, 2), 700)]);
  await renderWithQueries(<PaceScreen />);

  expect(await screen.findByText('Not enough history')).toBeOnTheScreen();
  expect(screen.getByText('$7.00 so far')).toBeOnTheScreen();
  expect(screen.getByText(/Needs 3 full months · 3 more\./)).toBeOnTheScreen();
  expect(spendDays).toHaveBeenCalledWith(7, expect.any(Number), expect.any(Number));
});

test('Pace for a week compares the weeks that start on Saturday', async () => {
  mockParams.kind = 'week';
  jest.mocked(spendDays).mockResolvedValue([]);
  await renderWithQueries(<PaceScreen />);
  await screen.findByText('Not enough history');
  // Sunday 15 March 2026. Its week started on Saturday 14 March.
  expect(spendDays).toHaveBeenCalledWith(null, day(2026, 1, 24), day(2026, 3, 21));
});

/** Usual spending from October to January, more in February, and a large Expense this month. */
const moverHistory = [
  ...usualMonths([
    [2025, 10],
    [2025, 11],
    [2025, 12],
    [2026, 1],
  ]),
  spend(day(2026, 2, 2), 2500),
  spend(day(2026, 2, 3), 100, coffee),
  spend(day(2026, 3, 2), 9000),
];

const gifts = { categoryId: 30, categoryName: 'Gifts', topId: 30, topName: 'Gifts' };

test('Movers opens on the month so far, with a meter for each Category against its usual full month', async () => {
  const user = userEvent.setup();
  jest.mocked(spendDays).mockResolvedValue([...moverHistory, spend(day(2026, 3, 3), 500, gifts)]);
  await renderWithQueries(<MoversScreen />);

  expect(await screen.findByRole('radio', { name: 'March so far' })).toBeChecked();
  expect(screen.getByRole('radio', { name: 'February' })).not.toBeChecked();
  expect(screen.getByText('Spent so far, against your usual full month')).toBeOnTheScreen();
  expect(screen.getByText('$95.00 of $12.00')).toBeOnTheScreen();
  expect(screen.getByText('Day 15 of 31 · $83.00 above your usual month')).toBeOnTheScreen();
  // Food is above usual by more, so it comes before Gifts.
  const rows = screen.getAllByRole(/^(button|link)$/, { name: /^(Food|Gifts), / });
  expect(rows).toHaveLength(2);
  expect(rows[0]).toHaveAccessibleName('Food, $90.00');
  expect(rows[1]).toHaveAccessibleName('Gifts, $5.00');
  expect(screen.getAllByLabelText('above usual month')).toHaveLength(2);
  expect(screen.getByText('750% of usual month $12.00 · $78.00 above')).toBeOnTheScreen();
  expect(screen.getByText('Usually nothing in a month')).toBeOnTheScreen();

  await user.press(screen.getByRole('button', { name: 'Food, $90.00' }));
  expect(screen.getByText('0% of usual month $2.00 · $2.00 left')).toBeOnTheScreen();
  await user.press(screen.getByRole('link', { name: 'Groceries, $90.00' }));
  expect(router.push).toHaveBeenLastCalledWith({
    pathname: '/transactions',
    params: {
      categoryId: '11',
      startDate: '2026-03-01',
      endDate: '2026-03-31',
      type: 'EXPENSE',
      reportSpending: '1',
    },
  });
});

test('Movers so far puts the rows above usual first, then the others by the amount spent', async () => {
  const user = userEvent.setup();
  const snacks = { categoryId: 13, categoryName: 'Snacks' };
  const transport = { categoryId: 40, categoryName: 'Transport', topId: 40, topName: 'Transport' };
  const usual: [number, number][] = [
    [2025, 10],
    [2025, 11],
    [2025, 12],
    [2026, 1],
    [2026, 2],
  ];
  jest
    .mocked(spendDays)
    .mockResolvedValue([
      ...usualMonths(usual),
      ...usual.flatMap(([y, m]) => [
        spend(day(y, m, 2), 1000, snacks),
        spend(day(y, m, 2), 5000, transport),
      ]),
      spend(day(2026, 3, 2), 3000),
      spend(day(2026, 3, 2), 600, snacks),
      spend(day(2026, 3, 2), 5800, transport),
      spend(day(2026, 3, 3), 500, gifts),
    ]);
  await renderWithQueries(<MoversScreen />);

  // Transport is $8.00 above usual, but less than a fifth. It comes after Gifts.
  await screen.findByText('Spent so far, against your usual full month');
  const parents = screen.getAllByRole(/^(button|link)$/, { name: /^(Food|Gifts|Transport), / });
  ['Food, $36.00', 'Gifts, $5.00', 'Transport, $58.00'].forEach((name, index) =>
    expect(parents[index]).toHaveAccessibleName(name),
  );
  // Above usual, but by less than a fifth: no amount above and no marker.
  expect(screen.getByText('116% of usual month $50.00')).toBeOnTheScreen();
  expect(screen.getAllByLabelText('above usual month')).toHaveLength(2);
  await user.press(screen.getByRole('button', { name: 'Food, $36.00' }));
  const children = screen.getAllByRole('link', { name: /^(Groceries|Snacks|Coffee), / });
  ['Groceries, $30.00', 'Snacks, $6.00', 'Coffee, $0.00'].forEach((name, index) =>
    expect(children[index]).toHaveAccessibleName(name),
  );
});

test('Movers so far says when spending is still below the usual month', async () => {
  jest
    .mocked(spendDays)
    .mockResolvedValue([
      ...moverHistory.filter((row) => row.date < day(2026, 3, 1)),
      spend(day(2026, 3, 2), 500),
    ]);
  await renderWithQueries(<MoversScreen />);

  expect(
    await screen.findByText('Day 15 of 31 · $7.00 left before your usual month'),
  ).toBeOnTheScreen();
  expect(screen.queryByLabelText('above usual month')).not.toBeOnTheScreen();
  expect(screen.getByText('42% of usual month $12.00 · $7.00 left')).toBeOnTheScreen();
});

test('Movers compares last month in full, opens a parent, and links a child to its Transactions', async () => {
  const user = userEvent.setup();
  jest.mocked(spendDays).mockResolvedValue(moverHistory);
  await renderWithQueries(<MoversScreen />);
  await user.press(await screen.findByRole('radio', { name: 'February' }));

  expect(await screen.findByText('$14.00 above usual')).toBeOnTheScreen();
  expect(screen.getByText('Against your usual for a full month')).toBeOnTheScreen();
  expect(screen.getByRole('radio', { name: 'February' })).toBeChecked();
  const food = screen.getByRole('button', { name: 'Food, $26.00' });
  expect(screen.getByText('$26.00 spent · usually $12.00')).toBeOnTheScreen();
  await user.press(food);
  expect(food).toBeExpanded();
  await user.press(screen.getByRole('link', { name: 'Coffee, $1.00' }));
  expect(router.push).toHaveBeenLastCalledWith({
    pathname: '/transactions',
    params: {
      categoryId: '12',
      startDate: '2026-02-01',
      endDate: '2026-02-28',
      type: 'EXPENSE',
      reportSpending: '1',
    },
  });
});

test('Movers names a month that starts on another day by its dates, without the year', async () => {
  jest.mocked(reportSettings).mockResolvedValue({ monthStart: 25, fiscalStart: 6 });
  jest.mocked(spendDays).mockResolvedValue([]);
  await renderWithQueries(<MoversScreen />);

  expect(await screen.findByRole('radio', { name: '25 Feb – 24 Mar so far' })).toBeChecked();
  expect(screen.getByRole('radio', { name: '25 Jan – 24 Feb' })).toBeOnTheScreen();
});

test('Movers for a week compares this week so far and last week', async () => {
  mockParams.kind = 'week';
  jest.mocked(spendDays).mockResolvedValue([]);
  await renderWithQueries(<MoversScreen />);

  expect(await screen.findByRole('radio', { name: 'This week so far' })).toBeChecked();
  expect(screen.getByRole('radio', { name: 'Last week' })).toBeOnTheScreen();
});

test('Net worth shows the Accounts, the lending block and the history span', async () => {
  const user = userEvent.setup();
  await renderWithQueries(<NetWorthScreen />);

  expect(
    await screen.findByRole('button', { name: 'Liquid, $15.00, 1 Account, 125% of net worth' }),
  ).toBeOnTheScreen();
  expect(screen.getByText('People owe you')).toBeOnTheScreen();
  expect(screen.getByText('+$4.00')).toBeOnTheScreen();
  expect(screen.getByText('$16.00')).toBeOnTheScreen();
  expect(screen.getByText('+$2.00 since Mar 2025')).toBeOnTheScreen();

  await user.press(screen.getByRole('button', { name: '6M' }));
  expect(screen.getByRole('button', { name: '6M' })).toBeSelected();
  expect(screen.getByText('+$2.00 since Sep 2025')).toBeOnTheScreen();
});

test('the balance of one Account has no lending block', async () => {
  mockParams.accountId = '9';
  await renderWithQueries(<NetWorthScreen />);

  expect(await screen.findByText('Card · USD')).toBeOnTheScreen();
  expect(screen.queryByText('People owe you')).not.toBeOnTheScreen();
  expect(
    screen.getByText(
      'Lending does not show for one Account. A lending entry has no link to an Account.',
    ),
  ).toBeOnTheScreen();
  await waitFor(() => expect(netWorthData).toHaveBeenLastCalledWith(9, day(2026, 3, 15)));
});

/** Net worth data with Accounts of each kind, a Currency that the Display Rate converts, and archived Accounts. */
function mockBreakdown({ cardMinor = -300, growthMinor = 1000 } = {}) {
  const account = (
    id: number,
    name: string,
    currencyCode: string,
    openingBalanceMinor: number,
    extra: Partial<Pick<NetWorthAccount, 'investment' | 'archived'>> & AccountKind = {
      kind: 'LIQUID',
    },
  ): NetWorthAccount => ({
    id,
    name,
    currencyCode,
    openingBalanceMinor,
    archived: false,
    ...extra,
  });
  jest.mocked(netWorthData).mockImplementation(async (accountId, today) => ({
    accounts: [
      account(7, 'Cash', 'USD', 1500),
      account(8, 'Wise', 'BDT', 12000),
      account(9, 'Visa', 'USD', cardMinor, { kind: 'CREDIT_CARD', card: emptyCardSettings }),
      account(10, 'Fund', 'USD', 5000, {
        kind: 'INVESTMENT',
        investment: {
          id: 10,
          currencyCode: 'USD',
          investedMinor: 4000,
          growthMinor,
          hasValuations: true,
          dividends: [],
        },
      }),
      account(11, 'Old empty', 'USD', 0, { kind: 'LIQUID', archived: true }),
      account(12, 'Old savings', 'USD', 200, { kind: 'LIQUID', archived: true }),
    ].filter((a) => accountId === null || a.id === accountId),
    changes: [],
    lending: [],
    rate: { base: 'USD', quote: 'BDT', rate: 100 },
    mainCurrency: 'USD',
    today,
  }));
}

test('Net worth shows closed groups under one bar, and an open group lists its Accounts with the largest first and an archived Account last', async () => {
  const user = userEvent.setup();
  mockBreakdown();
  await renderWithQueries(<NetWorthScreen />);

  const liquid = await screen.findByRole('button', {
    name: 'Liquid, $18.20, 3 Accounts, 28% of net worth',
  });
  expect(screen.getByText('Composition')).toBeOnTheScreen();
  expect(liquid).not.toBeExpanded();
  expect(
    screen.getByRole('button', { name: 'Credit cards, −$3.00, 1 Account, −5% of net worth' }),
  ).not.toBeExpanded();
  expect(
    screen.getByRole('button', { name: 'Investments, $50.00, 1 Account, 77% of net worth' }),
  ).toBeOnTheScreen();
  expect(screen.queryByText('Cash')).not.toBeOnTheScreen();

  await user.press(liquid);
  expect(liquid).toBeExpanded();
  const rows = screen.getAllByRole('link');
  expect(rows).toHaveLength(3);
  expect(rows[0]).toHaveAccessibleName('Cash, $15.00');
  expect(rows[1]).toHaveAccessibleName('Wise, $1.20, ৳120.00');
  expect(rows[2]).toHaveAccessibleName('Old savings, $2.00, archived');
  expect(screen.getByText('৳120.00')).toBeOnTheScreen();
  expect(screen.getByText('Archived')).toBeOnTheScreen();
  expect(screen.queryByText('Old empty')).not.toBeOnTheScreen();

  await user.press(screen.getByRole('link', { name: 'Wise, $1.20, ৳120.00' }));
  expect(router.push).toHaveBeenLastCalledWith({
    pathname: '/reports/net-worth',
    params: { currency: 'BDT', accountId: '8' },
  });

  await user.press(liquid);
  expect(liquid).not.toBeExpanded();
  expect(screen.queryByText('Cash')).not.toBeOnTheScreen();
});

test('an open Investments group shows the invested amount and the return', async () => {
  const user = userEvent.setup();
  mockBreakdown();
  await renderWithQueries(<NetWorthScreen />);

  await user.press(await screen.findByRole('button', { name: /^Investments/ }));
  expect(
    screen.getByRole('link', { name: 'Fund, $50.00, invested $40.00, +$10.00 return' }),
  ).toBeOnTheScreen();
  expect(screen.getByText('Invested $40.00')).toBeOnTheScreen();
  expect(screen.getByText('+$10.00 return')).toBeOnTheScreen();
});

test('a small part of net worth has one decimal place, and an Investment can have no return', async () => {
  const user = userEvent.setup();
  mockBreakdown({ cardMinor: -20, growthMinor: 0 });
  await renderWithQueries(<NetWorthScreen />);

  expect(
    await screen.findByRole('button', {
      name: 'Credit cards, −$0.20, 1 Account, −0.3% of net worth',
    }),
  ).toBeOnTheScreen();
  await user.press(screen.getByRole('button', { name: /^Investments/ }));
  expect(screen.getByText('No return yet')).toBeOnTheScreen();
});

test('the balance of one Account shows its row without groups', async () => {
  mockBreakdown();
  jest
    .mocked(listManagedAccounts)
    .mockResolvedValue([cash, { ...cash, id: 10, name: 'Fund', isFavorite: 0 }]);
  mockParams.accountId = '10';
  await renderWithQueries(<NetWorthScreen />);

  expect(await screen.findByText('Invested $40.00')).toBeOnTheScreen();
  expect(screen.getByText('+$10.00 return')).toBeOnTheScreen();
  expect(screen.queryByRole('button', { name: /^Investments/ })).not.toBeOnTheScreen();
  expect(screen.queryByRole('link', { name: /^Fund/ })).not.toBeOnTheScreen();
});

/** Net worth data with one more Account in each of the given Currencies. */
function mockNetWorthWith(
  codes: string[],
  rate: DisplayRate | null = null,
  lending: LendingMove[] = [],
) {
  const others = codes.map((currencyCode, k) => ({
    ...cash,
    id: 20 + k,
    name: currencyCode,
    currencyCode,
  }));
  jest.mocked(netWorthData).mockImplementation(async (_, today) => ({
    accounts: [cash, card, ...others],
    changes: [],
    lending,
    rate,
    mainCurrency: 'USD',
    today,
  }));
}

test('Net worth with two Currencies gives each group a total for each Currency, links to the Display Rate sheet, and a saved rate gives one total', async () => {
  const user = userEvent.setup({ advanceTimers: jest.advanceTimersByTime });
  mockNetWorthWith(['BDT']);
  jest.mocked(saveDisplayRate).mockImplementation(async (rate) => {
    mockNetWorthWith(['BDT'], rate);
    notifyDataChanged();
  });
  await renderWithQueries(<NetWorthScreen />);
  expect(
    await screen.findByRole('button', { name: 'Liquid, $10.00, ৳10.00, 2 Accounts' }),
  ).toBeOnTheScreen();
  expect(screen.queryByText('Composition')).not.toBeOnTheScreen();
  expect(screen.getByText('$10.00 · ৳10.00')).toBeOnTheScreen();
  await user.press(
    await screen.findByRole('button', { name: 'Set a Display Rate to combine BDT ›' }),
  );
  await user.type(screen.getByLabelText('Rate, USD for one BDT'), '0.0082');
  await user.press(screen.getByRole('button', { name: 'Save' }));

  expect(saveDisplayRate).toHaveBeenCalledWith({ base: 'BDT', quote: 'USD', rate: 0.0082 });
  expect(await screen.findByText('All Accounts, in USD at your Display Rate')).toBeOnTheScreen();
  expect(screen.queryByRole('button', { name: /Set a Display Rate/ })).toBeNull();
});

test('Net worth with three Currencies says that it combines two only', async () => {
  mockNetWorthWith(['BDT', 'EUR']);
  await renderWithQueries(<NetWorthScreen />);
  expect(await screen.findByText('Net worth combines two Currencies only.')).toBeOnTheScreen();
  expect(screen.queryByRole('button', { name: /Set a Display Rate/ })).toBeNull();
});

test('a lending entry in a third Currency also counts', async () => {
  const lent: LendingMove = {
    personId: 1,
    kind: 'LEND',
    currencyCode: 'EUR',
    amountMinor: 5000,
    date: day(2026, 1, 10),
  };
  mockNetWorthWith(['BDT'], { base: 'USD', quote: 'BDT', rate: 120 }, [lent]);
  await renderWithQueries(<NetWorthScreen />);
  expect(await screen.findByText('Net worth combines two Currencies only.')).toBeOnTheScreen();
  expect(screen.queryByRole('button', { name: /Set a Display Rate/ })).toBeNull();
});
