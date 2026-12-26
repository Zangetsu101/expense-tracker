import { act, screen, userEvent, waitFor } from '@testing-library/react-native';
import type { QueryKey } from '@tanstack/react-query';
import { router } from 'expo-router';
import { archiveAccount, setFavoriteAccount } from '@/lib/accounts';
import { epochDay } from '@/lib/database';
import { getDisplayRate, saveDisplayRate } from '@/lib/display-rate-store';
import { recordValuation } from '@/lib/investments';
import { createPerson } from '@/lib/lending';
import { addTransfer } from '@/lib/transfers';
import {
  addAccounts,
  addExpense,
  addIncome,
  addLending,
  creditCard,
  investment,
  liquid,
  replaceAccounts,
} from '@/test/app-data';
import { localNoon } from '@/test/days';
import { failQueries, holdQueries } from '@/test/expo-sqlite-stand-in';
import { fetchingReads, renderWithQueries } from '@/test/render-with-queries';
import { freshDatabase } from '@/test/fresh-database';
import { reportsReadTables } from '@/test/reports-read-tables';
import { NetWorthScreen } from './index';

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

/** Cash in USD (the favorite) opens with $10.00. Card is a Credit Card that Cash pays. */
beforeEach(async () => {
  jest.useFakeTimers({ now });
  await freshDatabase();
  [cash] = await replaceAccounts(liquid('Cash', '10'));
  [card] = await addAccounts(creditCard('Card', cash));
  await setFavoriteAccount(cash);
  for (const key of Object.keys(mockParams)) delete mockParams[key];
  mockParams.currency = 'USD';
  jest.mocked(router.push).mockReset();
});
afterEach(() => jest.useRealTimers());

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

const march = 'March 2026, 1 Mar – 31 Mar 2026 · in progress';
const february = 'February 2026, 1 Feb – 28 Feb 2026';
const header = (name: string) => screen.findByRole('header', { name });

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
  expect(screen.queryByText('All Accounts in USD')).not.toBeOnTheScreen();
  expect(screen.getByText('−$2.00 since Mar 2025')).toBeOnTheScreen();

  await user.press(screen.getByRole('button', { name: '6M' }));
  expect(screen.getByRole('button', { name: '6M' })).toBeSelected();
  expect(screen.getByText('−$2.00 since Sep 2025')).toBeOnTheScreen();
});

test('the balance of one Account opens on this month, shows the change in the month, and has no waterfall or lending block', async () => {
  const user = userEvent.setup();
  await addNetWorthHistory();
  mockParams.accountId = String(card);
  await renderWithQueries(<NetWorthScreen />);

  expect(await header(march)).toBeOnTheScreen();
  expect(screen.getByText('Card · USD')).toBeOnTheScreen();
  expect(screen.getByText('−$3.00 in March')).toBeOnTheScreen();
  expect(screen.queryByText('Why it moved')).not.toBeOnTheScreen();
  expect(
    screen.getByLabelText('Total at each month end, −$3.00 today, March marked'),
  ).toBeOnTheScreen();

  await user.press(screen.getByRole('button', { name: 'Previous month' }));

  expect(await header(february)).toBeOnTheScreen();
  expect(await screen.findByText('$0.00 in February')).toBeOnTheScreen();
  expect(
    screen.getByLabelText('Total at each month end, −$3.00 today, February marked'),
  ).toBeOnTheScreen();

  await user.press(screen.getByRole('button', { name: '6M' }));
  expect(screen.getByText('−$3.00 since Sep 2025')).toBeOnTheScreen();
  expect(screen.queryByText('People owe you')).not.toBeOnTheScreen();
});

test('the balance of one Account opens on the month from its link, with the balance of that month in the headline and the row', async () => {
  await addNetWorthHistory();
  mockParams.accountId = String(cash);
  mockParams.start = String(epochDay(localNoon(2026, 2, 1)));
  await renderWithQueries(<NetWorthScreen />);

  expect(await header(february)).toBeOnTheScreen();
  expect(screen.getByText('+$5.00 in February')).toBeOnTheScreen();
  expect(screen.getAllByText('$15.00')).toHaveLength(2);
});

const offline = new Error('Database unavailable');

test('a failed first read of a balance shows an error, and Retry reads again', async () => {
  const user = userEvent.setup();
  mockParams.accountId = String(cash);
  const stop = failQueries(offline, { table: 'legs' });
  await renderWithQueries(<NetWorthScreen />);

  expect(await screen.findByText('Could not load Balance.')).toBeOnTheScreen();
  expect(screen.queryByRole('button', { name: 'Previous month' })).not.toBeOnTheScreen();
  stop();
  await user.press(screen.getByRole('button', { name: 'Retry' }));

  expect(await screen.findByText('Cash · USD')).toBeOnTheScreen();
});

test('a failed refresh of a balance keeps the page and shows a line with Retry', async () => {
  const user = userEvent.setup();
  mockParams.accountId = String(cash);
  await renderWithQueries(<NetWorthScreen />);
  expect(await screen.findByText('Cash · USD')).toBeOnTheScreen();

  const stop = failQueries(offline, { table: 'legs' });
  await act(() => addIncome(cash, 100, localNoon(2026, 3, 14)));

  expect(await screen.findByText('Could not refresh Balance.')).toBeOnTheScreen();
  stop();
  await user.press(screen.getByRole('button', { name: 'Retry' }));

  expect(
    await screen.findByLabelText('Total at each month end, $11.00 today, March marked'),
  ).toBeOnTheScreen();
  expect(screen.queryByText('Could not refresh Balance.')).not.toBeOnTheScreen();
});

/** The name of a Reports read, such as `worth` in `['reports', 'worth', ...]`. */
const readName = ([, name]: QueryKey) => name;

test('the page opens on this month, shows why the total moved, and steps back to the first month', async () => {
  const user = userEvent.setup();
  await addNetWorthHistory();
  await renderWithQueries(<NetWorthScreen />);

  expect(await header(march)).toBeOnTheScreen();
  expect(screen.getByRole('button', { name: 'Next month' })).toBeDisabled();
  expect(screen.getByRole('button', { name: 'Previous month' })).toBeEnabled();
  // The Accounts had $15.00 at the end of February and have $8.00 now.
  expect(screen.getByText('−$7.00 in March')).toBeOnTheScreen();
  expect(screen.getByText('Why it moved')).toBeOnTheScreen();
  expect(screen.getByLabelText('From $15.00 to $8.00')).toBeOnTheScreen();
  // The Card spent $3.00, and the $4.00 that Cash lent to Rafi is in Other.
  expect(screen.getByLabelText('You saved, −$3.00')).toBeOnTheScreen();
  expect(screen.getByLabelText('Market, $0.00')).toBeOnTheScreen();
  expect(screen.getByLabelText('Other, −$4.00')).toBeOnTheScreen();
  expect(screen.getByLabelText('Change in March, −$7.00')).toBeOnTheScreen();
  expect(
    screen.getByText('Other is lending, and Transactions that reports leave out.'),
  ).toBeOnTheScreen();
  expect(
    screen.getByLabelText('Total at each month end, $8.00 today, March marked'),
  ).toBeOnTheScreen();
  // The history has less than three full months of spending.
  expect(screen.queryByText(/^Lasts/)).not.toBeOnTheScreen();

  await user.press(screen.getByRole('button', { name: 'Previous month' }));

  // The first Transaction is in February.
  expect(await header(february)).toBeOnTheScreen();
  expect(screen.getByRole('button', { name: 'Previous month' })).toBeDisabled();
  expect(await screen.findByText('+$5.00 in February')).toBeOnTheScreen();
  expect(screen.getByLabelText('From $10.00 to $15.00')).toBeOnTheScreen();
  expect(screen.getByLabelText('You saved, +$5.00')).toBeOnTheScreen();
  expect(screen.queryByLabelText(/^Other,/)).not.toBeOnTheScreen();
  expect(
    screen.getByLabelText('Total at each month end, $8.00 today, February marked'),
  ).toBeOnTheScreen();
});

test('the page opens on the month from its link, and a month before the chart has a note and no mark', async () => {
  const user = userEvent.setup();
  await addNetWorthHistory();
  mockParams.start = String(epochDay(localNoon(2025, 8, 1)));
  await renderWithQueries(<NetWorthScreen />);

  expect(await header('August 2025, 1 Aug – 31 Aug 2025')).toBeOnTheScreen();
  expect(screen.getByText('$0.00 in August')).toBeOnTheScreen();
  expect(screen.queryByText(/is before this chart/)).not.toBeOnTheScreen();

  await user.press(screen.getByRole('button', { name: '6M' }));

  expect(
    screen.getByText('August is before this chart. Pick 1Y or All to see it.'),
  ).toBeOnTheScreen();
  expect(screen.getByLabelText('Total at each month end, $8.00 today')).toBeOnTheScreen();

  await user.press(screen.getByRole('button', { name: 'Next month' }));
  expect(await header('September 2025, 1 Sep – 30 Sep 2025')).toBeOnTheScreen();
  expect(screen.getByRole('button', { name: '6M' })).toBeSelected();
  expect(screen.queryByText(/is before this chart/)).not.toBeOnTheScreen();
});

test('a month before the 1Y chart says to pick All', async () => {
  await addNetWorthHistory();
  mockParams.start = String(epochDay(localNoon(2025, 1, 1)));
  await renderWithQueries(<NetWorthScreen />);

  expect(await header('January 2025, 1 Jan – 31 Jan 2025')).toBeOnTheScreen();
  expect(screen.getByText('January is before this chart. Pick All to see it.')).toBeOnTheScreen();
});

test('a link to a month after today opens on this month', async () => {
  await addNetWorthHistory();
  mockParams.start = String(epochDay(localNoon(2026, 5, 1)));
  await renderWithQueries(<NetWorthScreen />);

  expect(await header(march)).toBeOnTheScreen();
  expect(await screen.findByText('−$7.00 in March')).toBeOnTheScreen();
});

test('a link with a new month on an open page shows that month', async () => {
  await addNetWorthHistory();
  const view = await renderWithQueries(<NetWorthScreen />);
  expect(await screen.findByText('−$7.00 in March')).toBeOnTheScreen();

  mockParams.start = String(epochDay(localNoon(2026, 2, 1)));
  await view.rerender(<NetWorthScreen />);

  expect(await header(february)).toBeOnTheScreen();
  expect(await screen.findByText('+$5.00 in February')).toBeOnTheScreen();
});

const usualDays = [localNoon(2025, 12, 5), localNoon(2026, 1, 5), localNoon(2026, 2, 5)];

test.each([
  { lasts: '2.7 months', income: 700, usual: 300, cardSpent: 0 },
  { lasts: '1 month', income: 2200, usual: 800, cardSpent: 0 },
  { lasts: '0 months', income: 400, usual: 200, cardSpent: 1000 },
])(
  'the Liquid group says that it lasts $lasts of usual spending',
  async ({ lasts, income, usual, cardSpent }) => {
    // Cash spends the usual month on 5 December, 5 January and 5 February, and keeps $8.00.
    await addIncome(cash, income, localNoon(2025, 11, 10));
    for (const day of usualDays) await addExpense(cash, usual, day);
    if (cardSpent) await addExpense(card, cardSpent, localNoon(2026, 3, 10));
    await renderWithQueries(<NetWorthScreen />);

    expect(await screen.findByText(`Lasts ${lasts} of usual spending`)).toBeOnTheScreen();
  },
);

const addTakaUsualMonths = async () => {
  const [taka] = await addAccounts(liquid('Taka', '0', 'BDT'));
  await addIncome(taka, 90000, localNoon(2025, 11, 10));
  // Taka spends ৳200.00 on 5 December, 5 January and 5 February, and keeps ৳300.00.
  for (const day of usualDays) await addExpense(taka, 20000, day);
};

test('a difference of one cent from rounding at the Display Rate is not Other', async () => {
  // At ৳3 for $1, ৳1.00 is $0.33 and ৳2.00 is $0.67.
  const [taka] = await addAccounts(liquid('Taka', '1', 'BDT'));
  await addIncome(taka, 100, localNoon(2026, 3, 2));
  await saveDisplayRate({ base: 'USD', quote: 'BDT', rate: 3 });
  await renderWithQueries(<NetWorthScreen />);

  expect(await screen.findByLabelText('From $10.33 to $10.67')).toBeOnTheScreen();
  expect(screen.getByLabelText('You saved, +$0.33')).toBeOnTheScreen();
  expect(screen.queryByLabelText(/^Other,/)).not.toBeOnTheScreen();
});

test('without a Display Rate, a lending entry of one cent is Other', async () => {
  const rafi = await createPerson('Rafi');
  await addLending({
    personId: rafi.id,
    kind: 'LEND',
    amountMinor: 1,
    date: epochDay(localNoon(2026, 3, 1)),
    accountId: cash,
  });
  await renderWithQueries(<NetWorthScreen />);

  expect(await screen.findByLabelText('Other, −$0.01')).toBeOnTheScreen();
});

test('without a Display Rate, two Currencies have no runway', async () => {
  await addTakaUsualMonths();
  await renderWithQueries(<NetWorthScreen />);

  expect(await screen.findByText('৳0.00 in March')).toBeOnTheScreen();
  expect(screen.queryByText(/^Lasts/)).not.toBeOnTheScreen();
});

test('the runway converts a usual month in the other Currency at the Display Rate', async () => {
  await addTakaUsualMonths();
  await saveDisplayRate({ base: 'USD', quote: 'BDT', rate: 100 });
  await renderWithQueries(<NetWorthScreen />);

  // Cash has $10.00 and Taka has $3.00. The usual month is $2.00.
  expect(await screen.findByText('Lasts 6.5 months of usual spending')).toBeOnTheScreen();
});

test('the market line shows the Valuations of the month, converted at the Display Rate', async () => {
  const user = userEvent.setup();
  await addBreakdown();
  await renderWithQueries(<NetWorthScreen />);
  await user.press(await screen.findByRole('button', { name: 'Previous month' }));

  // On 31 January: Cash $15.00, Wise ৳120.00 ($1.20), Visa −$3.00, Fund $40.00, Old savings $2.00.
  expect(await screen.findByLabelText('From $55.20 to $65.20')).toBeOnTheScreen();
  expect(screen.getByText('+$10.00 in February')).toBeOnTheScreen();
  expect(screen.getByLabelText('Market, +$10.00')).toBeOnTheScreen();
  expect(screen.getByLabelText('You saved, $0.00')).toBeOnTheScreen();
  expect(screen.queryByLabelText(/^Other,/)).not.toBeOnTheScreen();
});

test('without a Display Rate, each Currency has its own change and waterfall', async () => {
  const [taka] = await addAccounts(liquid('Taka', '10', 'BDT'));
  await addIncome(taka, 500, localNoon(2026, 3, 2));
  await renderWithQueries(<NetWorthScreen />);

  expect(await screen.findByText('+৳5.00 in March')).toBeOnTheScreen();
  expect(screen.getByText('$0.00 in March')).toBeOnTheScreen();
  expect(screen.getByLabelText('You saved, +৳5.00')).toBeOnTheScreen();
  expect(screen.getByLabelText('You saved, $0.00')).toBeOnTheScreen();
  expect(screen.getAllByText('Why it moved')).toHaveLength(2);
});

test.each([
  ['spending', 'spending', ['savings', 'trend']],
  ['net worth', 'worth', ['worth']],
  ['Savings', 'savings', ['savings']],
  ['Investments', 'investments', ['investments']],
] as const)(
  'of the reads on the page, only the %s reads use their table',
  async (_, read, names) => {
    await addNetWorthHistory();
    const view = await renderWithQueries(<NetWorthScreen />);
    await screen.findByText('−$7.00 in March');
    const hold = holdQueries(reportsReadTables[read]);
    await act(async () => void view.client.invalidateQueries());
    await waitFor(() => expect(fetchingReads(view.client, readName).sort()).toEqual(names));
    await act(async () => hold.release());
  },
);

describe('loading and errors', () => {
  beforeEach(addNetWorthHistory);

  test('a step keeps the old month dimmed until the new month is ready', async () => {
    const user = userEvent.setup();
    await renderWithQueries(<NetWorthScreen />);
    expect(await screen.findByText('−$7.00 in March')).toBeOnTheScreen();

    const read = holdQueries(reportsReadTables.savings);
    await user.press(screen.getByRole('button', { name: 'Previous month' }));

    expect(await header(february)).toBeOnTheScreen();
    expect(screen.queryByRole('progressbar')).not.toBeOnTheScreen();
    expect(screen.queryByText('−$7.00 in March')).not.toBeOnTheScreen();
    expect(screen.getByText('−$7.00 in March', { includeHiddenElements: true })).toBeOnTheScreen();
    await act(async () => read.release());

    expect(await screen.findByText('+$5.00 in February')).toBeOnTheScreen();
  });

  test('a failed read shows an error under the stepper, and Retry reads again', async () => {
    const user = userEvent.setup();
    const stop = failQueries(offline, reportsReadTables.savings);
    await renderWithQueries(<NetWorthScreen />);

    expect(await screen.findByText('Could not load Net worth.')).toBeOnTheScreen();
    expect(screen.getByRole('button', { name: 'Previous month' })).toBeEnabled();
    stop();
    await user.press(screen.getByRole('button', { name: 'Retry' }));

    expect(await screen.findByText('−$7.00 in March')).toBeOnTheScreen();
  });

  test('a step away from a failed month reads the new month', async () => {
    const user = userEvent.setup();
    const stop = failQueries(offline, reportsReadTables.savings);
    await renderWithQueries(<NetWorthScreen />);
    expect(await screen.findByText('Could not load Net worth.')).toBeOnTheScreen();
    stop();

    await user.press(screen.getByRole('button', { name: 'Previous month' }));

    expect(await screen.findByText('+$5.00 in February')).toBeOnTheScreen();
    expect(screen.queryByText('Could not load Net worth.')).not.toBeOnTheScreen();
  });

  test('a failed refresh keeps the page and shows a line with Retry', async () => {
    const user = userEvent.setup();
    await renderWithQueries(<NetWorthScreen />);
    expect(await screen.findByText('−$7.00 in March')).toBeOnTheScreen();

    const stop = failQueries(offline, reportsReadTables.savings);
    await act(() => addIncome(cash, 100, localNoon(2026, 3, 14)));

    expect(await screen.findByText('Could not refresh Net worth.')).toBeOnTheScreen();
    expect(screen.getByLabelText('You saved, −$3.00')).toBeOnTheScreen();
    stop();
    await user.press(screen.getByRole('button', { name: 'Retry' }));

    expect(await screen.findByLabelText('You saved, −$2.00')).toBeOnTheScreen();
    expect(screen.getByText('−$6.00 in March')).toBeOnTheScreen();
    expect(screen.queryByText('Could not refresh Net worth.')).not.toBeOnTheScreen();
  });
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
  expect(screen.getByText('+$10.00 since Mar 2025 · at today’s Display Rate')).toBeOnTheScreen();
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
    params: { currency: 'BDT', accountId: String(wise), start: '20513' },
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
  expect(screen.getByText('+$50.00 since Mar 2025')).toBeOnTheScreen();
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
  expect(screen.getByText('All Accounts in USD')).toBeOnTheScreen();
  expect(screen.getByText('All Accounts in BDT')).toBeOnTheScreen();
  expect(screen.getByText('$0.00 since Mar 2025')).toBeOnTheScreen();
  expect(screen.getByText('৳0.00 since Mar 2025')).toBeOnTheScreen();
  expect(screen.getByText('$10.00 · ৳10.00')).toBeOnTheScreen();
  await user.press(
    await screen.findByRole('button', { name: 'Set a Display Rate to combine BDT ›' }),
  );
  await user.type(screen.getByLabelText('Rate, USD for one BDT'), '0.0082');
  await user.press(screen.getByRole('button', { name: 'Save' }));

  expect(await screen.findByText('All Accounts, in USD at your Display Rate')).toBeOnTheScreen();
  expect(screen.getByText('$0.00 since Mar 2025 · at today’s Display Rate')).toBeOnTheScreen();
  expect(screen.queryByRole('button', { name: /Set a Display Rate/ })).toBeNull();
  expect(await getDisplayRate()).toEqual({ base: 'BDT', quote: 'USD', rate: 0.0082 });
});

test('Net worth with three Currencies says that it combines two only', async () => {
  await addAccounts(liquid('Taka', '10', 'BDT'), liquid('Euro', '10', 'EUR'));
  await renderWithQueries(<NetWorthScreen />);
  expect(await screen.findByText('Net worth combines two Currencies only.')).toBeOnTheScreen();
  expect(screen.queryByRole('button', { name: /Set a Display Rate/ })).toBeNull();
  // With no Transactions, the stepper cannot go back.
  expect(screen.getByRole('button', { name: 'Previous month' })).toBeDisabled();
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

test('a Display Rate combining foreign-Currency lending notes today’s Display Rate on the chart', async () => {
  await saveDisplayRate({ base: 'USD', quote: 'BDT', rate: 120 });
  const rafi = await createPerson('Rafi');
  await addLending({
    personId: rafi.id,
    kind: 'WRITE_OFF_BORROWED',
    currencyCode: 'BDT',
    amountMinor: 12000,
    date: epochDay(localNoon(2026, 1, 10)),
    confirmOverpayment: true,
  });
  await renderWithQueries(<NetWorthScreen />);
  expect(
    await screen.findByText('$0.00 since Mar 2025 · at today’s Display Rate'),
  ).toBeOnTheScreen();
});
