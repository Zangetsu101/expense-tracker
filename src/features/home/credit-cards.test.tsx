import { act, screen, userEvent, within, waitFor } from '@testing-library/react-native';
import { router } from 'expo-router';
import { setFavoriteAccount } from '@/lib/accounts';
import { saveDisplayRate } from '@/lib/display-rate-store';
import { QueryTimeContext } from '@/lib/query-time';
import { addTransfer } from '@/lib/transfers';
import { addAccounts, addExpense, creditCard, liquid, replaceAccounts } from '@/test/app-data';
import {
  failCommits,
  failQueries,
  holdQueries,
  resetQueryFaults,
} from '@/test/expo-sqlite-stand-in';
import { freshDatabase } from '@/test/fresh-database';
import { renderWithQueries } from '@/test/render-with-queries';
import HomeScreen from './screen';

jest.mock('expo-sqlite', () => jest.requireActual('@/test/expo-sqlite-stand-in'));
jest.mock('expo-router', () => ({
  router: { push: jest.fn() },
  Stack: {
    Screen: ({ options }: { options: { headerTitle?: () => React.ReactNode } }) => (
      <>{options.headerTitle?.()}</>
    ),
  },
  useIsFocused: () => true,
  useFocusEffect: () => {},
}));
jest.mock('@/lib/drive-backup-adapter', () => ({
  driveBackups: { status: async () => ({ status: 'disconnected' }) },
}));
jest.mock('@/lib/backup-background-task', () => ({ subscribeBackupSchedule: () => () => {} }));

/** Today in each test: after the 24 Oct statement and the 9 Nov due day of the cards. */
const now = new Date(2026, 10, 14, 12);
/** A day after the 24 Oct statement. */
const afterStatement = new Date(2026, 10, 1, 12);
/** A day before the 24 Oct statement. */
const beforeStatement = new Date(2026, 9, 10, 12);
/** Statement day 24 and due day 9, in BDT. */
const billed = { statementDay: 24, dueDay: 9, currencyCode: 'BDT' };

beforeEach(async () => {
  jest.useFakeTimers({ now });
  await freshDatabase();
});
afterEach(() => jest.useRealTimers());

/** Replaces the Accounts with Bank, the favorite, which holds ৳300.00 after it pays `paidMinor`. */
async function addBank(paidMinor = 0) {
  const [bank] = await replaceAccounts(liquid('Bank', String(300 + paidMinor / 100), 'BDT'));
  await setFavoriteAccount(bank);
  return bank;
}

const pay = (fromAccountId: number, toAccountId: number, amountMinor: number) =>
  addTransfer({ fromAccountId, toAccountId, amountMinor, note: null, date: afterStatement });

/** What `addVisa` pays to Visa after its statement. */
const visaPayment = 2000;

/**
 * Adds Visa, paid from `parent`. Its statement owed ৳90.00. After the statement, `parent` paid
 * ৳20.00 and Visa spent ৳40.00. So the Bill is ৳70.00, overdue, and ৳110.00 is owed.
 */
async function addVisa(parent: number | null, payer = parent) {
  const [visa] = await addAccounts(creditCard('Visa', parent, '-90', billed));
  if (payer !== null) await pay(payer, visa, visaPayment);
  await addExpense(visa, 4000, afterStatement);
  return visa;
}

/** Adds a card with no statement yet, which spent 12.00 after the 24 Oct statement. */
async function addNewCard(name: string, parent: number | null, currencyCode = 'BDT') {
  const [card] = await addAccounts(creditCard(name, parent, '0', { ...billed, currencyCode }));
  await addExpense(card, 1200, afterStatement);
  return card;
}

async function renderHome() {
  await renderWithQueries(
    <QueryTimeContext value={now}>
      <HomeScreen />
    </QueryTimeContext>,
  );
}

test('the card shows all owed, the Bill left after a part payment, and spending not billed yet', async () => {
  const user = userEvent.setup({ advanceTimers: jest.advanceTimersByTime });
  const bank = await addBank(visaPayment);
  const visa = await addVisa(bank);
  await renderHome();
  const card = await screen.findByLabelText('Visa');
  expect(within(card).getByText('Owed now')).toBeOnTheScreen();
  expect(within(card).getByLabelText('৳110.00')).toBeOnTheScreen();
  expect(within(card).getByText('Bill 24 Oct')).toBeOnTheScreen();
  expect(within(card).getByText('৳70.00')).toBeOnTheScreen();
  expect(within(card).getByText('Overdue since 9 Nov · ৳20.00 paid of ৳90.00')).toBeOnTheScreen();
  expect(within(card).getByText('Not billed yet')).toBeOnTheScreen();
  expect(within(card).getByText('৳40.00')).toBeOnTheScreen();
  expect(within(card).getByText('Statement 24 Nov')).toBeOnTheScreen();
  await user.press(within(card).getByRole('button', { name: 'Settle Visa' }));
  expect(router.push).toHaveBeenCalledWith({
    pathname: '/quick-add',
    params: { mode: 'TRANSFER', accountId: String(bank), toId: String(visa), amountMinor: '7000' },
  });
});

test('a card without a default source settles from a Liquid Account, not from another card', async () => {
  const user = userEvent.setup({ advanceTimers: jest.advanceTimersByTime });
  const bank = await addBank(visaPayment);
  // Amex comes before Bank by name.
  await addNewCard('Amex', null);
  const visa = await addVisa(null, bank);
  await renderHome();
  const card = await screen.findByLabelText('Visa');
  await user.press(within(card).getByRole('button', { name: 'Settle Visa' }));
  expect(router.push).toHaveBeenCalledWith({
    pathname: '/quick-add',
    params: { mode: 'TRANSFER', accountId: String(bank), toId: String(visa), amountMinor: '7000' },
  });
});

test('a new card with spending only after its last statement shows the amount owed and no Bill yet', async () => {
  await addNewCard('Visa', await addBank());
  await renderHome();
  const card = await screen.findByLabelText('Visa');
  expect(within(card).getByLabelText('৳12.00')).toBeOnTheScreen();
  expect(within(card).getByText('None yet')).toBeOnTheScreen();
  expect(within(card).getByText('First statement 24 Nov')).toBeOnTheScreen();
  expect(within(card).getByText('৳12.00')).toBeOnTheScreen();
  expect(within(card).queryByText(/Due|Overdue/)).not.toBeOnTheScreen();
});

test('a settled Bill stays visible while new spending is not billed yet', async () => {
  const bank = await addBank(9000);
  const [visa] = await addAccounts(creditCard('Visa', bank, '-90', billed));
  await pay(bank, visa, 9000);
  await addExpense(visa, 4000, afterStatement);
  await renderHome();
  const card = await screen.findByLabelText('Visa');
  expect(within(card).getByLabelText('৳40.00')).toBeOnTheScreen();
  expect(within(card).getByText('Bill 24 Oct')).toBeOnTheScreen();
  expect(within(card).getByText('Settled ✓')).toBeOnTheScreen();
  expect(within(card).getByText('Statement 24 Nov')).toBeOnTheScreen();
});

test('a statement with nothing owed shows its Bill as settled', async () => {
  const bank = await addBank(1000);
  const [visa] = await addAccounts(creditCard('Visa', bank, '0', billed));
  await addExpense(visa, 1000, beforeStatement);
  await addTransfer({
    fromAccountId: bank,
    toAccountId: visa,
    amountMinor: 1000,
    note: null,
    date: beforeStatement,
  });
  await addExpense(visa, 4000, afterStatement);
  await renderHome();
  const card = await screen.findByLabelText('Visa');
  expect(within(card).getByText('Settled ✓')).toBeOnTheScreen();
  expect(within(card).queryByText('None')).not.toBeOnTheScreen();
});

test('with a due day and no statement day, the Bill shows its due date and says that no statement day is set', async () => {
  const bank = await addBank();
  await addAccounts(creditCard('Visa', bank, '-110', { ...billed, statementDay: null }));
  await renderHome();
  const card = await screen.findByLabelText('Visa');
  expect(within(card).getByText('Overdue since 9 Nov · no statement day set')).toBeOnTheScreen();
  expect(within(card).queryByText('Not billed yet')).not.toBeOnTheScreen();
});

test('without a due day the Bill says so', async () => {
  const bank = await addBank(visaPayment);
  const [visa] = await addAccounts(creditCard('Visa', bank, '-90', { ...billed, dueDay: null }));
  await pay(bank, visa, visaPayment);
  await renderHome();
  expect(
    within(await screen.findByLabelText('Visa')).getByText(
      'No due day set · ৳20.00 paid of ৳90.00',
    ),
  ).toBeOnTheScreen();
  expect(within(screen.getByLabelText('Bank')).getByText('−৳70.00 billed')).toBeOnTheScreen();
});

test('without a statement day all owed is the Bill and nothing is waiting to be billed', async () => {
  const bank = await addBank();
  await addAccounts(
    creditCard('Visa', bank, '-110', { currencyCode: 'BDT', statementDay: null, dueDay: null }),
  );
  await renderHome();
  const card = await screen.findByLabelText('Visa');
  expect(within(card).getByText('Bill')).toBeOnTheScreen();
  expect(within(card).getByText('All owed is billed · no statement day set')).toBeOnTheScreen();
  expect(within(card).queryByText('Not billed yet')).not.toBeOnTheScreen();
});

test('without a statement day, a card with nothing owed shows a Bill of zero and its due date', async () => {
  await addAccounts(creditCard('Visa', await addBank(), '0', { ...billed, statementDay: null }));
  await renderHome();
  const card = await screen.findByLabelText('Visa');
  expect(within(card).getByText('৳0.00')).toBeOnTheScreen();
  expect(within(card).getByText('Due 9 Nov · no statement day set')).toBeOnTheScreen();
  expect(within(card).queryByText('Settled ✓')).not.toBeOnTheScreen();
});

test('shows overpayment as credit, excludes it from cash and offers no settlement', async () => {
  const user = userEvent.setup({ advanceTimers: jest.advanceTimersByTime });
  const bank = await addBank(14000);
  const [visa] = await addAccounts(creditCard('Visa', bank, '-90', billed));
  await pay(bank, visa, 14000);
  await renderHome();
  const all = await screen.findByLabelText('All accounts');
  expect(within(all).getByLabelText('৳300.00')).toBeOnTheScreen();
  expect(within(all).queryByText(/after cards/)).not.toBeOnTheScreen();
  const card = screen.getByLabelText('Visa');
  expect(within(card).getByText('Credit')).toBeOnTheScreen();
  expect(within(card).getByLabelText('৳50.00')).toBeOnTheScreen();
  expect(screen.queryByRole('button', { name: 'Settle Visa' })).not.toBeOnTheScreen();
  await user.press(screen.getByRole('button', { name: 'All accounts, choose account' }));
  expect(await screen.findByText('Credit · ৳50.00')).toBeOnTheScreen();
});

test('the parent and All accounts show what is left after cards, also with nothing billed yet', async () => {
  const bank = await addBank();
  await addAccounts(liquid('Cash', '50', 'BDT'));
  await addNewCard('Visa', bank);
  await renderHome();
  const all = await screen.findByLabelText('All accounts');
  expect(within(all).getByLabelText('৳350.00')).toBeOnTheScreen();
  expect(within(all).getByRole('button', { name: '৳338.00 after cards' })).toBeOnTheScreen();
  expect(within(all).getByText('−৳12.00 not billed')).toBeOnTheScreen();
  const parent = screen.getByLabelText('Bank');
  expect(within(parent).getByLabelText('৳300.00')).toBeOnTheScreen();
  expect(within(parent).getByRole('button', { name: '৳288.00 after cards' })).toBeOnTheScreen();
  expect(within(screen.getByLabelText('Cash')).queryByText(/after cards/)).not.toBeOnTheScreen();
});

test('the after-cards line and Bills to settle show the Bill that is due apart from spending not billed yet', async () => {
  await addVisa(await addBank(visaPayment));
  await renderHome();
  const parent = await screen.findByLabelText('Bank');
  expect(within(parent).getByRole('button', { name: '৳190.00 after cards' })).toBeOnTheScreen();
  expect(
    within(parent).getByText('−৳70.00 overdue since 9 Nov · −৳40.00 not billed'),
  ).toBeOnTheScreen();
  expect(screen.getByRole('header', { name: 'Bills to settle' })).toBeOnTheScreen();
  expect(screen.getByText('Visa · ৳70.00')).toBeOnTheScreen();
  expect(screen.getByText('Overdue 9 Nov')).toBeOnTheScreen();
});

test('with one card, a tap on the after-cards line moves Home to that card', async () => {
  const user = userEvent.setup({ advanceTimers: jest.advanceTimersByTime });
  await addVisa(await addBank(visaPayment));
  await renderHome();
  const all = await screen.findByLabelText('All accounts');
  await user.press(within(all).getByRole('button', { name: '৳190.00 after cards' }));
  expect(await screen.findByRole('button', { name: 'Visa, choose account' })).toBeOnTheScreen();
});

test('sums cards once per Currency without a Display Rate, and lists two cards in a sheet', async () => {
  const user = userEvent.setup({ advanceTimers: jest.advanceTimersByTime });
  await addBank();
  const [usdBank] = await addAccounts(liquid('USD bank', '380', 'USD'));
  // The statement of First card owed $90.00, $80.00 is paid, and $100.00 is not billed yet.
  const usd = { ...billed, currencyCode: 'USD' };
  const [first] = await addAccounts(creditCard('First card', usdBank, '-90', usd));
  await pay(usdBank, first, 8000);
  await addExpense(first, 10000, afterStatement);
  const second = await addNewCard('Second card', usdBank, 'USD');
  await renderHome();
  const all = await screen.findByLabelText('All accounts');
  expect(within(all).getByRole('button', { name: '$122.00 on cards' })).toBeOnTheScreen();
  const parent = screen.getByLabelText('USD bank');
  await user.press(within(parent).getByRole('button', { name: '$178.00 after cards' }));
  const sheet = await screen.findByLabelText('Cards list');
  expect(within(sheet).getByText('First card · $110.00 owed')).toBeOnTheScreen();
  expect(within(sheet).getByText('Bill $10.00 overdue since 9 Nov')).toBeOnTheScreen();
  expect(within(sheet).getByText('Second card · $12.00 owed')).toBeOnTheScreen();
  expect(within(sheet).getByText('No Bill yet')).toBeOnTheScreen();
  expect(within(sheet).getByText('$12.00 not billed yet · statement 24 Nov')).toBeOnTheScreen();
  expect(within(sheet).getAllByText('Settle')).toHaveLength(2);
  expect(within(sheet).queryByText('Settle Second card')).not.toBeOnTheScreen();
  await user.press(within(sheet).getByRole('button', { name: 'Settle Second card' }));
  await waitFor(() =>
    expect(router.push).toHaveBeenCalledWith({
      pathname: '/quick-add',
      params: {
        mode: 'TRANSFER',
        accountId: String(usdBank),
        toId: String(second),
        amountMinor: '1200',
      },
    }),
  );
});

test('the cards list shows a settled Bill, and a Bill without a due day has no date', async () => {
  const user = userEvent.setup({ advanceTimers: jest.advanceTimersByTime });
  const bank = await addBank(9000);
  const [visa] = await addAccounts(
    creditCard('Visa', bank, '-90', billed),
    creditCard('Amex', bank, '-50', { ...billed, dueDay: null }),
  );
  await pay(bank, visa, 9000);
  await addExpense(visa, 4000, afterStatement);
  await renderHome();
  const parent = await screen.findByLabelText('Bank');
  await user.press(within(parent).getByRole('button', { name: '৳210.00 after cards' }));
  const sheet = await screen.findByLabelText('Cards list');
  expect(within(sheet).getByText('Bill 24 Oct settled ✓')).toBeOnTheScreen();
  expect(within(sheet).getByText('Bill ৳50.00')).toBeOnTheScreen();
});

test('converts what is owed on foreign-currency cards using Display Rate', async () => {
  await addBank();
  const [visa] = await addAccounts(
    creditCard('Visa', null, '-70', { ...billed, currencyCode: 'USD' }),
  );
  await addExpense(visa, 4000, afterStatement);
  await saveDisplayRate({ base: 'USD', quote: 'BDT', rate: 120 });
  await renderHome();
  const all = await screen.findByLabelText('All accounts');
  expect(within(all).getByRole('button', { name: '≈ −৳12,900.00 after cards' })).toBeOnTheScreen();
});

test('Settle keeps a parent in another Currency and passes the Bill in the card Currency', async () => {
  const user = userEvent.setup({ advanceTimers: jest.advanceTimersByTime });
  const bank = await addBank();
  const [visa] = await addAccounts(
    creditCard('Visa', bank, '-70', { ...billed, currencyCode: 'USD' }),
  );
  await addExpense(visa, 4000, afterStatement);
  await renderHome();
  const card = await screen.findByLabelText('Visa');
  await user.press(within(card).getByRole('button', { name: 'Settle Visa' }));
  expect(router.push).toHaveBeenCalledWith({
    pathname: '/quick-add',
    params: { mode: 'TRANSFER', accountId: String(bank), toId: String(visa), amountMinor: '7000' },
  });
});

test('without one total for the Accounts, All accounts converts what is owed on cards', async () => {
  const bank = await addBank(visaPayment);
  await addAccounts(liquid('Euro', '300', 'EUR'));
  await addVisa(bank);
  await addNewCard('USD card', null, 'USD');
  await saveDisplayRate({ base: 'USD', quote: 'BDT', rate: 100 });
  await renderHome();
  const all = await screen.findByLabelText('All accounts');
  expect(within(all).getByRole('button', { name: '≈ ৳1,310.00 on cards' })).toBeOnTheScreen();
  expect(
    within(all).getByText('−৳70.00 overdue since 9 Nov · −৳1,240.00 not billed'),
  ).toBeOnTheScreen();
});

const editDates = async () => {
  const user = userEvent.setup({ advanceTimers: jest.advanceTimersByTime });
  await renderHome();
  await user.press(await screen.findByRole('button', { name: 'Edit dates of Visa' }));
  const row = async (name: string) =>
    user.press(await screen.findByRole('button', { name: `${name} statement, change dates` }));
  const press = (name: string) => user.press(screen.getByRole('button', { name }));
  return { user, row, press };
};

test('Edit dates changes both dates of the last statement and its Bill, and Reset puts them back', async () => {
  await addVisa(await addBank(visaPayment));
  const { user, row, press } = await editDates();
  await row('Last');
  expect(screen.getByRole('button', { name: '24 October 2026' })).toBeSelected();
  expect(screen.getByText('Bill ৳70.00 · overdue since 9 Nov')).toBeOnTheScreen();
  await press('Next month');
  await press('14 November 2026');
  // The last statement can close today.
  expect(screen.getByText('Bill ৳110.00 · due 9 Dec')).toBeOnTheScreen();
  await press('2 November 2026');
  // The payment and the purchase of 1 November are now in the statement.
  expect(screen.getByText('Bill ৳110.00 · overdue since 9 Nov')).toBeOnTheScreen();
  await user.press(screen.getByRole('radio', { name: 'Due 9 Nov' }));
  await press('17 November 2026');
  expect(screen.getByText('Bill ৳110.00 · due 17 Nov')).toBeOnTheScreen();
  await press('Save');
  expect(await screen.findByText('Closes 2 Nov · usually 24 Oct')).toBeOnTheScreen();
  expect(screen.getByText('Due 17 Nov · usually 9 Nov')).toBeOnTheScreen();
  const card = screen.getByLabelText('Visa');
  expect(await within(card).findByText('Bill 2 Nov')).toBeOnTheScreen();
  expect(within(card).getByText('Due 17 Nov')).toBeOnTheScreen();
  await row('Last');
  expect(screen.getByRole('radio', { name: 'Due 17 Nov' })).toBeOnTheScreen();
  await press('Cancel');
  await press('Reset the dates of the last statement');
  expect(await screen.findByText('Closes 24 Oct')).toBeOnTheScreen();
  expect(await within(card).findByText('Bill 24 Oct')).toBeOnTheScreen();
  expect(
    screen.queryByRole('button', { name: 'Reset the dates of the last statement' }),
  ).not.toBeOnTheScreen();
  await press('Done');
  expect(screen.queryByLabelText('Statement dates of Visa')).not.toBeOnTheScreen();
});

test('a statement moves only between the statements around it', async () => {
  await addVisa(await addBank(visaPayment));
  const { row, press } = await editDates();
  await row('Last');
  await press('Previous month');
  expect(screen.getByRole('button', { name: '24 September 2026' })).toBeDisabled();
  expect(screen.getByRole('button', { name: '25 September 2026' })).toBeEnabled();
  expect(screen.getByRole('button', { name: 'Previous month' })).toBeDisabled();
  await press('Next month');
  await press('Next month');
  expect(screen.getByRole('button', { name: '23 November 2026' })).toBeEnabled();
  expect(screen.getByRole('button', { name: '24 November 2026' })).toBeDisabled();
  expect(screen.getByRole('button', { name: 'Next month' })).toBeDisabled();
  await press('Cancel');
  await row('Next');
  expect(screen.getByText('Statement closes 24 Nov · due 9 Dec')).toBeOnTheScreen();
  await press('Next month');
  expect(screen.getByRole('button', { name: '23 December 2026' })).toBeEnabled();
  expect(screen.getByRole('button', { name: '24 December 2026' })).toBeDisabled();
  await press('Previous month');
  await press('Previous month');
  expect(screen.getByRole('button', { name: '24 October 2026' })).toBeDisabled();
  expect(screen.getByRole('button', { name: '25 October 2026' })).toBeEnabled();
  await press('Next month');
  await press('27 November 2026');
  await press('Save');
  const card = screen.getByLabelText('Visa');
  expect(await within(card).findByText('Statement 27 Nov')).toBeOnTheScreen();
  expect(within(card).getByText('Bill 24 Oct')).toBeOnTheScreen();
});

test('a due date comes after its statement, up to 60 days, and a later statement takes the usual due date again', async () => {
  await addVisa(await addBank(visaPayment));
  const { user, row, press } = await editDates();
  await row('Last');
  await user.press(screen.getByRole('radio', { name: 'Due 9 Nov' }));
  await press('Next month');
  expect(screen.getByRole('button', { name: '23 December 2026' })).toBeEnabled();
  expect(screen.getByRole('button', { name: '24 December 2026' })).toBeDisabled();
  await press('Previous month');
  await press('17 November 2026');
  await user.press(screen.getByRole('radio', { name: 'Statement 24 Oct' }));
  await press('25 October 2026');
  expect(screen.getByRole('radio', { name: 'Due 17 Nov' })).toBeOnTheScreen();
  await press('24 October 2026');
  await user.press(screen.getByRole('radio', { name: 'Due 17 Nov' }));
  await press('Previous month');
  expect(screen.getByRole('button', { name: '24 October 2026' })).toBeDisabled();
  await press('25 October 2026');
  await user.press(screen.getByRole('radio', { name: 'Statement 24 Oct' }));
  await press('25 October 2026');
  expect(screen.getByRole('radio', { name: 'Due 9 Nov' })).toBeOnTheScreen();
  await press('Cancel');
  expect(screen.getByText('Closes 24 Oct')).toBeOnTheScreen();
});

test('each card shows and changes its own dates', async () => {
  const bank = await addBank(visaPayment);
  await addVisa(bank);
  await addAccounts(creditCard('Mastercard', bank, '-50', { ...billed, statementDay: 28 }));
  const { user, row, press } = await editDates();
  await row('Last');
  await press('25 October 2026');
  await press('Save');
  expect(await screen.findByText('Closes 25 Oct · usually 24 Oct')).toBeOnTheScreen();
  await press('Done');
  await user.press(await screen.findByRole('button', { name: 'Edit dates of Mastercard' }));
  expect(await screen.findByText('Closes 28 Oct')).toBeOnTheScreen();
  expect(screen.getByText('Closes 28 Nov')).toBeOnTheScreen();
});

test('without a due day, Edit dates changes only the statement date', async () => {
  const bank = await addBank();
  await addAccounts(creditCard('Visa', bank, '-90', { ...billed, dueDay: null }));
  const { row, press } = await editDates();
  await row('Last');
  expect(screen.getByText('Statement date')).toBeOnTheScreen();
  expect(screen.getByText('Bill ৳90.00')).toBeOnTheScreen();
  expect(screen.queryByRole('radio', { name: /^Due/ })).not.toBeOnTheScreen();
  await press('25 October 2026');
  await press('Save');
  expect(await screen.findByText('Closes 25 Oct · usually 24 Oct')).toBeOnTheScreen();
  const sheet = screen.getByLabelText('Statement dates of Visa');
  expect(within(sheet).getAllByText('No due day set')).toHaveLength(2);
});

test('without a statement day the card has no Edit dates', async () => {
  const bank = await addBank();
  await addAccounts(creditCard('Visa', bank, '-90', { ...billed, statementDay: null }));
  await renderHome();
  await screen.findByLabelText('Visa');
  expect(screen.queryByRole('button', { name: 'Edit dates of Visa' })).not.toBeOnTheScreen();
});

test('a failed save keeps the calendar and its dates, and the user can save again', async () => {
  await addVisa(await addBank(visaPayment));
  const { row, press } = await editDates();
  await row('Next');
  await press('27 November 2026');
  failCommits(new Error('Disk full'));
  await press('Save');
  expect(await screen.findByText('Disk full')).toBeOnTheScreen();
  expect(screen.getByRole('button', { name: '27 November 2026' })).toBeSelected();
  resetQueryFaults();
  await press('Cancel');
  expect(screen.queryByText('Disk full')).not.toBeOnTheScreen();
  await row('Next');
  await press('27 November 2026');
  await press('Save');
  expect(await screen.findByText('Closes 27 Nov · usually 24 Nov')).toBeOnTheScreen();
});

test('a failed Reset shows its error and keeps the changed date', async () => {
  await addVisa(await addBank(visaPayment));
  const { row, press } = await editDates();
  await row('Next');
  await press('27 November 2026');
  await press('Save');
  const changed = 'Closes 27 Nov · usually 24 Nov';
  expect(await screen.findByText(changed)).toBeOnTheScreen();
  failCommits(new Error('Disk full'));
  await press('Reset the dates of the next statement');
  expect(await screen.findByText('Disk full')).toBeOnTheScreen();
  expect(screen.getByText(changed)).toBeOnTheScreen();
  resetQueryFaults();
  await press('Reset the dates of the next statement');
  expect(await screen.findByText('Closes 24 Nov')).toBeOnTheScreen();
  expect(screen.queryByText('Disk full')).not.toBeOnTheScreen();
});

const expectDisabled = (...names: string[]) =>
  waitFor(() => {
    for (const name of names) expect(screen.getByRole('button', { name })).toBeDisabled();
  });

test('the sheet stays open and does not change while a save or a Reset runs', async () => {
  await addVisa(await addBank(visaPayment));
  const { row, press } = await editDates();
  await row('Next');
  await press('27 November 2026');
  const hold = holdQueries();
  await press('Save');
  await expectDisabled('Dismiss sheet', 'Cancel', '26 November 2026');
  await act(async () => hold.release());
  expect(await screen.findByText('Closes 27 Nov · usually 24 Nov')).toBeOnTheScreen();
  const reset = 'Reset the dates of the next statement';
  await waitFor(() => expect(screen.getByRole('button', { name: reset })).toBeEnabled());
  const resetHold = holdQueries();
  await press(reset);
  await expectDisabled('Dismiss sheet', 'Last statement, change dates', reset, 'Done');
  await act(async () => resetHold.release());
  expect(await screen.findByText('Closes 24 Nov')).toBeOnTheScreen();
});

test('a failed read of the dates offers Retry', async () => {
  await addVisa(await addBank(visaPayment));
  const user = userEvent.setup({ advanceTimers: jest.advanceTimersByTime });
  await renderHome();
  const open = await screen.findByRole('button', { name: 'Edit dates of Visa' });
  failQueries(new Error('Disk error'), { table: 'credit_cards' });
  await user.press(open);
  expect(await screen.findByText('Couldn’t load the statement dates')).toBeOnTheScreen();
  resetQueryFaults();
  const sheet = screen.getByLabelText('Statement dates of Visa');
  await user.press(within(sheet).getByRole('button', { name: 'Retry' }));
  expect(await screen.findByText('Last statement')).toBeOnTheScreen();
});
