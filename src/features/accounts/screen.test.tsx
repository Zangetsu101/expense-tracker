import { useState, type ReactNode } from 'react';
import { Pressable } from 'react-native';
import { act, screen, userEvent, waitFor, within } from '@testing-library/react-native';
import { archiveAccount, createAccount, setFavoriteAccount } from '@/lib/accounts';
import { createPerson } from '@/lib/lending';
import { saveDisplayRate } from '@/lib/display-rate-store';
import { QueryTimeContext } from '@/lib/query-time';
import { TabFocusProvider } from '@/lib/screen-focus';
import { addQuickTransaction } from '@/lib/quick-add-tags';
import {
  addAccounts,
  addExpense,
  creditCard,
  liquid,
  replaceAccounts,
  storedAccount,
} from '@/test/app-data';
import {
  failQueries,
  failReadsAfterNextCommit,
  holdQueries,
  holdQueriesAfterNextCommit,
  sqlite,
} from '@/test/expo-sqlite-stand-in';
import { freshDatabase } from '@/test/fresh-database';
import { addTransaction } from '@/test/ledger-rows';
import { renderWithQueries } from '@/test/render-with-queries';
import { AccountsScreen } from './index';

jest.mock('expo-sqlite', () => jest.requireActual('@/test/expo-sqlite-stand-in'));
const mockPush = jest.fn();
let mockFocused = true;
jest.mock('expo-router', () => ({
  Link: ({ children }: { children: ReactNode }) => children,
  router: { push: (...args: unknown[]) => mockPush(...args) },
  Stack: {
    Screen: ({ options }: { options?: { headerRight?: () => ReactNode } }) =>
      options?.headerRight?.() ?? null,
  },
  useIsFocused: () => mockFocused,
}));

const day1 = new Date(2026, 10, 9, 12);
const day2 = new Date(2026, 10, 10, 12);

beforeEach(async () => {
  mockFocused = true;
  mockPush.mockReset();
  await freshDatabase();
});

function DayParent({ days }: { days: Date[] }) {
  const [index, setIndex] = useState(0);
  return (
    <QueryTimeContext value={days[index]}>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel="Next day"
        onPress={() => setIndex((current) => (current + 1) % days.length)}
      />
      <AccountsScreen />
    </QueryTimeContext>
  );
}

test('first load shows a skeleton and then the accounts with balances', async () => {
  const [cash] = await replaceAccounts(liquid('Cash', '15'));
  await setFavoriteAccount(cash);
  const read = holdQueries();
  await renderWithQueries(<AccountsScreen />);

  expect(screen.getByLabelText('Loading accounts')).toBeOnTheScreen();
  expect(screen.getByRole('button', { name: 'Add account' })).toBeEnabled();
  await act(async () => read.release());

  expect(await screen.findByText('Available cash & bank')).toBeOnTheScreen();
  expect(screen.queryByLabelText('Loading accounts')).not.toBeOnTheScreen();
  expect(screen.getByText('Cash & banks')).toBeOnTheScreen();
  expect(screen.getByText('★ Default')).toBeOnTheScreen();
  expect(screen.getAllByText('$15.00')).toHaveLength(2);
  expect(
    within(screen.getByRole('button', { name: 'Cash' })).getByText('$15.00'),
  ).toBeOnTheScreen();
});

test('no accounts shows the empty text', async () => {
  await replaceAccounts();
  await renderWithQueries(<AccountsScreen />);

  expect(await screen.findByText('No accounts yet.')).toBeOnTheScreen();
  expect(screen.queryByText('Available cash & bank')).not.toBeOnTheScreen();
});

test('a failed read shows the error, and Retry reads again', async () => {
  const user = userEvent.setup();
  await replaceAccounts(liquid('Cash', '15'), liquid('Bank', '7'));
  const recover = failQueries(new Error('Disk error'));
  await renderWithQueries(<AccountsScreen />);

  expect(await screen.findByText('Could not load accounts.')).toBeOnTheScreen();
  expect(screen.getByRole('button', { name: 'Add account' })).toBeEnabled();
  recover();
  await user.press(screen.getByRole('button', { name: 'Retry accounts' }));

  expect(await screen.findByRole('button', { name: 'Bank' })).toBeOnTheScreen();
  expect(screen.getByRole('button', { name: 'Cash' })).toBeOnTheScreen();
  expect(screen.queryByText('Could not load accounts.')).not.toBeOnTheScreen();
});

test('the add account sheet stays open with its text through an error and a retry', async () => {
  const user = userEvent.setup();
  await replaceAccounts(liquid('Cash', '15'));
  const recover = failQueries(new Error('Disk error'));
  await renderWithQueries(<AccountsScreen />);
  await screen.findByText('Could not load accounts.');

  await user.press(screen.getByRole('button', { name: 'Add account' }));
  await user.type(screen.getByLabelText('Account name'), 'Savings');
  recover();
  await user.press(screen.getByRole('button', { name: 'Retry accounts' }));

  expect(await screen.findByRole('button', { name: 'Cash' })).toBeOnTheScreen();
  expect(screen.getByLabelText('Account name')).toHaveDisplayValue('Savings');
});

test('a created account shows in the list and closes the sheet', async () => {
  const user = userEvent.setup();
  await replaceAccounts(liquid('Cash', '15'));
  await renderWithQueries(<AccountsScreen />);
  await screen.findByRole('button', { name: 'Cash' });

  await user.press(screen.getByRole('button', { name: 'Add account' }));
  expect(screen.getByText('Currency is fixed after creation.')).toBeOnTheScreen();
  await user.type(screen.getByLabelText('Account name'), 'Bank');
  await user.type(screen.getByLabelText('Currency code'), 'USD');
  await user.press(screen.getByRole('button', { name: 'Create account' }));

  expect(await screen.findByRole('button', { name: 'Bank' })).toBeOnTheScreen();
  expect(screen.queryByLabelText('Account name')).not.toBeOnTheScreen();
});

test('a failed create keeps the sheet open with the error, which is gone when a sheet opens again', async () => {
  const user = userEvent.setup();
  await replaceAccounts(liquid('Cash', '15'));
  await renderWithQueries(<AccountsScreen />);
  await screen.findByRole('button', { name: 'Cash' });

  await user.press(screen.getByRole('button', { name: 'Add account' }));
  await user.type(screen.getByLabelText('Account name'), 'Bank');
  await user.press(screen.getByRole('button', { name: 'Create account' }));

  const error = 'Enter a three-letter currency code.';
  expect(await screen.findByText(error)).toBeOnTheScreen();
  expect(screen.getByLabelText('Account name')).toHaveDisplayValue('Bank');

  await user.press(screen.getByRole('button', { name: 'Cancel' }));
  await user.press(screen.getByRole('button', { name: 'Add account' }));
  expect(screen.getByLabelText('Account name')).toHaveDisplayValue('');
  expect(screen.queryByText(error)).not.toBeOnTheScreen();

  await user.press(screen.getByRole('button', { name: 'Create account' }));
  expect(
    await screen.findByText('Enter an account name (up to 100 characters).'),
  ).toBeOnTheScreen();
  await user.press(screen.getByRole('button', { name: 'Cancel' }));
  await user.press(screen.getByRole('button', { name: 'Cash' }));
  await user.press(screen.getByRole('button', { name: 'Edit details' }));
  expect(screen.getByLabelText('Account name')).toHaveDisplayValue('Cash');
  expect(screen.queryByText('Enter an account name (up to 100 characters).')).not.toBeOnTheScreen();
});

test('tapping an Account opens Actions sheet for transactions, favorite, edit, and archive', async () => {
  const user = userEvent.setup();
  const [cash, bank] = await replaceAccounts(liquid('Cash', '15'), liquid('Bank', '7'));
  await setFavoriteAccount(cash);
  await renderWithQueries(<AccountsScreen />);

  await user.press(await screen.findByRole('button', { name: 'Bank' }));
  await user.press(screen.getByRole('button', { name: 'View transactions' }));
  expect(mockPush).toHaveBeenCalledWith({
    pathname: '/transactions',
    params: { accountId: String(bank) },
  });

  await user.press(screen.getByRole('button', { name: 'Bank' }));
  await user.press(screen.getByRole('button', { name: 'Set as Quick add favorite' }));
  await waitFor(() =>
    expect(
      within(screen.getByRole('button', { name: 'Bank' })).getByText('★ Default'),
    ).toBeOnTheScreen(),
  );
  expect(within(screen.getByRole('button', { name: 'Cash' })).queryByText('★ Default')).toBeNull();
});

test('a failed favorite change shows the error inside the Actions sheet', async () => {
  const user = userEvent.setup();
  await replaceAccounts(liquid('Cash', '15'), liquid('Bank', '7'));
  await renderWithQueries(<AccountsScreen />);

  await user.press(await screen.findByRole('button', { name: 'Bank' }));
  failQueries(new Error('Disk full'), { writes: true });
  await user.press(screen.getByRole('button', { name: 'Set as Quick add favorite' }));

  expect(await screen.findByText('Disk full')).toBeOnTheScreen();
});

test('archiving warns on non-zero balance, favorite, and card parent, then moves Account to Archived', async () => {
  const user = userEvent.setup();
  const [cash] = await replaceAccounts(liquid('Cash', '15'));
  await setFavoriteAccount(cash);
  await addAccounts(creditCard('Visa', cash, '-7'));
  await renderWithQueries(<AccountsScreen />);

  await user.press(await screen.findByRole('button', { name: 'Cash' }));
  await user.press(screen.getByRole('button', { name: 'Archive account' }));
  expect(screen.getByText('Archive Cash?')).toBeOnTheScreen();
  expect(screen.getByText(/Non-zero balance \(\$15\.00\)/)).toBeOnTheScreen();
  expect(screen.getByText(/Quick add favorite/)).toBeOnTheScreen();
  expect(screen.getByText(/Default settlement account for Visa/)).toBeOnTheScreen();

  await user.press(screen.getByRole('button', { name: 'Archive' }));
  const disclosure = await screen.findByRole('button', { name: 'Archived (1)' });
  expect(screen.queryByRole('button', { name: 'Cash' })).not.toBeOnTheScreen();

  await user.press(disclosure);
  await user.press(screen.getByRole('button', { name: 'Cash, archived' }));
  await user.press(screen.getByRole('button', { name: 'Restore account' }));
  await waitFor(() =>
    expect(screen.queryByRole('button', { name: 'Archived (1)' })).not.toBeOnTheScreen(),
  );
  expect(screen.getByRole('button', { name: 'Cash' })).toBeOnTheScreen();
});

test('all accounts archived shows empty active card with Archived disclosure below', async () => {
  const [cash] = await replaceAccounts(liquid('Cash'));
  await archiveAccount(cash);
  await renderWithQueries(<AccountsScreen />);

  expect(await screen.findByText('No active accounts')).toBeOnTheScreen();
  expect(screen.getByRole('button', { name: 'Archived (1)' })).toBeOnTheScreen();
});

test('Hero combines two Currencies when Display Rate is set and shows raw breakdown', async () => {
  const [cash] = await replaceAccounts(liquid('Cash', '100', 'BDT'), liquid('Wise', '10'));
  await setFavoriteAccount(cash);
  await saveDisplayRate({ base: 'USD', quote: 'BDT', rate: 120 });
  await renderWithQueries(<AccountsScreen />);

  expect(await screen.findByText('৳1,300.00')).toBeOnTheScreen();
  expect(screen.getByText('৳100.00 + $10.00')).toBeOnTheScreen();
  expect(screen.getByRole('button', { name: 'Display rate' })).toBeOnTheScreen();
});

test('Cancel closes the add sheet without a write, and a negative opening balance stays', async () => {
  const user = userEvent.setup();
  await replaceAccounts(liquid('Cash', '15'));
  await renderWithQueries(<AccountsScreen />);
  await screen.findByRole('button', { name: 'Cash' });

  await user.press(screen.getByRole('button', { name: 'Add account' }));
  await user.type(screen.getByLabelText('Account name'), 'Bank');
  await user.type(screen.getByLabelText('Currency code'), 'USD');
  await user.clear(screen.getByLabelText('Opening balance'));
  await user.type(screen.getByLabelText('Opening balance'), '-20');
  expect(screen.getByLabelText('Opening balance')).toHaveDisplayValue('-20');
  await user.press(screen.getByRole('button', { name: 'Cancel' }));

  expect(screen.queryByLabelText('Opening balance')).not.toBeOnTheScreen();
  expect(screen.getByRole('button', { name: 'Cash' })).toBeOnTheScreen();
  expect(await storedAccount('Bank')).toBeUndefined();
});

test('a pending create blocks Cancel and dismissal, and a failed create allows a second try', async () => {
  const user = userEvent.setup();
  await replaceAccounts(liquid('Cash', '15'));
  await renderWithQueries(<AccountsScreen />);
  await screen.findByRole('button', { name: 'Cash' });

  await user.press(screen.getByRole('button', { name: 'Add account' }));
  await user.type(screen.getByLabelText('Account name'), 'Draft');
  await user.type(screen.getByLabelText('Currency code'), 'USD');
  const write = holdQueries();
  await user.press(screen.getByRole('button', { name: 'Create account' }));
  expect(screen.getByRole('button', { name: 'Cancel' })).toBeDisabled();
  await user.press(screen.getByRole('button', { name: 'Dismiss sheet' }));
  expect(screen.getByLabelText('Account name')).toBeOnTheScreen();

  await act(async () => write.fail(new Error('Create failed')));
  expect(await screen.findByText('Create failed')).toBeOnTheScreen();
  expect(screen.getByLabelText('Account name')).toHaveDisplayValue('Draft');
  expect(screen.getByRole('button', { name: 'Cancel' })).toBeEnabled();

  await user.press(screen.getByRole('button', { name: 'Create account' }));
  await waitFor(() => expect(screen.queryByLabelText('Account name')).not.toBeOnTheScreen());
  expect(await screen.findByRole('button', { name: 'Draft' })).toBeOnTheScreen();
});

test('a failed refresh keeps the accounts and shows an alert with Retry', async () => {
  const user = userEvent.setup();
  await replaceAccounts(liquid('Cash', '15'));
  await renderWithQueries(<AccountsScreen />);
  await screen.findByRole('button', { name: 'Cash' });

  const recover = failReadsAfterNextCommit(new Error('Disk error'));
  await act(() => createAccount(liquid('Bank', '7')));

  expect(await screen.findByText('Could not refresh accounts.')).toBeOnTheScreen();
  expect(screen.getByText('Could not refresh lending')).toBeOnTheScreen();
  expect(screen.getByText('Cash')).toBeOnTheScreen();
  expect(screen.queryByRole('button', { name: 'Bank' })).not.toBeOnTheScreen();

  recover();
  for (const retry of screen.getAllByRole('button', { name: 'Retry' })) await user.press(retry);

  expect(await screen.findByRole('button', { name: 'Bank' })).toBeOnTheScreen();
  expect(screen.queryByText('Could not refresh accounts.')).not.toBeOnTheScreen();
  expect(screen.queryByText('Could not refresh lending')).not.toBeOnTheScreen();
});

describe('a change of day', () => {
  test('keeps the previous balances until the balances of the new day arrive', async () => {
    const user = userEvent.setup();
    const [cash] = await replaceAccounts(liquid('Cash', '15'));
    await addQuickTransaction(
      {
        type: 'INCOME',
        amountMinor: 1000,
        accountId: cash,
        categoryId: null,
        date: day2,
        note: null,
      },
      '',
    );
    await renderWithQueries(<DayParent days={[day1, day2]} />);
    expect(await screen.findByText('Cash')).toBeOnTheScreen();
    expect(screen.getAllByText('$15.00')).toHaveLength(2);

    const read = holdQueries();
    await user.press(screen.getByRole('button', { name: 'Next day' }));
    expect(screen.getAllByText('$15.00')).toHaveLength(2);
    expect(screen.queryByLabelText('Loading accounts')).not.toBeOnTheScreen();

    await act(async () => read.release());
    await waitFor(() => expect(screen.getAllByText('$25.00')).toHaveLength(2));
    expect(
      within(screen.getByRole('button', { name: 'Cash' })).getByText('$25.00'),
    ).toBeOnTheScreen();
  });
});

test('Lending retries its own read and keeps Accounts usable', async () => {
  const user = userEvent.setup();
  await replaceAccounts(liquid('Cash', '15'));
  const recover = failQueries(new Error('Lending failed'), { table: 'people' });
  await renderWithQueries(<AccountsScreen />);

  expect(await screen.findByText('Could not load lending')).toBeOnTheScreen();
  expect(screen.getByText('Cash')).toBeOnTheScreen();
  expect(screen.getByRole('button', { name: 'Add account' })).toBeEnabled();
  recover();
  await user.press(screen.getByRole('button', { name: 'Retry' }));
  expect(await screen.findByRole('button', { name: 'Lending' })).toBeOnTheScreen();
  expect(screen.getByText('Cash')).toBeOnTheScreen();
});

test('the default source of a new card is only an active Liquid Account', async () => {
  const user = userEvent.setup();
  const [cash, bank] = await replaceAccounts(liquid('Cash'), liquid('Bank'));
  await setFavoriteAccount(cash);
  await archiveAccount(bank);
  await addAccounts(creditCard('Visa', null));
  await renderWithQueries(<AccountsScreen />);
  await screen.findByRole('button', { name: 'Cash' });
  await user.press(screen.getByRole('button', { name: 'Add account' }));
  await user.press(screen.getByRole('radio', { name: 'Credit card' }));
  expect(screen.getByRole('button', { name: 'Cash, USD, favorite' })).toBeOnTheScreen();
  expect(screen.queryByRole('button', { name: 'Bank, USD' })).not.toBeOnTheScreen();
  expect(screen.queryByRole('button', { name: 'Visa, USD' })).not.toBeOnTheScreen();
});

test('archiving warns only about active cards that pay from the Account', async () => {
  const user = userEvent.setup();
  const [cash] = await replaceAccounts(liquid('Cash'));
  const [, oldCard] = await addAccounts(creditCard('Visa', cash), creditCard('Old card', cash));
  await archiveAccount(oldCard);
  await renderWithQueries(<AccountsScreen />);
  await user.press(await screen.findByRole('button', { name: 'Cash' }));
  await user.press(screen.getByRole('button', { name: 'Archive account' }));
  expect(screen.getByText(/Default settlement account for Visa/)).toBeOnTheScreen();
  expect(screen.queryByText(/Old card/)).not.toBeOnTheScreen();
});

test('create a card with a parent in another Currency, statement days and an opening amount owed', async () => {
  const user = userEvent.setup();
  const [cash] = await replaceAccounts(liquid('Cash', '15'));
  await setFavoriteAccount(cash);
  await renderWithQueries(<AccountsScreen />);
  await screen.findByRole('button', { name: 'Cash' });
  await user.press(screen.getByRole('button', { name: 'Add account' }));
  await user.press(screen.getByRole('radio', { name: 'Credit card' }));
  await user.type(screen.getByLabelText('Account name'), 'Visa');
  await user.type(screen.getByLabelText('Currency code'), 'BDT');
  await user.clear(screen.getByLabelText('Owed now'));
  await user.type(screen.getByLabelText('Owed now'), '25.50');
  await user.press(screen.getByRole('button', { name: 'Cash, USD, favorite' }));
  expect(screen.getByRole('button', { name: 'Cash, USD, favorite' })).toBeSelected();
  await user.type(screen.getByLabelText('Statement day'), '20');
  await user.type(screen.getByLabelText('Due day'), '5');
  await user.press(screen.getByRole('button', { name: 'Create account' }));

  expect(await screen.findByText('Credit cards')).toBeOnTheScreen();
  expect(await storedAccount('Visa')).toMatchObject({
    currencyCode: 'BDT',
    kind: 'CREDIT_CARD',
    card: { parentAccountId: cash, statementDay: 20, dueDay: 5 },
    openingBalanceMinor: -2550,
  });
});

test('convert an imported Account without changing its signed opening balance and rename it', async () => {
  const user = userEvent.setup();
  await replaceAccounts(liquid('Cash', '15'), liquid('Bank', '-25'));
  await renderWithQueries(<AccountsScreen />);
  await user.press(await screen.findByRole('button', { name: 'Bank' }));
  await user.press(screen.getByRole('button', { name: 'Edit details' }));
  expect(screen.queryByText('Currency is fixed after creation.')).not.toBeOnTheScreen();
  await user.press(screen.getByRole('radio', { name: 'Credit card' }));
  expect(screen.getByText('A negative amount represents credit.')).toBeOnTheScreen();
  expect(screen.getByLabelText('Opening amount owed')).toHaveDisplayValue('25');
  expect(screen.getByLabelText('Currency code')).toHaveProp('editable', false);
  await user.clear(screen.getByLabelText('Account name'));
  await user.type(screen.getByLabelText('Account name'), 'Visa');
  await user.press(screen.getByRole('button', { name: 'Save account' }));

  expect(await screen.findByRole('button', { name: 'Visa' })).toBeOnTheScreen();
  expect(await storedAccount('Visa')).toMatchObject({
    kind: 'CREDIT_CARD',
    openingBalanceMinor: -2500,
  });
});

test('new days of a card show their next statements and Bills, and a day that is not valid cannot be saved', async () => {
  const user = userEvent.setup();
  await replaceAccounts(creditCard('Visa', null, '-70', { statementDay: 20, dueDay: 5 }));
  await renderWithQueries(
    <QueryTimeContext value={day1}>
      <AccountsScreen />
    </QueryTimeContext>,
  );
  const type = async (label: string, text: string) => {
    await user.clear(screen.getByLabelText(label));
    await user.type(screen.getByLabelText(label), text);
  };
  await user.press(await screen.findByRole('button', { name: 'Visa' }));
  await user.press(screen.getByRole('button', { name: 'Edit details' }));
  expect(screen.queryByText(/statement stays|Bill is due/)).not.toBeOnTheScreen();
  await type('Statement day', '28');
  expect(
    await screen.findByText('The 20 Oct statement stays. Next statements: 28 Nov, then 28 Dec.'),
  ).toBeOnTheScreen();
  await type('Due day', '12');
  expect(
    screen.getByText('The 20 Oct Bill stays due 5 Nov. The next Bill is due 12 Dec.'),
  ).toBeOnTheScreen();
  await type('Due day', '32');
  expect(screen.getByText('Enter a day from 1 to 31.')).toBeOnTheScreen();
  expect(screen.getByText(/statement stays/)).toBeOnTheScreen();
  expect(screen.queryByText(/Bill is due/)).not.toBeOnTheScreen();
  expect(screen.getByRole('button', { name: 'Save account' })).toBeDisabled();
  await type('Due day', '12');
  await type('Statement day', '0');
  expect(screen.getByText('Enter a day from 1 to 31.')).toBeOnTheScreen();
  expect(screen.queryByText(/statement stays|Bill is due/)).not.toBeOnTheScreen();
  expect(screen.getByRole('button', { name: 'Save account' })).toBeDisabled();
});

test('editing a Credit Card shows its settings, keeps its days across kind changes, and saves an Account without them', async () => {
  const user = userEvent.setup();
  const [cash] = await replaceAccounts(liquid('Cash', '15'));
  await setFavoriteAccount(cash);
  await addAccounts({
    name: 'Visa',
    currencyCode: 'USD',
    openingBalance: '-7',
    kind: 'CREDIT_CARD',
    card: { parentAccountId: cash, statementDay: 20, dueDay: 5 },
  });
  await renderWithQueries(<AccountsScreen />);
  await user.press(await screen.findByRole('button', { name: 'Visa' }));
  await user.press(screen.getByRole('button', { name: 'Edit details' }));
  expect(screen.getByRole('radio', { name: 'Credit card' })).toBeChecked();
  expect(screen.getByLabelText('Opening amount owed')).toHaveDisplayValue('7');
  expect(screen.getByRole('button', { name: 'Cash, USD, favorite' })).toBeSelected();
  expect(screen.getByLabelText('Statement day')).toHaveDisplayValue('20');
  expect(screen.getByLabelText('Due day')).toHaveDisplayValue('5');

  await user.press(screen.getByRole('radio', { name: 'Account' }));
  expect(screen.queryByLabelText('Statement day')).not.toBeOnTheScreen();
  await user.press(screen.getByRole('radio', { name: 'Credit card' }));
  expect(screen.getByLabelText('Statement day')).toHaveDisplayValue('20');
  expect(screen.getByLabelText('Due day')).toHaveDisplayValue('5');
  expect(screen.getByRole('button', { name: 'Cash, USD, favorite' })).not.toBeSelected();
  await user.press(screen.getByRole('radio', { name: 'Account' }));
  await user.press(screen.getByRole('button', { name: 'Save account' }));

  await waitFor(() => expect(screen.queryByText('Credit cards')).not.toBeOnTheScreen());
  const saved = await storedAccount('Visa');
  expect(saved).toMatchObject({ currencyCode: 'USD', openingBalanceMinor: -700, kind: 'LIQUID' });
  expect(saved).not.toHaveProperty('card');
});

test('separates Credit cards from Cash & banks and offers Settle bill in Actions sheet', async () => {
  const user = userEvent.setup();
  const [cash] = await replaceAccounts(liquid('Cash', '15'));
  await setFavoriteAccount(cash);
  const [card] = await addAccounts(creditCard('Bank', null, '-7'));
  await renderWithQueries(<AccountsScreen />);
  expect(await screen.findByText('Credit cards')).toBeOnTheScreen();
  expect(screen.getByText('$7.00 billed')).toBeOnTheScreen();
  expect(screen.getAllByText('$15.00')).toHaveLength(2);

  await user.press(screen.getByRole('button', { name: 'Bank' }));
  await user.press(screen.getByRole('button', { name: 'Settle bill ($7.00)' }));
  expect(mockPush).toHaveBeenCalledWith({
    pathname: '/quick-add',
    params: { mode: 'TRANSFER', accountId: String(cash), toId: String(card), amountMinor: '700' },
  });
});

test('a card with spending only after its last statement date shows None yet and its first statement', async () => {
  const [card] = await replaceAccounts(
    creditCard('Visa', null, '0', { statementDay: 10, dueDay: 5 }),
  );
  await addExpense(card, 700, new Date(2026, 2, 15, 12));
  await renderWithQueries(
    <QueryTimeContext value={new Date(2026, 2, 20, 12)}>
      <AccountsScreen />
    </QueryTimeContext>,
  );
  const row = await screen.findByRole('button', { name: 'Visa' });
  expect(within(row).getByText('None yet')).toBeOnTheScreen();
  expect(within(row).getByText('First statement 2026-04-10 · Unbilled $7.00')).toBeOnTheScreen();
});

test('card rows show an overdue Bill, a settled Bill and a credit', async () => {
  const days = { statementDay: 10, dueDay: 15 };
  const [visa, amex] = await replaceAccounts(
    creditCard('Visa', null, '-70', days),
    creditCard('Amex', null, '5', days),
    creditCard('Mastercard', null, '3', days),
  );
  const afterStatement = new Date(2026, 2, 12, 12);
  await addExpense(visa, 4000, afterStatement);
  await addExpense(amex, 800, afterStatement);
  await renderWithQueries(
    <QueryTimeContext value={new Date(2026, 2, 20, 12)}>
      <AccountsScreen />
    </QueryTimeContext>,
  );
  const overdue = within(await screen.findByRole('button', { name: 'Visa' }));
  expect(overdue.getByText('$70.00')).toBeOnTheScreen();
  expect(overdue.getByText('Total $110.00')).toBeOnTheScreen();
  expect(overdue.getByText('Overdue 2026-03-15 · Unbilled $40.00')).toBeOnTheScreen();
  const settled = within(screen.getByRole('button', { name: 'Amex' }));
  expect(settled.getByText('Settled')).toBeOnTheScreen();
  expect(settled.getByText('Settled · Unbilled $3.00')).toBeOnTheScreen();
  const credit = within(screen.getByRole('button', { name: 'Mastercard' }));
  expect(credit.getByText('$3.00')).toBeOnTheScreen();
  expect(credit.getByText('Credit · $3.00')).toBeOnTheScreen();
});

test('a card with no statement day and nothing owed shows Settled and only its Currency', async () => {
  await replaceAccounts(creditCard('Visa', null, '0', { dueDay: 15 }));
  await renderWithQueries(<AccountsScreen />);
  const row = within(await screen.findByRole('button', { name: 'Visa' }));
  expect(row.getByText('Settled')).toBeOnTheScreen();
  expect(row.getByText('USD')).toBeOnTheScreen();
});

test('creating an Investment frames it as a pooled bucket with an Already invested balance', async () => {
  const user = userEvent.setup();
  await replaceAccounts(liquid('Cash', '15'));
  await renderWithQueries(<AccountsScreen />);
  await screen.findByRole('button', { name: 'Cash' });

  await user.press(screen.getByRole('button', { name: 'Add account' }));
  await user.press(screen.getByRole('radio', { name: 'Investment' }));
  expect(screen.getByLabelText('Already invested')).toHaveProp('placeholder', '0');
  expect(
    screen.getByText('Leave 0 if funding via Transfer. Currency is fixed after creation.'),
  ).toBeOnTheScreen();
  await user.type(screen.getByLabelText('Account name'), 'Savings Certificates');
  await user.type(screen.getByLabelText('Currency code'), 'BDT');
  await user.press(screen.getByRole('button', { name: 'Create investment' }));

  expect(await screen.findByText('Investments')).toBeOnTheScreen();
  expect(await storedAccount('Savings Certificates')).toMatchObject({
    currencyCode: 'BDT',
    kind: 'INVESTMENT',
  });
});

test('Actions sheet hides Delete account for used Accounts and deletes empty Accounts with warnings', async () => {
  const user = userEvent.setup();
  const [cash, bank] = await replaceAccounts(liquid('Cash', '15'), liquid('Bank', '250'));
  await addQuickTransaction(
    { type: 'INCOME', amountMinor: 100, accountId: cash, categoryId: null, date: day1, note: null },
    '',
  );
  await setFavoriteAccount(bank);
  await addAccounts(creditCard('Visa', bank));
  await renderWithQueries(<AccountsScreen />);

  await user.press(await screen.findByRole('button', { name: 'Cash' }));
  expect(screen.getByRole('button', { name: 'Archive account' })).toBeOnTheScreen();
  expect(screen.queryByRole('button', { name: 'Delete account' })).not.toBeOnTheScreen();
  await user.press(screen.getByRole('button', { name: 'Close' }));

  await user.press(screen.getByRole('button', { name: 'Bank' }));
  await user.press(screen.getByRole('button', { name: 'Delete account' }));
  expect(screen.getByText('Delete Bank?')).toBeOnTheScreen();
  expect(screen.getByText(/Opening balance of \$250\.00 leaves your totals\./)).toBeOnTheScreen();
  expect(
    screen.getByText(/This is your Quick add favorite\. Another active Account takes over\./),
  ).toBeOnTheScreen();
  expect(
    screen.getByText(/Visa pays from this Account\. That link is cleared\./),
  ).toBeOnTheScreen();
  expect(screen.getByText(/No Transactions use this Account\./)).toBeOnTheScreen();
  expect(screen.getByText(/You cannot undo this\./)).toBeOnTheScreen();

  const write = holdQueries();
  await user.press(screen.getByRole('button', { name: 'Delete' }));
  expect(screen.getByRole('button', { name: 'Cancel' })).toBeDisabled();
  await user.press(screen.getByRole('button', { name: 'Dismiss sheet' }));
  expect(screen.getByText('Delete Bank?')).toBeOnTheScreen();

  await act(async () => write.release());
  await waitFor(() => expect(screen.queryByText('Delete Bank?')).not.toBeOnTheScreen());
  expect(screen.queryByRole('button', { name: 'Bank' })).not.toBeOnTheScreen();
  expect(
    within(screen.getByRole('button', { name: 'Cash' })).getByText('★ Default'),
  ).toBeOnTheScreen();
});

test('a failed delete hides warnings and bullets, shows the error, and offers only Close', async () => {
  const user = userEvent.setup();
  const [, bank] = await replaceAccounts(liquid('Cash'), liquid('Bank', '5'));
  await renderWithQueries(<AccountsScreen />);

  await user.press(await screen.findByRole('button', { name: 'Bank' }));
  await user.press(screen.getByRole('button', { name: 'Delete account' }));
  // A Transaction uses the Account after the screen read it. A public write would refresh the
  // screen, so the test writes to the store directly.
  addTransaction(sqlite, { type: 'INCOME', amountMinor: 100, date: 20000, accountId: bank });
  await user.press(screen.getByRole('button', { name: 'Delete' }));

  expect(
    await screen.findByText(
      /A Transaction now uses this Account, so it cannot be deleted\. Archive it instead\./,
    ),
  ).toBeOnTheScreen();
  expect(screen.queryByText(/Opening balance/)).not.toBeOnTheScreen();
  expect(screen.queryByText(/You cannot undo this\./)).not.toBeOnTheScreen();
  expect(screen.queryByRole('button', { name: 'Delete' })).not.toBeOnTheScreen();
  expect(screen.queryByRole('button', { name: 'Cancel' })).not.toBeOnTheScreen();

  await user.press(screen.getByRole('button', { name: 'Close' }));
  expect(screen.queryByText('Delete Bank?')).not.toBeOnTheScreen();
});

test('after a failed delete, the sheet offers Delete again when it opens again', async () => {
  const user = userEvent.setup();
  await replaceAccounts(liquid('Cash'), liquid('Bank', '0'));
  await renderWithQueries(<AccountsScreen />);
  const openDelete = async () => {
    await user.press(await screen.findByRole('button', { name: 'Bank' }));
    await user.press(screen.getByRole('button', { name: 'Delete account' }));
  };
  await openDelete();
  const stopFailing = failQueries(new Error('Disk full'), { writes: true });
  await user.press(screen.getByRole('button', { name: 'Delete' }));
  expect(await screen.findByText('Disk full')).toBeOnTheScreen();
  stopFailing();
  await user.press(screen.getByRole('button', { name: 'Close' }));

  await openDelete();
  expect(screen.queryByText('Disk full')).not.toBeOnTheScreen();
  await user.press(screen.getByRole('button', { name: 'Delete' }));
  await waitFor(() => expect(screen.queryByRole('button', { name: 'Bank' })).not.toBeOnTheScreen());
});

test('Archived sheet offers Delete account only for empty archived Accounts', async () => {
  const user = userEvent.setup();
  const [bank, cash] = await replaceAccounts(liquid('Bank'), liquid('Cash'));
  await addQuickTransaction(
    { type: 'INCOME', amountMinor: 100, accountId: cash, categoryId: null, date: day1, note: null },
    '',
  );
  await archiveAccount(bank);
  await archiveAccount(cash);
  await renderWithQueries(<AccountsScreen />);

  await user.press(await screen.findByRole('button', { name: 'Archived (2)' }));
  await user.press(screen.getByRole('button', { name: 'Cash, archived' }));
  expect(screen.queryByRole('button', { name: 'Delete account' })).not.toBeOnTheScreen();
  await user.press(screen.getByRole('button', { name: 'Close' }));

  await user.press(screen.getByRole('button', { name: 'Bank, archived' }));
  await user.press(screen.getByRole('button', { name: 'Delete account' }));
  expect(screen.getByText('Delete Bank?')).toBeOnTheScreen();
  await user.press(screen.getByRole('button', { name: 'Delete' }));
  expect(await screen.findByRole('button', { name: 'Archived (1)' })).toBeOnTheScreen();
  expect(screen.queryByRole('button', { name: 'Bank, archived' })).not.toBeOnTheScreen();
});

function AccountsFocusHost() {
  const [, setTick] = useState(0);
  return (
    <>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel="Sync focus"
        onPress={() => setTick((n) => n + 1)}
      />
      <TabFocusProvider>
        <AccountsScreen />
      </TabFocusProvider>
    </>
  );
}

test('unfocused Accounts tab skips refetches on data change and refetches when focus returns', async () => {
  const user = userEvent.setup();
  const [, oldCard] = await replaceAccounts(liquid('Bank'), liquid('Old'));
  await archiveAccount(oldCard);
  const view = await renderWithQueries(<AccountsFocusHost />);
  await screen.findByRole('button', { name: 'Bank' });
  await user.press(screen.getByRole('button', { name: 'Archived (1)' }));
  expect(screen.getByRole('button', { name: 'Old, archived' })).toBeOnTheScreen();
  expect(screen.getByText('Nothing lent or borrowed yet')).toBeOnTheScreen();
  expect(screen.queryByText('0 people')).not.toBeOnTheScreen();
  await waitFor(() => expect(view.client.isFetching()).toBe(0));

  mockFocused = false;
  await user.press(screen.getByRole('button', { name: 'Sync focus' }));
  const accountRefresh = holdQueriesAfterNextCommit();
  await act(async () => {
    await createAccount(liquid('Cash'));
  });
  expect(view.client.isFetching()).toBe(0);
  await act(async () => accountRefresh.release());

  const personRefresh = holdQueriesAfterNextCommit();
  await act(async () => {
    await createPerson('Sam');
  });
  expect(view.client.isFetching()).toBe(0);
  expect(screen.queryByRole('button', { name: 'Cash' })).not.toBeOnTheScreen();
  expect(screen.getByText('Nothing lent or borrowed yet')).toBeOnTheScreen();
  expect(screen.queryByText('1 person')).not.toBeOnTheScreen();
  await act(async () => personRefresh.release());

  const refresh = holdQueries();
  try {
    mockFocused = true;
    await user.press(screen.getByRole('button', { name: 'Sync focus' }));
    await waitFor(() => expect(view.client.isFetching()).toBe(2));
    expect(screen.getByRole('button', { name: 'Bank' })).toBeEnabled();
    expect(screen.getByRole('button', { name: 'Old, archived' })).toBeEnabled();
  } finally {
    await act(async () => refresh.release());
  }
  expect(await screen.findByRole('button', { name: 'Cash' })).toBeOnTheScreen();
  expect(await screen.findByText('1 person')).toBeOnTheScreen();
});

test('returning focus to Accounts without a data change does not refetch or disable rows', async () => {
  const user = userEvent.setup();
  await replaceAccounts(liquid('Bank'));
  const view = await renderWithQueries(<AccountsFocusHost />);
  await screen.findByRole('button', { name: 'Bank' });
  await waitFor(() => expect(view.client.isFetching()).toBe(0));

  mockFocused = false;
  await user.press(screen.getByRole('button', { name: 'Sync focus' }));
  // Past useSuspenseQuery's 1 s minimum stale window.
  const dateNow = jest.spyOn(Date, 'now').mockReturnValue(Date.now() + 2_000);
  const read = holdQueries();
  try {
    mockFocused = true;
    await user.press(screen.getByRole('button', { name: 'Sync focus' }));
    await act(async () => new Promise((resolve) => setTimeout(resolve, 0)));

    expect(view.client.isFetching()).toBe(0);
    expect(screen.getByRole('button', { name: 'Bank' })).toBeEnabled();
  } finally {
    dateNow.mockRestore();
    await act(async () => read.release());
  }
});
