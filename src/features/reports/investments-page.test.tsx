import { act, screen, userEvent } from '@testing-library/react-native';
import { setFavoriteAccount } from '@/lib/accounts';
import { epochDay } from '@/lib/database';
import { recordValuation } from '@/lib/investments';
import {
  addAccounts,
  addCategory,
  addExpense,
  addIncome,
  investment,
  liquid,
  moveMoney,
  replaceAccounts,
} from '@/test/app-data';
import { localNoon } from '@/test/days';
import { failQueries } from '@/test/expo-sqlite-stand-in';
import { freshDatabase } from '@/test/fresh-database';
import { renderWithQueries } from '@/test/render-with-queries';
import { reportsReadTables } from '@/test/reports-read-tables';
import { savePeriodSetting } from '../home/read-home.ts';
import { InvestmentsScreen } from './index';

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
let fund: number;
let bonds: number;

/** Cash in USD (the favorite) opens with $1,000.00. */
beforeEach(async () => {
  jest.useFakeTimers({ now });
  await freshDatabase();
  [cash] = await replaceAccounts(liquid('Cash', '1000'));
  await setFavoriteAccount(cash);
  for (const key of Object.keys(mockParams)) delete mockParams[key];
  mockParams.currency = 'USD';
});
afterEach(() => jest.useRealTimers());

/**
 * Fund and Bonds are Investments in USD.
 * - January: $200.00 into Fund.
 * - February: $100.00 into Fund, and the market takes Fund to $330.00. An Expense of $20.00.
 * - March: $50.00 into Bonds, the market takes Fund to $310.00, and Fund pays a Dividend of
 *   $6.00. Income of $500.00 and an Expense of $40.00.
 */
async function addInvestmentHistory() {
  [fund, bonds] = await addAccounts(investment('Fund'), investment('Bonds'));
  const groceries = await addCategory('Groceries', 'EXPENSE');
  await moveMoney(cash, fund, 20000, localNoon(2026, 1, 10));
  await moveMoney(cash, fund, 10000, localNoon(2026, 2, 10));
  await recordValuation(fund, 33000, epochDay(localNoon(2026, 2, 20)));
  await addExpense(cash, 2000, localNoon(2026, 2, 3), { categoryId: groceries });
  await addIncome(cash, 50000, localNoon(2026, 3, 1));
  await addExpense(cash, 4000, localNoon(2026, 3, 2), { categoryId: groceries });
  await moveMoney(cash, bonds, 5000, localNoon(2026, 3, 3));
  await recordValuation(fund, 31000, epochDay(localNoon(2026, 3, 5)));
  await addIncome(cash, 600, localNoon(2026, 3, 6), { investmentAccountId: fund });
}

const renderInvestments = () => renderWithQueries(<InvestmentsScreen />);
const month = (name: string) => screen.findByRole('header', { name: new RegExp(`^${name},`) });

test('Investments opens on this month with the value, where it came from, each month and each Investment', async () => {
  await addInvestmentHistory();
  await renderInvestments();

  expect(await month('March 2026')).toBeOnTheScreen();
  expect(screen.queryByRole('button', { name: /choose account/ })).not.toBeOnTheScreen();
  expect(await screen.findByText('Value of all Investments in USD')).toBeOnTheScreen();
  expect(screen.getByText('$360.00')).toBeOnTheScreen();
  expect(screen.getByText('Total return +$16.00 · +4.6% on $350.00 put in')).toBeOnTheScreen();

  expect(screen.getByLabelText('You put in, $350.00')).toBeOnTheScreen();
  expect(screen.getByLabelText('Market, +$10.00')).toBeOnTheScreen();
  expect(
    screen.getByText(
      'Dividends +$6.00 went to your Liquid Accounts, so they are not in the value.',
    ),
  ).toBeOnTheScreen();

  expect(
    screen.getByText('March: you put in $50.00 (10% of Income). The market took away $20.00.'),
  ).toBeOnTheScreen();
  // Dividends of $6.00 against Expense of $60.00 in the 12 months.
  expect(screen.getByLabelText('Passive income, 10% of spending')).toBeOnTheScreen();

  expect(
    screen.getByLabelText('Fund, $310.00, Put in $300.00, return +$16.00 · +5.3%'),
  ).toBeOnTheScreen();
  expect(
    screen.getByLabelText('Bonds, $50.00, Put in $50.00, return $0.00 · 0.0%'),
  ).toBeOnTheScreen();
});

test('a past month shows the Investments at the end of that month', async () => {
  const user = userEvent.setup();
  await addInvestmentHistory();
  await renderInvestments();
  await screen.findByText('Value of all Investments in USD');
  await user.press(screen.getByRole('button', { name: 'Previous month' }));

  expect(await month('February 2026')).toBeOnTheScreen();
  expect(
    await screen.findByText('Value of all Investments in USD at the end of February'),
  ).toBeOnTheScreen();
  expect(screen.getByText('Total return +$30.00 · +10.0% on $300.00 put in')).toBeOnTheScreen();
  // February has no Income, so the note has no share of Income.
  expect(
    screen.getByText('February: you put in $100.00. The market added $30.00.'),
  ).toBeOnTheScreen();
  expect(
    screen.getByLabelText('Fund, $330.00, Put in $300.00, return +$30.00 · +10.0%'),
  ).toBeOnTheScreen();
  // February has no Dividend.
  expect(screen.queryByText(/went to your Liquid Accounts/)).not.toBeOnTheScreen();
  expect(screen.queryByText(/^Dividends in other Currencies/)).not.toBeOnTheScreen();
  // Bonds had no money in it yet.
  expect(screen.queryByLabelText(/^Bonds, /)).not.toBeOnTheScreen();
  expect(screen.getByRole('button', { name: 'Next month' })).toBeEnabled();
});

test('the page opens on the month of its link', async () => {
  await addInvestmentHistory();
  mockParams.start = String(epochDay(localNoon(2026, 1, 1)));
  await renderInvestments();

  expect(await month('January 2026')).toBeOnTheScreen();
  expect(
    await screen.findByText('January: you put in $200.00. The market did not change the value.'),
  ).toBeOnTheScreen();
  expect(screen.getByRole('button', { name: 'Previous month' })).toBeDisabled();
});

test('a link with an Account still shows all Investments, and no account picker', async () => {
  await addInvestmentHistory();
  mockParams.accountId = String(cash);
  await renderInvestments();

  expect(
    await screen.findByText('Total return +$16.00 · +4.6% on $350.00 put in'),
  ).toBeOnTheScreen();
  expect(screen.getByLabelText(/^Fund, \$310\.00, /)).toBeOnTheScreen();
  expect(screen.getByLabelText(/^Bonds, \$50\.00, /)).toBeOnTheScreen();
  expect(screen.queryByRole('button', { name: /choose account/ })).not.toBeOnTheScreen();
});

test('a Dividend in another Currency is not counted, and that Currency gets no switch', async () => {
  await addInvestmentHistory();
  const [bank] = await addAccounts(liquid('Bank', '0', 'EUR'));
  await addIncome(bank, 300, localNoon(2026, 3, 7), { investmentAccountId: fund });
  // Income and Expense in EUR do not change the shares in USD.
  await addIncome(bank, 90000, localNoon(2026, 3, 8));
  await addExpense(bank, 50000, localNoon(2026, 3, 9));
  await renderInvestments();

  expect(
    await screen.findByText('This value does not count Dividends in other Currencies: €3.00.'),
  ).toBeOnTheScreen();
  expect(screen.getByText('Total return +$16.00 · +4.6% on $350.00 put in')).toBeOnTheScreen();
  expect(screen.queryByRole('radio', { name: 'Show EUR' })).not.toBeOnTheScreen();
  expect(screen.getByLabelText('Passive income, 10% of spending')).toBeOnTheScreen();
  expect(
    screen.getByText('March: you put in $50.00 (10% of Income). The market took away $20.00.'),
  ).toBeOnTheScreen();
});

test('Passive income counts every Dividend in the Currency in the last 12 months', async () => {
  await addInvestmentHistory();
  const [euroFund] = await addAccounts(investment('Euro fund', '80', 'EUR'));
  // A Euro fund pays $4.00 into Cash in March. The Dividend counts in USD.
  await addIncome(cash, 400, localNoon(2026, 3, 7), { investmentAccountId: euroFund });
  // April 2025 is the first of the 12 months. March 2025 is before them.
  await addIncome(cash, 1000, localNoon(2025, 4, 2), { investmentAccountId: fund });
  await addExpense(cash, 4000, localNoon(2025, 4, 3));
  await addIncome(cash, 10000, localNoon(2025, 3, 2), { investmentAccountId: fund });
  await addExpense(cash, 10000, localNoon(2025, 3, 3));
  await renderInvestments();

  // Dividends of $6.00, $4.00 and $10.00 against Expense of $20.00, $40.00 and $40.00.
  expect(await screen.findByLabelText('Passive income, 20% of spending')).toBeOnTheScreen();
});

test('a loss shows a return below zero', async () => {
  await addInvestmentHistory();
  await recordValuation(bonds, 4000, epochDay(localNoon(2026, 3, 10)));
  await renderInvestments();

  expect(
    await screen.findByLabelText('Bonds, $40.00, Put in $50.00, return −$10.00 · −20.0%'),
  ).toBeOnTheScreen();
  expect(screen.getByLabelText('Market, $0.00')).toBeOnTheScreen();
});

test('with no Expense in the 12 months, Passive income says so', async () => {
  const [onlyFund] = await addAccounts(investment('Fund'));
  await moveMoney(cash, onlyFund, 10000, localNoon(2026, 3, 2));
  await renderInvestments();

  expect(await screen.findByLabelText('Passive income, No Expense')).toBeOnTheScreen();
});

test('a month that starts on another day counts the changes from its first day to its last day', async () => {
  // 24 February is the last day of the month before. 25 February is the first day of this month.
  const user = userEvent.setup();
  await savePeriodSetting({ range: 'month', monthStart: 25 });
  const [onlyFund] = await addAccounts(investment('Fund'));
  await moveMoney(cash, onlyFund, 1000, localNoon(2026, 2, 24));
  await moveMoney(cash, onlyFund, 2000, localNoon(2026, 2, 25));
  await renderInvestments();

  expect(
    await screen.findByText(
      '25 Feb – 24 Mar: you put in $20.00. The market did not change the value.',
    ),
  ).toBeOnTheScreen();
  await user.press(screen.getByRole('button', { name: 'Previous month' }));
  expect(
    await screen.findByText(
      '25 Jan – 24 Feb: you put in $10.00. The market did not change the value.',
    ),
  ).toBeOnTheScreen();
});

test('with no Investment Account, the page says that there is no money in Investments', async () => {
  await renderInvestments();

  expect(await screen.findByText('No money in Investments on 15 Mar.')).toBeOnTheScreen();
  expect(screen.queryByText(/^Value of all Investments/)).not.toBeOnTheScreen();
});

test('an Investment with no money yet shows the same note, and a failed refresh shows the line with Retry', async () => {
  const user = userEvent.setup();
  const [onlyFund] = await addAccounts(investment('Fund'));
  await renderInvestments();
  expect(await screen.findByText('No money in Investments on 15 Mar.')).toBeOnTheScreen();

  const stop = failQueries(offline, reportsReadTables.investments);
  await act(() => moveMoney(cash, onlyFund, 1000, localNoon(2026, 3, 14)));
  expect(await screen.findByText('Could not refresh Investments.')).toBeOnTheScreen();
  stop();
  await user.press(screen.getByRole('button', { name: 'Retry' }));

  expect(
    await screen.findByLabelText('Fund, $10.00, Put in $10.00, return $0.00 · 0.0%'),
  ).toBeOnTheScreen();
});

test('money taken out of an Investment shows below zero, and the return has no percent', async () => {
  const [onlyFund] = await addAccounts(investment('Fund'));
  await moveMoney(cash, onlyFund, 10000, localNoon(2026, 2, 10));
  await recordValuation(onlyFund, 15000, epochDay(localNoon(2026, 2, 20)));
  await moveMoney(onlyFund, cash, 12000, localNoon(2026, 3, 3));
  await renderInvestments();

  expect(await screen.findByText('Total return +$50.00')).toBeOnTheScreen();
  expect(screen.getByLabelText('You put in, −$20.00')).toBeOnTheScreen();
  expect(
    screen.getByText('March: you took out $120.00. The market did not change the value.'),
  ).toBeOnTheScreen();
});

test('with Investments in two Currencies, a switch shows the other Currency', async () => {
  const user = userEvent.setup();
  await addInvestmentHistory();
  await addAccounts(investment('Euro fund', '80', 'EUR'));
  await renderInvestments();
  expect(await screen.findByText('$360.00')).toBeOnTheScreen();

  await user.press(screen.getByRole('radio', { name: 'Show EUR' }));

  expect(await screen.findByText('Value of all Investments in EUR')).toBeOnTheScreen();
  expect(screen.getByText('Total return €0.00 · 0.0% on €80.00 put in')).toBeOnTheScreen();
  expect(
    screen.getByLabelText('Euro fund, €80.00, Put in €80.00, return €0.00 · 0.0%'),
  ).toBeOnTheScreen();
});

test('a failed read shows an error under the stepper, and Retry reads again', async () => {
  const user = userEvent.setup();
  await addInvestmentHistory();
  const stop = failQueries(offline, reportsReadTables.investments);
  await renderInvestments();

  expect(await screen.findByText('Could not load Investments.')).toBeOnTheScreen();
  expect(screen.getByRole('button', { name: 'Previous month' })).toBeEnabled();
  stop();
  await user.press(screen.getByRole('button', { name: 'Retry' }));

  expect(await screen.findByText('$360.00')).toBeOnTheScreen();
});

test('a failed refresh of Income and spending also shows the line with Retry', async () => {
  const user = userEvent.setup();
  await addInvestmentHistory();
  await renderInvestments();
  expect(await screen.findByLabelText('Passive income, 10% of spending')).toBeOnTheScreen();

  const stop = failQueries(offline, reportsReadTables.savings);
  await act(() => addExpense(cash, 6000, localNoon(2026, 3, 14)));

  expect(await screen.findByText('Could not refresh Investments.')).toBeOnTheScreen();
  expect(screen.getByLabelText('Passive income, 10% of spending')).toBeOnTheScreen();
  stop();
  await user.press(screen.getByRole('button', { name: 'Retry' }));

  expect(await screen.findByLabelText('Passive income, 5% of spending')).toBeOnTheScreen();
});

test('a failed refresh keeps the page and shows a line with Retry', async () => {
  const user = userEvent.setup();
  await addInvestmentHistory();
  await renderInvestments();
  expect(await screen.findByText('$360.00')).toBeOnTheScreen();

  const stop = failQueries(offline, reportsReadTables.investments);
  await act(() => moveMoney(cash, bonds, 1000, localNoon(2026, 3, 14)));

  expect(await screen.findByText('Could not refresh Investments.')).toBeOnTheScreen();
  expect(screen.getByText('$360.00')).toBeOnTheScreen();
  stop();
  await user.press(screen.getByRole('button', { name: 'Retry' }));

  expect(await screen.findByText('$370.00')).toBeOnTheScreen();
});
