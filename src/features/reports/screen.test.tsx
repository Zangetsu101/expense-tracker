import { useState } from 'react';
import { Pressable } from 'react-native';
import type { QueryKey } from '@tanstack/react-query';
import { act, screen, userEvent, waitFor } from '@testing-library/react-native';
import { router } from 'expo-router';
import { setFavoriteAccount } from '@/lib/accounts';
import { epochDay } from '@/lib/database';
import { saveDisplayRate } from '@/lib/display-rate-store';
import { recordValuation } from '@/lib/investments';
import { QueryTimeContext } from '@/lib/query-time';
import { TabFocusProvider } from '@/lib/screen-focus';
import {
  addAccounts,
  addCategory,
  addExpense,
  addExpenses,
  addIncome,
  investment,
  liquid,
  moveMoney,
  replaceAccounts,
} from '@/test/app-data';
import { failQueries, holdQueries, holdQueriesAfterNextCommit } from '@/test/expo-sqlite-stand-in';
import { freshDatabase } from '@/test/fresh-database';
import { localNoon } from '@/test/days';
import { createQueryClient } from '@/lib/query-client';
import { cachedReads, fetchingReads, renderWithQueries } from '@/test/render-with-queries';
import { reportsReadTables } from '@/test/reports-read-tables';
import { savePeriodSetting } from '../home/read-home.ts';
import { regularQuery } from './queries.ts';
import { chooseRepeat } from './read-reports.ts';
import { regularMonth } from './regular.ts';
import { ReportsScreen } from './index';

jest.mock('expo-sqlite', () => jest.requireActual('@/test/expo-sqlite-stand-in'));
let mockFocused = true;
jest.mock('expo-router', () => ({
  Stack: { Screen: () => null },
  router: { push: jest.fn() },
  useIsFocused: () => mockFocused,
}));

/** Sunday 15 March 2026. */
const now = localNoon(2026, 3, 15);
const offline = new Error('Database unavailable');

let cash: number;
let bank: number;
let groceries: number;

/** Cash in USD (the favorite) and Bank in EUR, both empty. */
beforeEach(async () => {
  mockFocused = true;
  jest.useFakeTimers({ now });
  await freshDatabase();
  [cash, bank] = await replaceAccounts(liquid('Cash'), liquid('Bank', '0', 'EUR'));
  await setFavoriteAccount(cash);
  groceries = await addCategory('Groceries', 'EXPENSE');
  jest.mocked(router.push).mockReset();
});
afterEach(() => jest.useRealTimers());

/** Cash gets $120.00 and spends $35.00 in March. Bank gets €9.00 and spends €2.00. */
async function addMarch() {
  await addIncome(cash, 12000, localNoon(2026, 3, 1));
  await addExpense(cash, 3500, localNoon(2026, 3, 2), { categoryId: groceries });
  await addIncome(bank, 900, localNoon(2026, 3, 1));
  await addExpense(bank, 200, localNoon(2026, 3, 4), { categoryId: groceries });
}

/** The 2nd day of each month from November to February. */
const usualDays = [
  localNoon(2025, 11, 2),
  localNoon(2025, 12, 2),
  localNoon(2026, 1, 2),
  localNoon(2026, 2, 2),
];
/** Groceries of $10.00 on the 2nd of November to February. */
const addUsualMonths = () => addExpenses(cash, 1000, { categoryId: groceries }, ...usualDays);

const oneEuroIsTwoDollars = () => saveDisplayRate({ base: 'EUR', quote: 'USD', rate: 2 });

const renderScreen = () => renderWithQueries(<ReportsScreen />);
/** The name of a Reports read, such as `range` in `['reports', 'range', ...]`. */
const readName = ([, name]: QueryKey) => name;
const card = (name: string | RegExp) => screen.findByRole('button', { name });
const month = (name: string) => screen.findByRole('header', { name: new RegExp(`^${name},`) });

test.each([
  ['spending', 'spending', ['range', 'regular', 'trend']],
  ['Regular payments', 'repeats', ['regular']],
  ['Net worth', 'worth', ['worth']],
  ['Investments', 'investments', ['investments']],
] as const)(
  'of the reads on the overview, only the %s reads use their table',
  async (_, read, names) => {
    await addAccounts(investment('Fund'));
    await addMarch();
    const view = await renderScreen();
    await card(/^Net worth, /);
    await card(/^Pace, /);
    const hold = holdQueries(reportsReadTables[read]);
    await act(async () => void view.client.invalidateQueries());
    await waitFor(() => expect(fetchingReads(view.client, readName).sort()).toEqual(names));
    await act(async () => hold.release());
  },
);

test('first load shows a skeleton for each card and then the cards', async () => {
  await addMarch();
  const read = holdQueries();
  await renderScreen();

  for (const name of ['Pace', 'Movers', 'Month summary', 'Regular payments', 'Net worth'])
    expect(screen.getByLabelText(`Loading ${name}`)).toBeOnTheScreen();
  await act(async () => read.release());

  expect(await card('Net worth, $85.00 · €7.00, One total for each Currency')).toBeOnTheScreen();
  expect(screen.queryByLabelText('Loading Pace')).not.toBeOnTheScreen();
});

test('when the first reads fail, an error shows, and Retry reads again', async () => {
  const user = userEvent.setup();
  await addMarch();
  const read = holdQueries();
  await renderScreen();
  await act(async () => read.fail(offline));

  expect(await screen.findByText('Could not load Reports.')).toBeOnTheScreen();
  await user.press(screen.getByRole('button', { name: 'Retry' }));

  expect(await card('Net worth, $85.00 · €7.00, One total for each Currency')).toBeOnTheScreen();
  expect(screen.queryByText('Could not load Reports.')).not.toBeOnTheScreen();
});

test('the overview shows the cards of this month in groups, and each spending card says what it leaves out', async () => {
  await addMarch();
  await renderScreen();

  expect(
    await card(
      'Pace, $35.00 so far, Needs 3 more full months to know your usual · €2.00 in EUR left out',
    ),
  ).toBeOnTheScreen();
  expect(await month('March 2026')).toBeOnTheScreen();
  expect(screen.getByRole('header', { name: 'This month' })).toBeOnTheScreen();
  expect(screen.getByRole('header', { name: 'Spending' })).toBeOnTheScreen();
  expect(screen.getByRole('header', { name: 'Wealth' })).toBeOnTheScreen();
  expect(
    screen.getByRole('button', { name: 'Movers, Not enough history, Needs 3 more full months' }),
  ).toBeOnTheScreen();
  expect(
    await card(
      'Month summary, $35.00 spent, Income $120.00 · 71% kept · €2.00 spent and €9.00 Income in EUR left out',
    ),
  ).toBeOnTheScreen();
  expect(await card('Net worth, $85.00 · €7.00, One total for each Currency')).toBeOnTheScreen();
  expect(screen.getByRole('button', { name: 'Next month' })).toBeDisabled();
});

test('a Display Rate set from the overview combines the Currencies, with ≈ and the parts', async () => {
  const user = userEvent.setup();
  await addMarch();
  await renderScreen();

  await user.press(await card('Set a Display Rate to combine EUR ›'));
  await user.type(screen.getByLabelText('Rate, USD for one EUR'), '2');
  await user.press(screen.getByRole('button', { name: 'Save' }));

  expect(
    await card(
      'Month summary, ≈ $39.00 spent, Income ≈ $138.00 · 72% kept, $35.00 + €2.00 at $2.00',
    ),
  ).toBeOnTheScreen();
  expect(
    await card(
      'Net worth, ≈ $99.00, +$99.00 this month · all from saving, $85.00 + €7.00 at $2.00',
    ),
  ).toBeOnTheScreen();
  expect(
    screen.getByRole('button', {
      name: 'Pace, ≈ $39.00 so far, Needs 3 more full months to know your usual',
    }),
  ).toBeOnTheScreen();
  expect(
    screen.queryByRole('button', { name: 'Set a Display Rate to combine EUR ›' }),
  ).not.toBeOnTheScreen();
});

test('a rate that does not convert a third Currency leaves one total for each Currency', async () => {
  await addMarch();
  const [pounds] = await addAccounts(liquid('Pounds', '0', 'GBP'));
  await addIncome(pounds, 500, localNoon(2026, 3, 3));
  await oneEuroIsTwoDollars();
  await renderScreen();

  expect(
    await card('Net worth, $85.00 · €7.00 · £5.00, One total for each Currency'),
  ).toBeOnTheScreen();
});

test('Net worth shows its change apart from the amount saved', async () => {
  await addIncome(cash, 1000, localNoon(2026, 3, 1));
  await addExpense(cash, 300, localNoon(2026, 3, 2), { excludeFromReport: true });
  await oneEuroIsTwoDollars();
  await renderScreen();

  expect(await card('Net worth, $7.00, +$7.00 this month · saved $10.00')).toBeOnTheScreen();
});

test('Net worth counts the opening balance of each Account', async () => {
  await addAccounts(liquid('Wallet', '40'));
  await oneEuroIsTwoDollars();
  await renderScreen();

  expect(await card('Net worth, $40.00, $0.00 this month · all from saving')).toBeOnTheScreen();
});

test('with history, Pace shows the money left to stay at a usual month', async () => {
  await addUsualMonths();
  await addExpense(cash, 400, localNoon(2026, 3, 2), { categoryId: groceries });
  await renderScreen();

  expect(
    await card('Pace, $6.00 left, to stay at a usual month · $6.00 below usual by day 15'),
  ).toBeOnTheScreen();
  expect(await card('Movers, Groceries −$6.00, March so far')).toBeOnTheScreen();
});

test('Pace says when spending is already above a usual month', async () => {
  await addUsualMonths();
  await addExpense(cash, 2500, localNoon(2026, 3, 2), { categoryId: groceries });
  await renderScreen();

  expect(
    await card('Pace, $15.00 above usual, Spent $25.00 by day 15 · usual month $10.00'),
  ).toBeOnTheScreen();
  expect(await card('Movers, Groceries +$15.00, March so far')).toBeOnTheScreen();
});

test('Movers says when no Category changed against usual', async () => {
  await addUsualMonths();
  await addExpense(cash, 1000, localNoon(2026, 3, 2), { categoryId: groceries });
  await renderScreen();

  expect(await card('Movers, No change against usual, March so far')).toBeOnTheScreen();
  expect(
    screen.getByRole('button', {
      name: 'Pace, $0.00 left, to stay at a usual month · same as usual by day 15',
    }),
  ).toBeOnTheScreen();
});

test('Pace says when spending is above usual by today but still below a usual month', async () => {
  // The usual Groceries come on the 20th.
  await addExpenses(
    cash,
    1000,
    { categoryId: groceries },
    ...usualDays.map((day) => new Date(day.getFullYear(), day.getMonth(), 20, 12)),
  );
  await addExpense(cash, 500, localNoon(2026, 3, 2), { categoryId: groceries });
  await renderScreen();

  expect(
    await card('Pace, $5.00 left, to stay at a usual month · $5.00 above usual by day 15'),
  ).toBeOnTheScreen();
});

test('Month summary says how much more than Income the month spent', async () => {
  await addIncome(cash, 1000, localNoon(2026, 3, 1));
  await addExpense(cash, 3500, localNoon(2026, 3, 2), { categoryId: groceries });
  await renderScreen();

  expect(await card('Month summary, $35.00 spent, Income $10.00 · 250% over')).toBeOnTheScreen();
});

test('the stepper shows a past month, and stops at the first month with data', async () => {
  const user = userEvent.setup();
  await addUsualMonths();
  // February also has $13.00 on the 20th and $1.00 on its last day. March has $5.00.
  await addExpense(cash, 1300, localNoon(2026, 2, 20), { categoryId: groceries });
  await addExpense(cash, 100, localNoon(2026, 2, 28), { categoryId: groceries });
  await addExpense(cash, 500, localNoon(2026, 3, 1), { categoryId: groceries });
  await oneEuroIsTwoDollars();
  await renderScreen();
  await card(/^Pace, /);

  await user.press(screen.getByRole('button', { name: 'Previous month' }));
  expect(await month('February 2026')).toBeOnTheScreen();
  expect(
    await card('Pace, $14.00 above usual, Spent $24.00 · usual month $10.00'),
  ).toBeOnTheScreen();
  expect(screen.getByRole('header', { name: 'Against usual' })).toBeOnTheScreen();
  expect(
    screen.getByRole('button', { name: 'Movers, Groceries +$14.00, In February' }),
  ).toBeOnTheScreen();
  expect(
    screen.getByRole('button', {
      name: 'Net worth, −$54.00 on 28 Feb, −$24.00 in February · all from saving',
    }),
  ).toBeOnTheScreen();

  for (const name of ['January 2026', 'December 2025', 'November 2025']) {
    await user.press(screen.getByRole('button', { name: 'Previous month' }));
    await month(name);
  }
  expect(screen.getByRole('button', { name: 'Previous month' })).toBeDisabled();
  expect(
    await card('Pace, $10.00 spent, Needs 3 more full months to know your usual'),
  ).toBeOnTheScreen();

  for (let step = 0; step < 4; step++)
    await user.press(screen.getByRole('button', { name: 'Next month' }));
  expect(await month('March 2026')).toBeOnTheScreen();
  expect(await screen.findByRole('header', { name: 'This month' })).toBeOnTheScreen();
  expect(screen.getByRole('button', { name: 'Next month' })).toBeDisabled();
});

test('the stepper stops on the month of the first Transaction when it is on the first day', async () => {
  const user = userEvent.setup();
  await addExpense(cash, 100, localNoon(2026, 2, 1), { categoryId: groceries });
  await renderScreen();
  await card(/^Pace, /);

  await user.press(screen.getByRole('button', { name: 'Previous month' }));
  expect(await month('February 2026')).toBeOnTheScreen();
  expect(screen.getByRole('button', { name: 'Previous month' })).toBeDisabled();
});

test('a month that starts on day 25 steps by those months', async () => {
  const user = userEvent.setup();
  await savePeriodSetting({ range: 'month', monthStart: 25 });
  await addExpense(cash, 100, localNoon(2026, 2, 10), { categoryId: groceries });
  await addExpense(cash, 200, localNoon(2026, 2, 25), { categoryId: groceries });
  await renderScreen();
  expect(await month('25 Feb – 24 Mar 2026')).toBeOnTheScreen();

  await user.press(screen.getByRole('button', { name: 'Previous month' }));
  expect(await month('25 Jan – 24 Feb 2026')).toBeOnTheScreen();
  expect(
    await card('Net worth, −$1.00 · €0.00 on 24 Feb, One total for each Currency'),
  ).toBeOnTheScreen();
  expect(screen.getByRole('button', { name: 'Previous month' })).toBeDisabled();
});

test('a card opens its page on the month of the overview', async () => {
  const user = userEvent.setup();
  await addMarch();
  await addExpense(cash, 500, localNoon(2026, 2, 10), { categoryId: groceries });
  await renderScreen();

  await user.press(await card(/^Month summary, /));
  expect(router.push).toHaveBeenLastCalledWith({
    pathname: '/reports/summary',
    params: { start: '20513' },
  });
  await user.press(screen.getByRole('button', { name: /^Pace, / }));
  expect(router.push).toHaveBeenLastCalledWith({
    pathname: '/reports/pace',
    params: { currency: 'USD', start: '20513' },
  });

  await user.press(await card(/^Movers, /));
  expect(router.push).toHaveBeenLastCalledWith({
    pathname: '/reports/movers',
    params: { currency: 'USD', start: '20513' },
  });

  await user.press(screen.getByRole('button', { name: 'Previous month' }));
  await month('February 2026');
  await user.press(await card(/^Pace, /));
  expect(router.push).toHaveBeenLastCalledWith({
    pathname: '/reports/pace',
    params: { currency: 'USD', start: '20485' },
  });
  await user.press(await card(/^Movers, /));
  expect(router.push).toHaveBeenLastCalledWith({
    pathname: '/reports/movers',
    params: { currency: 'USD', start: '20485' },
  });
  await user.press(await card(/^Net worth, /));
  expect(router.push).toHaveBeenLastCalledWith({
    pathname: '/reports/net-worth',
    params: { currency: 'USD', start: '20485' },
  });
});

test('a step to a new month shows all new cards when the slowest read is ready', async () => {
  const user = userEvent.setup();
  await addMarch();
  await addExpense(cash, 1300, localNoon(2026, 2, 20), { categoryId: groceries });
  await renderScreen();
  await card(/^Net worth, /);
  await card(/^Pace, /);

  const read = holdQueries();
  await user.press(screen.getByRole('button', { name: 'Previous month' }));
  expect(await screen.findByLabelText('Loading')).toBeOnTheScreen();
  await act(async () => read.release());

  expect(await card('Month summary, $13.00 spent, No Income')).toBeOnTheScreen();
  expect(
    screen.getByRole('button', {
      name: 'Pace, $13.00 spent, Needs 3 more full months to know your usual',
    }),
  ).toBeOnTheScreen();
  expect(
    screen.getByRole('button', {
      name: 'Net worth, −$13.00 · €0.00 on 28 Feb, One total for each Currency',
    }),
  ).toBeOnTheScreen();
  expect(screen.queryByLabelText('Loading')).not.toBeOnTheScreen();
});

test('a change of month keeps the old cards dimmed until all new cards are ready', async () => {
  const user = userEvent.setup();
  await addMarch();
  await addExpense(cash, 1300, localNoon(2026, 2, 20), { categoryId: groceries });
  await renderScreen();
  await card(/^Month summary, \$35\.00 spent/);
  await card(/^Net worth, /);

  const worth = holdQueries(reportsReadTables.worth);
  await user.press(screen.getByRole('button', { name: 'Previous month' }));
  expect(await screen.findByLabelText('Loading')).toBeOnTheScreen();
  expect(screen.queryByRole('button', { name: /^Month summary, / })).not.toBeOnTheScreen();
  expect(
    screen.getByRole('button', {
      name: /^Month summary, \$35\.00 spent/,
      includeHiddenElements: true,
    }),
  ).toBeOnTheScreen();
  await act(async () => worth.release());

  expect(await card('Month summary, $13.00 spent, No Income')).toBeOnTheScreen();
  expect(screen.queryByLabelText('Loading')).not.toBeOnTheScreen();
});

test('a failed card shows its own error, and Retry reads again', async () => {
  const user = userEvent.setup();
  await addMarch();
  const stop = failQueries(offline, reportsReadTables.worth);
  await renderScreen();

  expect(await screen.findByText('Could not load Net worth.')).toBeOnTheScreen();
  expect(
    await card(
      'Month summary, $35.00 spent, Income $120.00 · 71% kept · €2.00 spent and €9.00 Income in EUR left out',
    ),
  ).toBeOnTheScreen();
  stop();
  await user.press(screen.getByRole('button', { name: 'Retry' }));
  expect(await card('Net worth, $85.00 · €7.00, One total for each Currency')).toBeOnTheScreen();
});

test('a failed card reads again for a new month', async () => {
  const user = userEvent.setup();
  await addMarch();
  await addExpense(cash, 1300, localNoon(2026, 2, 20), { categoryId: groceries });
  const stop = failQueries(offline, reportsReadTables.worth);
  await renderScreen();
  expect(await screen.findByText('Could not load Net worth.')).toBeOnTheScreen();

  stop();
  await user.press(screen.getByRole('button', { name: 'Previous month' }));
  expect(
    await card('Net worth, −$13.00 · €0.00 on 28 Feb, One total for each Currency'),
  ).toBeOnTheScreen();
  await waitFor(() =>
    expect(screen.queryByText('Could not load Net worth.')).not.toBeOnTheScreen(),
  );
});

test('a failed refresh keeps the card and shows a line with Retry', async () => {
  const user = userEvent.setup();
  await addMarch();
  await renderScreen();
  await card(/^Net worth, \$85\.00/);

  const stop = failQueries(offline, reportsReadTables.worth);
  await act(() => addIncome(cash, 1000, localNoon(2026, 3, 14)));
  expect(await screen.findByText('Could not refresh this card.')).toBeOnTheScreen();
  expect(screen.getByRole('button', { name: /^Net worth, \$85\.00/ })).toBeOnTheScreen();

  stop();
  await user.press(screen.getByRole('button', { name: 'Retry Net worth' }));
  expect(await card('Net worth, $95.00 · €7.00, One total for each Currency')).toBeOnTheScreen();
  expect(screen.queryByText('Could not refresh this card.')).not.toBeOnTheScreen();
});

test('a failed refresh of the Investments card keeps the card and shows a line with Retry', async () => {
  const user = userEvent.setup();
  const [fund] = await addAccounts(investment('Fund', '100'));
  await renderScreen();
  await card(/^Investments, \$100\.00/);

  const stop = failQueries(offline, reportsReadTables.investments);
  await act(() => moveMoney(cash, fund, 1000, localNoon(2026, 3, 14)));
  expect(await screen.findByText('Could not refresh this card.')).toBeOnTheScreen();
  expect(screen.getByRole('button', { name: /^Investments, \$100\.00/ })).toBeOnTheScreen();

  stop();
  await user.press(screen.getByRole('button', { name: 'Retry Investments' }));
  expect(await card('Investments, $110.00, Total return $0.00 · 0.0%')).toBeOnTheScreen();
});

test('Net worth keeps the old saved amount when a refresh of the month totals fails', async () => {
  const user = userEvent.setup();
  await addMarch();
  await oneEuroIsTwoDollars();
  await renderScreen();
  await card('Net worth, ≈ $99.00, +$99.00 this month · all from saving, $85.00 + €7.00 at $2.00');

  const stop = failQueries(offline, reportsReadTables.spending);
  await act(() => addIncome(cash, 1000, localNoon(2026, 3, 14)));
  // Pace, Movers, Month summary, Regular payments and Net worth all read the spending table.
  await waitFor(() => expect(screen.getAllByText('Could not refresh this card.')).toHaveLength(5));
  expect(
    screen.getByRole('button', {
      name: 'Net worth, ≈ $109.00, +$109.00 this month · saved $99.00, $95.00 + €7.00 at $2.00',
    }),
  ).toBeOnTheScreen();

  stop();
  await user.press(screen.getByRole('button', { name: 'Retry Net worth' }));
  expect(
    await card(
      'Net worth, ≈ $109.00, +$109.00 this month · all from saving, $95.00 + €7.00 at $2.00',
    ),
  ).toBeOnTheScreen();
});

test('with no data, the overview shows only this month', async () => {
  await renderScreen();

  expect(
    await card('Pace, $0.00 so far, Needs 3 more full months to know your usual'),
  ).toBeOnTheScreen();
  expect(await card('Month summary, $0.00 spent, No Income')).toBeOnTheScreen();
  expect(screen.getByRole('button', { name: 'Previous month' })).toBeDisabled();
});

/** A Category with `usual` on the 2nd of December to February and `now` in March. */
async function categoryHistory(name: string, usual: number, now: number) {
  const id = await addCategory(name, 'EXPENSE');
  if (usual) await addExpenses(cash, usual, { categoryId: id }, ...usualDays.slice(1));
  if (now) await addExpense(cash, now, localNoon(2026, 3, 3), { categoryId: id });
}

test('the Movers card shows the 3 largest changes so far, up or down', async () => {
  await categoryHistory('Rent', 5000, 0);
  await categoryHistory('Travel', 10000, 13000);
  await categoryHistory('Health', 0, 2000);
  await categoryHistory('Books', 1000, 2500);
  await renderScreen();

  // Rent is not paid yet this month, so it has the most room left.
  expect(await card('Movers, Rent −$50.00, Travel +$30.00 · Health +$20.00')).toBeOnTheScreen();
});

test('with no Investment Account, the overview has no Investments group', async () => {
  await addMarch();
  await renderScreen();

  expect(await card(/^Net worth, /)).toBeOnTheScreen();
  expect(screen.queryByText('Investments')).not.toBeOnTheScreen();
  expect(screen.queryByRole('button', { name: /^Investments, / })).not.toBeOnTheScreen();
});

test('the Investments card shows the value and the Total return, and opens its page on the month', async () => {
  const user = userEvent.setup();
  const [fund] = await addAccounts(investment('Fund'));
  await addIncome(cash, 50000, localNoon(2026, 1, 5));
  await moveMoney(cash, fund, 20000, localNoon(2026, 2, 10));
  await recordValuation(fund, 23000, epochDay(localNoon(2026, 3, 5)));
  await addIncome(cash, 1000, localNoon(2026, 3, 6), { investmentAccountId: fund });
  await renderScreen();

  expect(await card('Investments, $230.00, Total return +$40.00 · +20.0%')).toBeOnTheScreen();

  await user.press(screen.getByRole('button', { name: 'Previous month' }));
  expect(await month('February 2026')).toBeOnTheScreen();
  await user.press(await card('Investments, $200.00 on 28 Feb, Total return $0.00'));
  expect(router.push).toHaveBeenLastCalledWith({
    pathname: '/reports/investments',
    params: { currency: 'USD', start: '20485' },
  });
});

test('the Investments card converts another Currency with the Display Rate, or leaves it out', async () => {
  const [, euroFund] = await addAccounts(
    investment('Fund', '100'),
    investment('Euro fund', '30', 'EUR'),
  );
  await recordValuation(euroFund, 4000, epochDay(localNoon(2026, 3, 5)));
  await renderScreen();

  expect(
    await card('Investments, $100.00, Total return $0.00 · €40.00 in EUR left out'),
  ).toBeOnTheScreen();

  await act(() => oneEuroIsTwoDollars());
  expect(
    await card('Investments, ≈ $180.00, Total return +$20.00 · +12.5%, $100.00 + €40.00 at $2.00'),
  ).toBeOnTheScreen();
});

test('the Investments card shows a loss as a return below zero', async () => {
  const [fund] = await addAccounts(investment('Fund'));
  await addIncome(cash, 50000, localNoon(2026, 1, 5));
  await moveMoney(cash, fund, 20000, localNoon(2026, 2, 10));
  await recordValuation(fund, 18000, epochDay(localNoon(2026, 3, 5)));
  await renderScreen();

  expect(await card('Investments, $180.00, Total return −$20.00 · −10.0%')).toBeOnTheScreen();
});

test('the Investments card converts a Dividend in another Currency, or says that it leaves it out', async () => {
  const [fund] = await addAccounts(investment('Fund', '100'));
  await addIncome(bank, 500, localNoon(2026, 3, 6), { investmentAccountId: fund });
  await renderScreen();

  expect(
    await card('Investments, $100.00, Total return $0.00 · €5.00 of Dividends in EUR left out'),
  ).toBeOnTheScreen();

  await act(() => oneEuroIsTwoDollars());
  expect(await card('Investments, $100.00, Total return +$10.00 · +10.0%')).toBeOnTheScreen();
});

test('with Investments, Net worth says how much was saved', async () => {
  await addAccounts(investment('Fund'));
  await addIncome(cash, 1000, localNoon(2026, 3, 1));
  await oneEuroIsTwoDollars();
  await renderScreen();

  expect(await card('Net worth, $10.00, +$10.00 this month · saved $10.00')).toBeOnTheScreen();
});

test('Pace leaves out spending in another Currency, or converts it with a Display Rate', async () => {
  await addUsualMonths();
  await addExpense(cash, 400, localNoon(2026, 3, 2), { categoryId: groceries });
  await addExpense(bank, 100, localNoon(2026, 3, 3), { categoryId: groceries });
  const view = await renderScreen();

  expect(
    await card(
      'Pace, $6.00 left, to stay at a usual month · $6.00 below usual by day 15 · €1.00 in EUR left out',
    ),
  ).toBeOnTheScreen();

  await act(() => oneEuroIsTwoDollars());
  expect(
    await card('Pace, ≈ $4.00 left, to stay at a usual month · $4.00 below usual by day 15'),
  ).toBeOnTheScreen();
  await waitFor(() => expect(view.client.isFetching()).toBe(0));
});

test('spending in another Currency in an earlier month is not left out of this month', async () => {
  await addExpense(bank, 100, localNoon(2026, 2, 3), { categoryId: groceries });
  await addExpense(cash, 400, localNoon(2026, 3, 2), { categoryId: groceries });
  await renderScreen();

  expect(
    await card('Pace, $4.00 so far, Needs 3 more full months to know your usual'),
  ).toBeOnTheScreen();
});

test('spending after today is not in Pace yet', async () => {
  jest.setSystemTime(localNoon(2026, 3, 20));
  await addExpense(bank, 300, localNoon(2026, 3, 20), { categoryId: groceries });
  jest.setSystemTime(now);
  await addExpense(cash, 400, localNoon(2026, 3, 2), { categoryId: groceries });
  await renderScreen();

  expect(
    await card('Pace, $4.00 so far, Needs 3 more full months to know your usual'),
  ).toBeOnTheScreen();
});

test('a rate that does not convert a third Currency leaves out both other Currencies', async () => {
  await addMarch();
  const [pounds] = await addAccounts(liquid('Pounds', '0', 'GBP'));
  await addExpense(pounds, 300, localNoon(2026, 3, 3), { categoryId: groceries });
  await oneEuroIsTwoDollars();
  await renderScreen();

  expect(
    await card(
      'Pace, $35.00 so far, Needs 3 more full months to know your usual · €2.00 in EUR · £3.00 in GBP left out',
    ),
  ).toBeOnTheScreen();
  expect(
    await card(
      'Month summary, $35.00 spent, Income ≈ $138.00 · 75% kept · €2.00 spent and €9.00 Income in EUR · £3.00 spent in GBP left out',
    ),
  ).toBeOnTheScreen();
});

test('Month summary names Income in another Currency that it leaves out', async () => {
  await addIncome(cash, 1000, localNoon(2026, 3, 1));
  await addExpense(cash, 1000, localNoon(2026, 3, 2), { categoryId: groceries });
  await addIncome(bank, 900, localNoon(2026, 3, 1));
  await renderScreen();

  expect(
    await card(
      'Month summary, $10.00 spent, Income $10.00 · 0% kept · €9.00 Income in EUR left out',
    ),
  ).toBeOnTheScreen();
});

test('Month summary opens on the month that the overview shows', async () => {
  const user = userEvent.setup();
  await addExpense(cash, 1300, localNoon(2026, 2, 20), { categoryId: groceries });
  await renderScreen();
  await card(/^Month summary, /);

  await user.press(screen.getByRole('button', { name: 'Previous month' }));
  await user.press(await card('Month summary, $13.00 spent, No Income'));
  expect(router.push).toHaveBeenLastCalledWith({
    pathname: '/reports/summary',
    params: { start: '20485' },
  });
});

test('an unfocused Reports tab skips refetches on data change and refetches when focus returns', async () => {
  const user = userEvent.setup();
  await addMarch();
  mockFocused = true;
  function FocusHost() {
    const [, setTick] = useState(0);
    return (
      <QueryTimeContext value={now}>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel="Sync focus"
          onPress={() => setTick((n) => n + 1)}
        />
        <TabFocusProvider>
          <ReportsScreen />
        </TabFocusProvider>
      </QueryTimeContext>
    );
  }
  const view = await renderWithQueries(<FocusHost />);
  await card(/^Month summary, \$35\.00 spent, Income \$120\.00/);
  await waitFor(() => expect(view.client.isFetching()).toBe(0));

  mockFocused = false;
  await user.press(screen.getByRole('button', { name: 'Sync focus' }));
  const refresh = holdQueriesAfterNextCommit();
  await act(async () => {
    await addIncome(cash, 5000, localNoon(2026, 3, 14));
  });
  expect(fetchingReads(view.client, (key) => key.join('/'))).toEqual([]);
  expect(screen.getByRole('button', { name: /Income \$120\.00/ })).toBeOnTheScreen();
  await act(async () => refresh.release());

  mockFocused = true;
  await user.press(screen.getByRole('button', { name: 'Sync focus' }));
  expect(await card(/^Month summary, \$35\.00 spent, Income \$170\.00/)).toBeOnTheScreen();
});

test('the first load starts the read of report settings while the read of Accounts waits', async () => {
  const accountsHold = holdQueries({ table: 'accounts' });
  const view = await renderScreen();
  await waitFor(() =>
    expect(cachedReads(view.client, (key) => key.slice(0, 2).join('/'))).toContain(
      'reports/settings',
    ),
  );
  await act(async () => accountsHold.release());
  expect(await card(/^Net worth, /)).toBeOnTheScreen();
});

describe('Regular payments card', () => {
  const bill = (note: string) => ({ categoryId: groceries, note });
  /** These days of December, January and February. */
  const billDays = (date: number) => [
    localNoon(2025, 12, date),
    localNoon(2026, 1, date),
    localNoon(2026, 2, date),
  ];

  /** Confirms the repeats that the rule suggests in March, as the Regular payments page does. */
  async function confirmSuggested() {
    const today = epochDay(now);
    const report = await createQueryClient().fetchQuery(regularQuery(null, 1, today));
    for (const repeat of regularMonth(report, 'USD', today).suggested)
      await chooseRepeat(repeat, 'CONFIRMED');
  }

  test('with little history, the card says when suggestions start', async () => {
    await addMarch();
    await renderScreen();

    expect(
      await card('Regular payments, Nothing yet, Suggestions start after 3 more full months'),
    ).toBeOnTheScreen();
  });

  test('with enough history and no repeats, the card says so', async () => {
    const [december, january, february] = billDays(5);
    await addExpense(cash, 1000, december, bill('Repair'));
    await addExpense(cash, 4000, january, bill('Repair'));
    await addExpense(cash, 9000, february, bill('Repair'));
    await renderScreen();

    expect(
      await card('Regular payments, Nothing to check, No new repeats in 3 of the last 4 months'),
    ).toBeOnTheScreen();
  });

  test('with no confirmed repeat, the card names the repeats to check', async () => {
    await addExpenses(cash, 2000, bill('Link3'), ...billDays(5));
    await renderScreen();

    expect(await card('Regular payments, 1 repeat to check, Link3')).toBeOnTheScreen();
  });

  test('with two repeats to check, the card counts them', async () => {
    await addExpenses(cash, 1500, bill('Gym'), ...billDays(3));
    await addExpenses(cash, 2000, bill('Link3'), ...billDays(5));
    await renderScreen();

    expect(await card('Regular payments, 2 repeats to check, Gym, Link3')).toBeOnTheScreen();
  });

  test('a confirmed repeat shows the usual month and what is paid, and the card opens its page', async () => {
    const user = userEvent.setup();
    await addExpenses(cash, 2000, bill('Link3'), ...billDays(5));
    await confirmSuggested();
    await renderScreen();

    await user.press(
      await card('Regular payments, $20.00 a month, 0 of 1 paid · Link3 not seen yet'),
    );
    expect(router.push).toHaveBeenLastCalledWith({
      pathname: '/reports/regular',
      params: { currency: 'USD', start: '20513' },
    });

    await user.press(screen.getByRole('button', { name: 'Previous month' }));
    expect(await card('Regular payments, $20.00 paid, 1 of 1 paid')).toBeOnTheScreen();
  });

  test('with no late repeat, the card shows only what is paid', async () => {
    await addExpenses(cash, 25000, bill('Rent'), ...billDays(20));
    await confirmSuggested();
    await renderScreen();

    expect(await card('Regular payments, $250.00 a month, 0 of 1 paid')).toBeOnTheScreen();
  });

  test('in a past month, the card shows the paid amount and no late repeats', async () => {
    const user = userEvent.setup();
    const [december, january] = billDays(5);
    await addExpenses(cash, 2000, bill('Link3'), december, january);
    await addExpense(cash, 2200, localNoon(2026, 2, 5), bill('Link3'));
    const rentDays = [localNoon(2025, 11, 20), localNoon(2025, 12, 20), localNoon(2026, 1, 20)];
    await addExpenses(cash, 25000, bill('Rent'), ...rentDays);
    await confirmSuggested();
    await renderScreen();
    await card('Regular payments, $270.00 a month, 0 of 2 paid · Link3 not seen yet');

    await user.press(screen.getByRole('button', { name: 'Previous month' }));

    expect(await card('Regular payments, $22.00 paid, 1 of 2 paid')).toBeOnTheScreen();
  });

  test('in a past month, a repeat with only some of its parts adds the paid part', async () => {
    const user = userEvent.setup();
    await addExpenses(cash, 15000, bill('Rent'), localNoon(2025, 11, 1), ...billDays(1));
    const restDays = [localNoon(2025, 11, 9), localNoon(2025, 12, 9), localNoon(2026, 1, 9)];
    await addExpenses(cash, 10000, bill('Rent'), ...restDays);
    await confirmSuggested();
    await renderScreen();
    await card('Regular payments, $250.00 a month, 0 of 1 paid · Rent not seen yet');

    await user.press(screen.getByRole('button', { name: 'Previous month' }));

    expect(await card('Regular payments, $150.00 paid, 0 of 1 paid')).toBeOnTheScreen();
  });

  test('with two late repeats, the card counts them', async () => {
    await addExpenses(cash, 1500, bill('Gym'), ...billDays(3));
    await addExpenses(cash, 2000, bill('Link3'), ...billDays(5));
    await confirmSuggested();
    await renderScreen();

    expect(
      await card('Regular payments, $35.00 a month, 0 of 2 paid · 2 not seen yet'),
    ).toBeOnTheScreen();
  });
});
