import { act, screen, userEvent, within } from '@testing-library/react-native';
import { router } from 'expo-router';
import { setFavoriteAccount } from '@/lib/accounts';
import {
  addAccounts,
  addCategory,
  addExpense,
  addExpenses,
  creditCard,
  liquid,
  replaceAccounts,
} from '@/test/app-data';
import { epochDay } from '@/lib/database';
import { localNoon } from '@/test/days';
import { failQueries, holdQueries } from '@/test/expo-sqlite-stand-in';
import { reportsReadTables } from '@/test/reports-read-tables';
import { renderWithQueries } from '@/test/render-with-queries';
import { freshDatabase } from '@/test/fresh-database';
import { savePeriodSetting } from '../home/read-home.ts';
import { PaceScreen } from './index';

jest.mock('expo-sqlite', () => jest.requireActual('@/test/expo-sqlite-stand-in'));
const mockParams: Record<string, string | undefined> = {};
jest.mock('expo-router', () => ({
  Stack: {
    Screen: ({ options }: { options: { headerTitle?: () => React.ReactNode } }) =>
      options.headerTitle?.() ?? null,
  },
  router: { push: jest.fn() },
  useLocalSearchParams: () => mockParams,
}));

/** Sunday 15 March 2026. */
const now = localNoon(2026, 3, 15);
const offline = new Error('Database unavailable');

let cash: number;
let card: number;
let groceries: number;
let coffee: number;

/** Cash in USD (the favorite) opens with $10.00. Card is a Credit Card that Cash pays. */
beforeEach(async () => {
  jest.useFakeTimers({ now });
  await freshDatabase();
  [cash] = await replaceAccounts(liquid('Cash', '10'));
  [card] = await addAccounts(creditCard('Card', cash));
  await setFavoriteAccount(cash);
  const food = await addCategory('Food', 'EXPENSE');
  groceries = await addCategory('Groceries', 'EXPENSE', { parentId: food });
  coffee = await addCategory('Coffee', 'EXPENSE', { parentId: food });
  for (const key of Object.keys(mockParams)) delete mockParams[key];
  mockParams.currency = 'USD';
  jest.mocked(router.push).mockReset();
});
afterEach(() => jest.useRealTimers());

const usualMonths: [number, number][] = [
  [2025, 12],
  [2026, 1],
  [2026, 2],
];

/** $12.00 on the 2nd and $30.00 on the 20th of December to February: a usual month of $42.00. */
async function addUsualMonths() {
  const days = (day: number) => usualMonths.map(([year, month]) => localNoon(year, month, day));
  await addExpenses(cash, 1000, { categoryId: groceries }, ...days(2));
  await addExpenses(cash, 200, { categoryId: coffee }, ...days(2));
  await addExpenses(cash, 3000, { categoryId: groceries }, ...days(20));
}

const renderPace = () => renderWithQueries(<PaceScreen />);

test('the headline is the amount left to stay at a usual month', async () => {
  await addUsualMonths();
  await addExpenses(cash, 1000, { categoryId: groceries }, localNoon(2026, 3, 2));
  await renderPace();

  expect(await screen.findByText('$32.00 left')).toBeOnTheScreen();
  expect(
    screen.getByText('to stay at a usual month ($42.00) · $2.00 below usual by day 15'),
  ).toBeOnTheScreen();
  expect(screen.getByText('━ This month')).toBeOnTheScreen();
  // $10.00 in 15 days is about $20.67 in 31 days.
  expect(screen.getByLabelText('At this pace by 31 Mar, about $20.67')).toBeOnTheScreen();
  expect(screen.getByLabelText('Usual for a month, $42.00')).toBeOnTheScreen();
  expect(
    screen.getByLabelText('Spending by day. $10.00 by day 15, usually $12.00.'),
  ).toBeOnTheScreen();
  // $32.00 is left, and 16 days are left.
  expect(screen.getByLabelText('Left per day to end at usual, $2.00')).toBeOnTheScreen();
});

test('spending that is exactly the usual month leaves nothing', async () => {
  await addUsualMonths();
  await addExpenses(cash, 4200, { categoryId: groceries }, localNoon(2026, 3, 2));
  await renderPace();

  expect(await screen.findByText('$0.00 left')).toBeOnTheScreen();
  expect(screen.getByText('You already spent the usual month.')).toBeOnTheScreen();
});

test('above the usual month, the headline says how much over it the month is', async () => {
  await addUsualMonths();
  await addExpenses(cash, 4600, { categoryId: groceries }, localNoon(2026, 3, 2));
  await renderPace();

  expect(await screen.findByText('$4.00 over')).toBeOnTheScreen();
  expect(
    screen.getByText('the usual month ($42.00) · $34.00 above usual by day 15'),
  ).toBeOnTheScreen();
  expect(screen.getByText('You already spent more than the usual month.')).toBeOnTheScreen();
  expect(
    screen.getByText(
      'Usual is the median of the last 6 months at the same day. It uses 3 months now.',
    ),
  ).toBeOnTheScreen();
});

test('the stepper shows a past month against the usual month, and steps forward again', async () => {
  const user = userEvent.setup();
  await addUsualMonths();
  // February spends $45.00. With November, it has 3 usual months of $40.00, $42.00 and $42.00.
  await addExpenses(cash, 4000, { categoryId: groceries }, localNoon(2025, 11, 5));
  await addExpenses(cash, 300, { categoryId: coffee }, localNoon(2026, 2, 25));
  await renderPace();
  expect(await screen.findByRole('header', { name: /^March 2026,/ })).toBeOnTheScreen();
  expect(screen.getByRole('button', { name: 'Next month' })).toBeDisabled();

  await user.press(screen.getByRole('button', { name: 'Previous month' }));

  expect(await screen.findByRole('header', { name: /^February 2026,/ })).toBeOnTheScreen();
  expect(await screen.findByText('$3.00 above usual')).toBeOnTheScreen();
  expect(screen.getByText('Spent $45.00 · usual month $42.00')).toBeOnTheScreen();
  expect(screen.getByText('All accounts · USD · February 2026')).toBeOnTheScreen();
  expect(screen.getByText('━ February 2026')).toBeOnTheScreen();
  expect(screen.getByLabelText('Spent in February, $45.00')).toBeOnTheScreen();
  expect(screen.getByLabelText('Usual for a month, $42.00')).toBeOnTheScreen();
  expect(screen.queryByText('Left per day to end at usual')).not.toBeOnTheScreen();
  expect(screen.queryByText(/^At this pace/)).not.toBeOnTheScreen();

  await user.press(screen.getByRole('button', { name: 'Next month' }));
  expect(await screen.findByRole('header', { name: /^March 2026,/ })).toBeOnTheScreen();
  expect(await screen.findByText('$42.00 left')).toBeOnTheScreen();
});

test('the stepper stops on the month of the first Transaction', async () => {
  const user = userEvent.setup();
  await addExpenses(cash, 700, { categoryId: groceries }, localNoon(2026, 2, 1));
  await renderPace();
  expect(screen.getByRole('button', { name: 'Previous month' })).toBeEnabled();

  await user.press(await screen.findByRole('button', { name: 'Previous month' }));

  expect(await screen.findByRole('header', { name: /^February 2026,/ })).toBeOnTheScreen();
  expect(screen.getByRole('button', { name: 'Previous month' })).toBeDisabled();
  expect(await screen.findByText('$7.00 spent')).toBeOnTheScreen();
});

test('the stepper can step back to the month that has the first Transaction on its last day', async () => {
  await addExpenses(cash, 700, { categoryId: groceries }, localNoon(2026, 2, 28));
  await renderPace();

  expect(await screen.findByText('$0.00 so far')).toBeOnTheScreen();
  expect(screen.getByRole('button', { name: 'Previous month' })).toBeEnabled();
});

test('a month that starts on day 25 steps by those months', async () => {
  const user = userEvent.setup();
  await savePeriodSetting({ range: 'month', monthStart: 25 });
  await addExpenses(cash, 300, { categoryId: groceries }, localNoon(2026, 2, 24));
  await addExpenses(cash, 700, { categoryId: groceries }, localNoon(2026, 2, 26));
  await renderPace();
  expect(await screen.findByRole('header', { name: /^25 Feb – 24 Mar 2026, / })).toBeOnTheScreen();
  expect(await screen.findByText('$7.00 so far')).toBeOnTheScreen();

  await user.press(screen.getByRole('button', { name: 'Previous month' }));

  expect(await screen.findByRole('header', { name: /^25 Jan – 24 Feb 2026, / })).toBeOnTheScreen();
  expect(await screen.findByText('$3.00 spent')).toBeOnTheScreen();
});

test('a link to a month after today opens on this month', async () => {
  await addUsualMonths();
  mockParams.start = String(epochDay(localNoon(2026, 5, 1)));
  await renderPace();

  expect(await screen.findByRole('header', { name: /^March 2026,/ })).toBeOnTheScreen();
  expect(screen.getByRole('button', { name: 'Next month' })).toBeDisabled();
});

test('with no Transactions, the stepper cannot go back', async () => {
  await renderPace();

  expect(await screen.findByText('Not enough history')).toBeOnTheScreen();
  expect(screen.getByRole('button', { name: 'Previous month' })).toBeDisabled();
  expect(screen.getByRole('button', { name: 'Next month' })).toBeDisabled();
});

test('a link with a Currency that no Account has shows the first Currency', async () => {
  mockParams.currency = 'EUR';
  await addExpenses(cash, 700, { categoryId: groceries }, localNoon(2026, 3, 2));
  await renderPace();

  expect(await screen.findByText('$7.00 so far')).toBeOnTheScreen();
  expect(screen.getByText('All accounts · USD · March 2026 so far')).toBeOnTheScreen();
});

test('the page opens on the month from its link', async () => {
  await addUsualMonths();
  await addExpenses(cash, 4000, { categoryId: groceries }, localNoon(2025, 11, 5));
  await addExpenses(cash, 300, { categoryId: coffee }, localNoon(2026, 2, 25));
  mockParams.start = String(epochDay(localNoon(2026, 2, 1)));
  await renderPace();

  expect(await screen.findByRole('header', { name: /^February 2026,/ })).toBeOnTheScreen();
  expect(await screen.findByText('$3.00 above usual')).toBeOnTheScreen();
});

test('from a week link, the stepper moves by weeks from Saturday, and the allowance is for the week', async () => {
  const user = userEvent.setup();
  mockParams.kind = 'week';
  // $10.00 on the Saturday of each of the 4 weeks before the week of Sunday 15 March.
  await addExpenses(
    cash,
    1000,
    { categoryId: groceries },
    ...[14, 21, 28].map((date) => localNoon(2026, 2, date)),
    localNoon(2026, 3, 7),
  );
  await addExpenses(cash, 400, { categoryId: groceries }, localNoon(2026, 3, 14));
  await renderPace();

  expect(
    await screen.findByRole('header', { name: 'This week, 14 Mar – 20 Mar · in progress' }),
  ).toBeOnTheScreen();
  expect(await screen.findByText('$6.00 left')).toBeOnTheScreen();
  expect(
    screen.getByText('to stay at a usual week ($10.00) · $6.00 below usual by day 2'),
  ).toBeOnTheScreen();
  expect(screen.getByText('All accounts · USD · this week so far')).toBeOnTheScreen();
  expect(screen.getByRole('button', { name: 'Next week' })).toBeDisabled();

  await user.press(screen.getByRole('button', { name: 'Previous week' }));

  expect(
    await screen.findByRole('header', { name: '7 Mar – 13 Mar, Saturday to Friday' }),
  ).toBeOnTheScreen();
  expect(await screen.findByText('Same as usual')).toBeOnTheScreen();
  expect(screen.getByText('Spent $10.00 · usual week $10.00')).toBeOnTheScreen();
  expect(screen.getByText('All accounts · USD · 7 Mar – 13 Mar')).toBeOnTheScreen();
  expect(screen.getByLabelText('Spent in the week, $10.00')).toBeOnTheScreen();

  for (const week of ['28 Feb – 6 Mar', '21 Feb – 27 Feb', '14 Feb – 20 Feb']) {
    await user.press(screen.getByRole('button', { name: 'Previous week' }));
    expect(
      await screen.findByRole('header', { name: `${week}, Saturday to Friday` }),
    ).toBeOnTheScreen();
  }
  expect(screen.getByRole('button', { name: 'Previous week' })).toBeDisabled();

  await user.press(screen.getByRole('button', { name: 'Next week' }));
  expect(
    await screen.findByRole('header', { name: '21 Feb – 27 Feb, Saturday to Friday' }),
  ).toBeOnTheScreen();
});

test('on the last day of the week, the card says so', async () => {
  mockParams.kind = 'week';
  // Friday 20 March 2026 is the last day of the week that started on Saturday 14 March.
  jest.setSystemTime(localNoon(2026, 3, 20));
  await addExpenses(
    cash,
    1000,
    { categoryId: groceries },
    ...[21, 28].map((date) => localNoon(2026, 2, date)),
    localNoon(2026, 3, 7),
  );
  await addExpenses(cash, 400, { categoryId: groceries }, localNoon(2026, 3, 14));
  await renderPace();

  expect(await screen.findByText('$6.00 left')).toBeOnTheScreen();
  expect(screen.getByText('Today is the last day of the week.')).toBeOnTheScreen();
});

test('on the last day of the week, the card says so even above the usual week', async () => {
  mockParams.kind = 'week';
  jest.setSystemTime(localNoon(2026, 3, 20));
  await addExpenses(
    cash,
    1000,
    { categoryId: groceries },
    ...[21, 28].map((date) => localNoon(2026, 2, date)),
    localNoon(2026, 3, 7),
  );
  await addExpenses(cash, 1500, { categoryId: groceries }, localNoon(2026, 3, 14));
  await renderPace();

  expect(await screen.findByText('$5.00 over')).toBeOnTheScreen();
  expect(screen.getByText('Today is the last day of the week.')).toBeOnTheScreen();
});

async function chooseAccount(user: ReturnType<typeof userEvent.setup>, name: string) {
  await user.press(screen.getByRole('button', { name: 'All accounts, choose account' }));
  await user.press(screen.getByRole('button', { name }));
}

test('the account picker in the title limits Pace to one Account', async () => {
  const user = userEvent.setup();
  await addUsualMonths();
  await addExpenses(cash, 1000, { categoryId: groceries }, localNoon(2026, 3, 2));
  await addExpense(card, 5000, localNoon(2026, 3, 3), { categoryId: groceries });
  await renderPace();
  expect(await screen.findByText('$18.00 over')).toBeOnTheScreen();

  await chooseAccount(user, 'Cash');

  expect(await screen.findByText('$32.00 left')).toBeOnTheScreen();
  expect(screen.getByText('Cash · USD · March 2026 so far')).toBeOnTheScreen();
  expect(screen.getByRole('button', { name: 'Cash, choose account' })).toBeOnTheScreen();
});

test('while a new Account loads, the dimmed page keeps the name of the old scope', async () => {
  const user = userEvent.setup();
  await addUsualMonths();
  await renderPace();
  expect(await screen.findByText('All accounts · USD · March 2026 so far')).toBeOnTheScreen();

  const read = holdQueries(reportsReadTables.spending);
  await chooseAccount(user, 'Cash');

  expect(await screen.findByRole('button', { name: 'Cash, choose account' })).toBeOnTheScreen();
  expect(
    screen.getByText('All accounts · USD · March 2026 so far', { includeHiddenElements: true }),
  ).toBeOnTheScreen();
  expect(
    screen.queryByText('Cash · USD · March 2026 so far', { includeHiddenElements: true }),
  ).not.toBeOnTheScreen();
  await act(async () => read.release());

  expect(await screen.findByText('Cash · USD · March 2026 so far')).toBeOnTheScreen();
});

test('the page keeps the Account from its link, and a short history says what is missing', async () => {
  mockParams.accountId = String(cash);
  await addExpenses(cash, 700, { categoryId: groceries }, localNoon(2026, 3, 2));
  await addExpense(card, 900, localNoon(2026, 3, 2), { categoryId: groceries });
  await renderPace();

  expect(await screen.findByText('Not enough history')).toBeOnTheScreen();
  expect(screen.getByRole('button', { name: 'Cash, choose account' })).toBeOnTheScreen();
  expect(screen.getByText('$7.00 so far')).toBeOnTheScreen();
  expect(screen.getByText(/Needs 3 full months · 3 more\./)).toBeOnTheScreen();
});

test('with All accounts in two Currencies, a switch shows the other Currency', async () => {
  const user = userEvent.setup();
  const [bank] = await addAccounts(liquid('Bank', '0', 'EUR'));
  await addExpenses(cash, 700, { categoryId: groceries }, localNoon(2026, 3, 2));
  await addExpense(bank, 200, localNoon(2026, 3, 4), { categoryId: groceries });
  await renderPace();
  expect(await screen.findByText('$7.00 so far')).toBeOnTheScreen();

  await user.press(screen.getByRole('radio', { name: 'Show EUR' }));

  expect(await screen.findByText('€2.00 so far')).toBeOnTheScreen();
  expect(screen.getByText('All accounts · EUR · March 2026 so far')).toBeOnTheScreen();

  await chooseAccount(user, 'Cash');
  expect(await screen.findByText('$7.00 so far')).toBeOnTheScreen();
  expect(screen.queryByRole('radio', { name: 'Show EUR' })).not.toBeOnTheScreen();
});

describe('loading', () => {
  beforeEach(async () => {
    await addUsualMonths();
    await addExpenses(cash, 4000, { categoryId: groceries }, localNoon(2025, 11, 5));
    await addExpenses(cash, 1000, { categoryId: groceries }, localNoon(2026, 3, 2));
  });

  test('the first load shows a skeleton, then the page', async () => {
    const read = holdQueries();
    await renderPace();
    expect(screen.getByRole('progressbar', { name: 'Loading' })).toBeOnTheScreen();
    await act(async () => read.release());

    expect(await screen.findByText('$32.00 left')).toBeOnTheScreen();
  });

  test('a step keeps the old month dimmed with a spinner until the new month is ready', async () => {
    const user = userEvent.setup();
    await renderPace();
    expect(await screen.findByText('$32.00 left')).toBeOnTheScreen();

    const read = holdQueries(reportsReadTables.spending);
    await user.press(screen.getByRole('button', { name: 'Previous month' }));

    const header = await screen.findByRole('header', { name: /^February 2026,/ });
    expect(within(header).getByLabelText('Loading')).toBeOnTheScreen();
    expect(screen.queryByRole('progressbar')).not.toBeOnTheScreen();
    expect(screen.queryByText('$32.00 left')).not.toBeOnTheScreen();
    expect(screen.getByText('$32.00 left', { includeHiddenElements: true })).toBeOnTheScreen();
    await act(async () => read.release());

    expect(await screen.findByText('Same as usual')).toBeOnTheScreen();
    expect(screen.queryByLabelText('Loading')).not.toBeOnTheScreen();
  });

  test('a failed read shows an error under the stepper, and Retry reads again', async () => {
    const user = userEvent.setup();
    const stop = failQueries(offline, reportsReadTables.spending);
    await renderPace();

    expect(await screen.findByText('Could not load Pace.')).toBeOnTheScreen();
    expect(screen.getByRole('button', { name: 'All accounts, choose account' })).toBeEnabled();
    expect(screen.getByRole('button', { name: 'Previous month' })).toBeEnabled();
    stop();
    await user.press(screen.getByRole('button', { name: 'Retry' }));

    expect(await screen.findByText('$32.00 left')).toBeOnTheScreen();
  });

  test('a failed first read of accounts shows an error, and Retry reads again', async () => {
    const user = userEvent.setup();
    const read = holdQueries({ table: 'accounts' });
    await renderPace();
    await act(async () => read.fail(offline));

    expect(await screen.findByText('Could not load Pace.')).toBeOnTheScreen();
    expect(screen.queryByRole('button', { name: 'Previous month' })).not.toBeOnTheScreen();
    await user.press(screen.getByRole('button', { name: 'Retry' }));

    expect(await screen.findByText('$32.00 left')).toBeOnTheScreen();
  });

  test('a step away from a failed month reads the new month', async () => {
    const user = userEvent.setup();
    const stop = failQueries(offline, reportsReadTables.spending);
    await renderPace();
    expect(await screen.findByText('Could not load Pace.')).toBeOnTheScreen();
    stop();

    await user.press(screen.getByRole('button', { name: 'Previous month' }));

    expect(await screen.findByText('Same as usual')).toBeOnTheScreen();
  });

  test('a new Account after a failed read reads again', async () => {
    const user = userEvent.setup();
    const stop = failQueries(offline, reportsReadTables.spending);
    await renderPace();
    expect(await screen.findByText('Could not load Pace.')).toBeOnTheScreen();
    stop();

    await chooseAccount(user, 'Cash');

    expect(await screen.findByText('Cash · USD · March 2026 so far')).toBeOnTheScreen();
    expect(screen.queryByText('Could not load Pace.')).not.toBeOnTheScreen();
  });

  test('a failed refresh keeps the page and shows a line with Retry', async () => {
    const user = userEvent.setup();
    await renderPace();
    expect(await screen.findByText('$32.00 left')).toBeOnTheScreen();

    const stop = failQueries(offline, reportsReadTables.spending);
    await act(() => addExpenses(cash, 1000, { categoryId: groceries }, localNoon(2026, 3, 14)));

    expect(await screen.findByText('Could not refresh Pace.')).toBeOnTheScreen();
    expect(screen.getByText('$32.00 left')).toBeOnTheScreen();
    stop();
    await user.press(screen.getByRole('button', { name: 'Retry' }));

    expect(await screen.findByText('$22.00 left')).toBeOnTheScreen();
    expect(screen.queryByText('Could not refresh Pace.')).not.toBeOnTheScreen();
  });
});

test('new route params on an open page start again from the new period and Account', async () => {
  const user = userEvent.setup();
  await addUsualMonths();
  await addExpenses(cash, 4000, { categoryId: groceries }, localNoon(2025, 11, 5));
  const view = await renderPace();
  await user.press(await screen.findByRole('button', { name: 'Previous month' }));
  expect(await screen.findByRole('header', { name: /^February 2026,/ })).toBeOnTheScreen();

  mockParams.kind = 'week';
  mockParams.accountId = String(cash);
  await view.rerender(<PaceScreen />);

  expect(
    await screen.findByRole('header', { name: 'This week, 14 Mar – 20 Mar · in progress' }),
  ).toBeOnTheScreen();
  expect(screen.getByRole('button', { name: 'Cash, choose account' })).toBeOnTheScreen();
});

test('a link with a new month on an open page shows that month', async () => {
  mockParams.start = String(epochDay(localNoon(2026, 2, 1)));
  await addExpenses(cash, 700, { categoryId: groceries }, localNoon(2025, 12, 2));
  const view = await renderPace();
  expect(await screen.findByRole('header', { name: /^February 2026,/ })).toBeOnTheScreen();

  mockParams.start = String(epochDay(localNoon(2026, 1, 1)));
  await view.rerender(<PaceScreen />);

  expect(await screen.findByRole('header', { name: /^January 2026,/ })).toBeOnTheScreen();
});

test('a link with a new Currency on an open page shows that Currency', async () => {
  const [bank] = await addAccounts(liquid('Bank', '0', 'EUR'));
  await addExpense(bank, 200, localNoon(2026, 3, 4), { categoryId: groceries });
  const view = await renderPace();
  expect(await screen.findByText('All accounts · USD · March 2026 so far')).toBeOnTheScreen();

  mockParams.currency = 'EUR';
  await view.rerender(<PaceScreen />);

  expect(await screen.findByText('€2.00 so far')).toBeOnTheScreen();
});

test('a week link with less than 3 full weeks says what is missing', async () => {
  mockParams.kind = 'week';
  await addExpenses(cash, 700, { categoryId: groceries }, localNoon(2026, 3, 7));
  await renderPace();

  expect(await screen.findByText('Not enough history')).toBeOnTheScreen();
  expect(screen.getByText('$0.00 so far')).toBeOnTheScreen();
  expect(screen.getByText(/Needs 3 full weeks · 2 more\./)).toBeOnTheScreen();
});

test('the account picker can open the Accounts screen to add an Account', async () => {
  const user = userEvent.setup();
  await renderPace();

  await user.press(await screen.findByRole('button', { name: 'All accounts, choose account' }));
  await user.press(screen.getByRole('button', { name: 'Add account' }));

  expect(router.push).toHaveBeenLastCalledWith('/accounts');
  expect(screen.queryByRole('button', { name: 'Add account' })).not.toBeOnTheScreen();
});
