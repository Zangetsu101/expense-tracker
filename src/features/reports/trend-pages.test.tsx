import { screen, userEvent } from '@testing-library/react-native';
import { router } from 'expo-router';
import { archiveAccount, setFavoriteAccount } from '@/lib/accounts';
import { epochDay } from '@/lib/database';
import { getDisplayRate, saveDisplayRate } from '@/lib/display-rate-store';
import { recordValuation } from '@/lib/investments';
import { createPerson } from '@/lib/lending';
import { addTransfer } from '@/lib/transfers';
import {
  addAccounts,
  addCategory,
  addExpense,
  addExpenses,
  addIncome,
  addLending,
  creditCard,
  investment,
  liquid,
  replaceAccounts,
} from '@/test/app-data';
import { localNoon } from '@/test/days';
import { renderWithQueries } from '@/test/render-with-queries';
import { freshDatabase } from '@/test/fresh-database';
import { savePeriodSetting } from '../home/read-home.ts';
import { MoversScreen, NetWorthScreen, PaceScreen } from './index';

jest.mock('expo-sqlite', () => jest.requireActual('@/test/expo-sqlite-stand-in'));
const mockParams: Record<string, string | undefined> = {};
jest.mock('expo-router', () => ({
  Stack: { Screen: () => null },
  router: { push: jest.fn() },
  useLocalSearchParams: () => mockParams,
}));

/** Sunday 15 March 2026. */
const now = localNoon(2026, 3, 15);

let cash: number;
let card: number;
let food: number;
let groceries: number;
let coffee: number;

/**
 * Cash in USD (the favorite) opens with $10.00. Card is a Credit Card that Cash pays. Food has
 * the children Groceries and Coffee.
 */
beforeEach(async () => {
  jest.useFakeTimers({ now });
  await freshDatabase();
  [cash] = await replaceAccounts(liquid('Cash', '10'));
  [card] = await addAccounts(creditCard('Card', cash));
  await setFavoriteAccount(cash);
  food = await addCategory('Food', 'EXPENSE');
  groceries = await addCategory('Groceries', 'EXPENSE', { parentId: food });
  coffee = await addCategory('Coffee', 'EXPENSE', { parentId: food });
  for (const key of Object.keys(mockParams)) delete mockParams[key];
  mockParams.currency = 'USD';
  jest.mocked(router.push).mockReset();
});
afterEach(() => jest.useRealTimers());

/** $10.00 of Groceries and $2.00 of Coffee on the 2nd of each month. */
async function spendUsual(months: [number, number][]) {
  const days = months.map(([year, month]) => localNoon(year, month, 2));
  await addExpenses(cash, 1000, { categoryId: groceries }, ...days);
  await addExpenses(cash, 200, { categoryId: coffee }, ...days);
}

/** Usual spending in 3 months, then more this month. */
async function addHistory() {
  await spendUsual([
    [2025, 12],
    [2026, 1],
    [2026, 2],
  ]);
  await addExpenses(cash, 2500, { categoryId: groceries }, localNoon(2026, 3, 2));
  await addExpenses(cash, 100, { categoryId: coffee }, localNoon(2026, 3, 3));
}

test('Pace shows the comparison and the projection, and says when the usual month is passed', async () => {
  await addHistory();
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
});

test('Pace shows the amount left for each day while spending is below the usual month', async () => {
  const months: [number, number][] = [
    [2025, 12],
    [2026, 1],
    [2026, 2],
  ];
  await spendUsual(months);
  await addExpenses(
    cash,
    3000,
    { categoryId: groceries },
    ...months.map(([year, month]) => localNoon(year, month, 20)),
  );
  await addExpenses(cash, 1000, { categoryId: groceries }, localNoon(2026, 3, 2));
  await renderWithQueries(<PaceScreen />);

  expect(await screen.findByText('$2.00 below usual')).toBeOnTheScreen();
  expect(screen.getByText('Left per day to end at usual')).toBeOnTheScreen();
  // Usual for a month is $42.00. $10.00 is spent, and 16 days are left.
  expect(screen.getByText('$2.00')).toBeOnTheScreen();
});

test('Pace for one Account reads that Account, and a short history says what is missing', async () => {
  mockParams.accountId = String(cash);
  await addExpenses(cash, 700, { categoryId: groceries }, localNoon(2026, 3, 2));
  await addExpense(card, 900, localNoon(2026, 3, 2), { categoryId: groceries });
  await renderWithQueries(<PaceScreen />);

  expect(await screen.findByText('Not enough history')).toBeOnTheScreen();
  expect(screen.getByText('$7.00 so far')).toBeOnTheScreen();
  expect(screen.getByText(/Needs 3 full months · 3 more\./)).toBeOnTheScreen();
});

test('Pace for a week compares the weeks that start on Saturday', async () => {
  mockParams.kind = 'week';
  // Sunday 15 March 2026. Its week started on Saturday 14 March.
  await addExpenses(cash, 300, { categoryId: groceries }, localNoon(2026, 3, 13));
  await addExpenses(cash, 700, { categoryId: groceries }, localNoon(2026, 3, 14));
  await renderWithQueries(<PaceScreen />);

  expect(await screen.findByText('Not enough history')).toBeOnTheScreen();
  expect(screen.getByText('$7.00 so far')).toBeOnTheScreen();
});

/** Usual spending from October to January, more in February, and a large Expense this month. */
async function addMoverHistory({ march = 9000 } = {}) {
  await spendUsual([
    [2025, 10],
    [2025, 11],
    [2025, 12],
    [2026, 1],
  ]);
  await addExpenses(cash, 2500, { categoryId: groceries }, localNoon(2026, 2, 2));
  await addExpenses(cash, 100, { categoryId: coffee }, localNoon(2026, 2, 3));
  await addExpenses(cash, march, { categoryId: groceries }, localNoon(2026, 3, 2));
}

test('Movers opens on the month so far, with a meter for each Category against its usual full month', async () => {
  const user = userEvent.setup();
  const gifts = await addCategory('Gifts', 'EXPENSE');
  await addMoverHistory();
  await addExpenses(cash, 500, { categoryId: gifts }, localNoon(2026, 3, 3));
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
      categoryId: String(groceries),
      startDate: '2026-03-01',
      endDate: '2026-03-31',
      type: 'EXPENSE',
      reportSpending: '1',
    },
  });
});

test('Movers so far puts the rows above usual first, then the others by the amount spent', async () => {
  const user = userEvent.setup();
  const snacks = await addCategory('Snacks', 'EXPENSE', { parentId: food });
  const transport = await addCategory('Transport', 'EXPENSE');
  const gifts = await addCategory('Gifts', 'EXPENSE');
  const usual: [number, number][] = [
    [2025, 10],
    [2025, 11],
    [2025, 12],
    [2026, 1],
    [2026, 2],
  ];
  await spendUsual(usual);
  const usualDays = usual.map(([year, month]) => localNoon(year, month, 2));
  await addExpenses(cash, 1000, { categoryId: snacks }, ...usualDays);
  await addExpenses(cash, 5000, { categoryId: transport }, ...usualDays);
  await addExpenses(cash, 3000, { categoryId: groceries }, localNoon(2026, 3, 2));
  await addExpenses(cash, 600, { categoryId: snacks }, localNoon(2026, 3, 2));
  await addExpenses(cash, 5800, { categoryId: transport }, localNoon(2026, 3, 2));
  await addExpenses(cash, 500, { categoryId: gifts }, localNoon(2026, 3, 3));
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
  await addMoverHistory({ march: 500 });
  await renderWithQueries(<MoversScreen />);

  expect(
    await screen.findByText('Day 15 of 31 · $7.00 left before your usual month'),
  ).toBeOnTheScreen();
  expect(screen.queryByLabelText('above usual month')).not.toBeOnTheScreen();
  expect(screen.getByText('42% of usual month $12.00 · $7.00 left')).toBeOnTheScreen();
});

test('Movers compares last month in full, opens a parent, and links a child to its Transactions', async () => {
  const user = userEvent.setup();
  await addMoverHistory();
  await renderWithQueries(<MoversScreen />);
  await user.press(await screen.findByRole('radio', { name: 'February' }));

  expect(await screen.findByText('$14.00 above usual')).toBeOnTheScreen();
  expect(screen.getByText('Against your usual for a full month')).toBeOnTheScreen();
  expect(screen.getByRole('radio', { name: 'February' })).toBeChecked();
  const foodRow = screen.getByRole('button', { name: 'Food, $26.00' });
  expect(screen.getByText('$26.00 spent · usually $12.00')).toBeOnTheScreen();
  await user.press(foodRow);
  expect(foodRow).toBeExpanded();
  await user.press(screen.getByRole('link', { name: 'Coffee, $1.00' }));
  expect(router.push).toHaveBeenLastCalledWith({
    pathname: '/transactions',
    params: {
      categoryId: String(coffee),
      startDate: '2026-02-01',
      endDate: '2026-02-28',
      type: 'EXPENSE',
      reportSpending: '1',
    },
  });
});

test('Movers compares last month with the 6 months before it', async () => {
  const user = userEvent.setup();
  // August is the 6th month before February. Without it, only December has an Expense.
  await addExpenses(
    cash,
    1000,
    { categoryId: groceries },
    localNoon(2025, 8, 2),
    localNoon(2025, 12, 2),
  );
  await addExpenses(cash, 2600, { categoryId: groceries }, localNoon(2026, 2, 2));
  await renderWithQueries(<MoversScreen />);
  await user.press(await screen.findByRole('radio', { name: 'February' }));

  expect(await screen.findByText('$26.00 spent · usually $0.00')).toBeOnTheScreen();
  expect(screen.queryByText('Not enough history')).not.toBeOnTheScreen();
});

test('Movers names a month that starts on another day by its dates, without the year', async () => {
  await savePeriodSetting({ range: 'month', monthStart: 25 });
  await renderWithQueries(<MoversScreen />);

  expect(await screen.findByRole('radio', { name: '25 Feb – 24 Mar so far' })).toBeChecked();
  expect(screen.getByRole('radio', { name: '25 Jan – 24 Feb' })).toBeOnTheScreen();
});

test('Movers for a week compares this week so far and last week', async () => {
  mockParams.kind = 'week';
  await renderWithQueries(<MoversScreen />);

  expect(await screen.findByRole('radio', { name: 'This week so far' })).toBeChecked();
  expect(screen.getByRole('radio', { name: 'Last week' })).toBeOnTheScreen();
});

/**
 * Cash gets $5.00 in February and lends $4.00 to Rafi on 1 March. Card spends $3.00 in March.
 */
async function addNetWorthHistory() {
  await addIncome(cash, 500, localNoon(2026, 2, 10));
  await addExpense(card, 300, localNoon(2026, 3, 5));
  const rafi = await createPerson('Rafi');
  await addLending({
    personId: rafi.id,
    kind: 'LEND',
    amountMinor: 400,
    date: epochDay(localNoon(2026, 3, 1)),
    accountId: cash,
  });
}

test('Net worth shows the Accounts, the lending block and the history span', async () => {
  const user = userEvent.setup();
  await addNetWorthHistory();
  await renderWithQueries(<NetWorthScreen />);

  expect(
    await screen.findByRole('button', { name: 'Liquid, $11.00, 1 Account, 138% of net worth' }),
  ).toBeOnTheScreen();
  expect(screen.getByText('People owe you')).toBeOnTheScreen();
  expect(screen.getByText('+$4.00')).toBeOnTheScreen();
  // The $4.00 left Cash, so the Accounts went from $10.00 to $8.00. With lending, it is $12.00.
  expect(screen.getByText('$8.00')).toBeOnTheScreen();
  expect(screen.getByText('$12.00')).toBeOnTheScreen();
  expect(screen.getByText('−$2.00 since Mar 2025')).toBeOnTheScreen();

  await user.press(screen.getByRole('button', { name: '6M' }));
  expect(screen.getByRole('button', { name: '6M' })).toBeSelected();
  expect(screen.getByText('−$2.00 since Sep 2025')).toBeOnTheScreen();
});

test('the balance of one Account has no lending block', async () => {
  await addNetWorthHistory();
  mockParams.accountId = String(card);
  await renderWithQueries(<NetWorthScreen />);

  expect(await screen.findByText('Card · USD')).toBeOnTheScreen();
  expect(screen.getByText('−$3.00 since Mar 2025')).toBeOnTheScreen();
  expect(screen.queryByText('People owe you')).not.toBeOnTheScreen();
  expect(
    screen.getByText(
      'Lending does not show for one Account. A lending entry has no link to an Account.',
    ),
  ).toBeOnTheScreen();
});

/**
 * Replaces the Accounts with one of each kind: Cash with $15.00, Wise with ৳120.00, a Visa card
 * that owes $3.00, and a Fund of $50.00. Cash put $40.00 into the Fund, and the Fund gained
 * $10.00. Two archived Accounts hold $0.00 and $2.00. The Display Rate is ৳100 for $1. Returns
 * the ids of Wise and the Fund.
 */
async function addBreakdown({ cardBalance = '-3', gain = true } = {}) {
  const [cashId, wise, , fund, empty, savings] = await replaceAccounts(
    liquid('Cash', '55'),
    liquid('Wise', '120', 'BDT'),
    creditCard('Visa', null, cardBalance),
    investment('Fund'),
    liquid('Old empty'),
    liquid('Old savings', '2'),
  );
  await setFavoriteAccount(cashId);
  const invested = gain ? 4000 : 5000;
  await addTransfer({
    fromAccountId: cashId,
    toAccountId: fund,
    amountMinor: invested,
    note: null,
    date: localNoon(2026, 1, 5),
  });
  if (gain) await recordValuation(fund, 5000, epochDay(localNoon(2026, 2, 1)));
  await archiveAccount(empty);
  await archiveAccount(savings);
  await saveDisplayRate({ base: 'USD', quote: 'BDT', rate: 100 });
  return { wise, fund };
}

test('Net worth shows closed groups under one bar, and an open group lists its Accounts with the largest first and an archived Account last', async () => {
  const user = userEvent.setup();
  const { wise } = await addBreakdown();
  await renderWithQueries(<NetWorthScreen />);

  const liquidGroup = await screen.findByRole('button', {
    name: 'Liquid, $18.20, 3 Accounts, 28% of net worth',
  });
  expect(screen.getByText('Composition')).toBeOnTheScreen();
  expect(liquidGroup).not.toBeExpanded();
  expect(
    screen.getByRole('button', { name: 'Credit cards, −$3.00, 1 Account, −5% of net worth' }),
  ).not.toBeExpanded();
  expect(
    screen.getByRole('button', { name: 'Investments, $50.00, 1 Account, 77% of net worth' }),
  ).toBeOnTheScreen();
  expect(screen.queryByText('Cash')).not.toBeOnTheScreen();

  await user.press(liquidGroup);
  expect(liquidGroup).toBeExpanded();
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
    params: { currency: 'BDT', accountId: String(wise) },
  });

  await user.press(liquidGroup);
  expect(liquidGroup).not.toBeExpanded();
  expect(screen.queryByText('Cash')).not.toBeOnTheScreen();
});

test('an open Investments group shows the invested amount and the return', async () => {
  const user = userEvent.setup();
  await addBreakdown();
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
  await addBreakdown({ cardBalance: '-0.2', gain: false });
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
  mockParams.accountId = String((await addBreakdown()).fund);
  await renderWithQueries(<NetWorthScreen />);

  expect(await screen.findByText('Invested $40.00')).toBeOnTheScreen();
  expect(screen.getByText('+$10.00 return')).toBeOnTheScreen();
  expect(screen.queryByRole('button', { name: /^Investments/ })).not.toBeOnTheScreen();
  expect(screen.queryByRole('link', { name: /^Fund/ })).not.toBeOnTheScreen();
});

test('Net worth with two Currencies gives each group a total for each Currency, links to the Display Rate sheet, and a saved rate gives one total', async () => {
  const user = userEvent.setup({ advanceTimers: jest.advanceTimersByTime });
  await addAccounts(liquid('Taka', '10', 'BDT'));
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

  expect(await screen.findByText('All Accounts, in USD at your Display Rate')).toBeOnTheScreen();
  expect(screen.queryByRole('button', { name: /Set a Display Rate/ })).toBeNull();
  expect(await getDisplayRate()).toEqual({ base: 'BDT', quote: 'USD', rate: 0.0082 });
});

test('Net worth with three Currencies says that it combines two only', async () => {
  await addAccounts(liquid('Taka', '10', 'BDT'), liquid('Euro', '10', 'EUR'));
  await renderWithQueries(<NetWorthScreen />);
  expect(await screen.findByText('Net worth combines two Currencies only.')).toBeOnTheScreen();
  expect(screen.queryByRole('button', { name: /Set a Display Rate/ })).toBeNull();
});

test('a lending entry in a third Currency also counts', async () => {
  await addAccounts(liquid('Taka', '10', 'BDT'));
  await saveDisplayRate({ base: 'USD', quote: 'BDT', rate: 120 });
  // A Write-off has a Currency but no Account. A LEND needs an Account in its Currency.
  const rafi = await createPerson('Rafi');
  await addLending({
    personId: rafi.id,
    kind: 'WRITE_OFF_BORROWED',
    currencyCode: 'EUR',
    amountMinor: 5000,
    date: epochDay(localNoon(2026, 1, 10)),
    confirmOverpayment: true,
  });
  await renderWithQueries(<NetWorthScreen />);
  expect(await screen.findByText('Net worth combines two Currencies only.')).toBeOnTheScreen();
  expect(screen.queryByRole('button', { name: /Set a Display Rate/ })).toBeNull();
});
