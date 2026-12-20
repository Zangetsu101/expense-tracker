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
  addExpense,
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
