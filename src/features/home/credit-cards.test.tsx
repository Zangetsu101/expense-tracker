import { screen, userEvent, within, waitFor } from '@testing-library/react-native';
import { router } from 'expo-router';
import { epochDay } from '@/lib/database';
import { QueryTimeContext } from '@/lib/query-time';
import { renderWithQueries } from '@/test/render-with-queries';
import { homeDeckData, homeListPage, homePace, homeTrend } from './read-home';
import type { DeckCreditCard, DeckAccount } from './deck';
import type { DisplayRate } from '@/lib/display-rate';
import HomeScreen from './screen';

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
jest.mock('@/components/app-sheet', () => {
  const { View, Pressable } = jest.requireActual<typeof import('react-native')>('react-native');
  return {
    AppSheet: ({ children, onDismiss }: import('@/components/app-sheet').AppSheetProps) => (
      <View>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel="Dismiss sheet"
          onPress={onDismiss}
        />
        {children}
      </View>
    ),
  };
});
jest.mock('expo-symbols', () => ({ SymbolView: () => null }));
jest.mock('react-native-safe-area-context', () => ({ useSafeAreaInsets: () => ({ bottom: 0 }) }));
jest.mock('react-native-worklets', () => jest.requireActual('react-native-worklets/src/mock'));
jest.mock('react-native-reanimated', () => ({
  ...jest.requireActual('react-native-reanimated/mock'),
  useReducedMotion: () => false,
}));
jest.mock('@/lib/drive-backup-adapter', () => ({
  driveBackups: { status: async () => ({ status: 'disconnected' }) },
}));
jest.mock('@/lib/backup-background-task', () => ({ subscribeBackupSchedule: () => () => {} }));
jest.mock('./read-home', () => ({
  homeDeckData: jest.fn(),
  homeListPage: jest.fn(),
  homePace: jest.fn(),
  homeTrend: jest.fn(),
  homeSearch: jest.fn(async () => []),
  savePeriodSetting: jest.fn(),
}));

const bank: DeckAccount = {
  id: 1,
  name: 'Bank',
  currencyCode: 'BDT',
  balanceMinor: 30000,
  isFavorite: 1,
  archived: false,
  lastUsedDay: null,
  kind: 'LIQUID',
};
const cash: DeckAccount = { ...bank, id: 6, name: 'Cash', balanceMinor: 5000, isFavorite: 0 };
const visa: DeckCreditCard = {
  id: 2,
  name: 'Visa',
  currencyCode: 'BDT',
  balanceMinor: -11000,
  isFavorite: 0,
  archived: false,
  lastUsedDay: null,
  kind: 'CREDIT_CARD',
  card: { parentAccountId: 1, statementDay: 24, dueDay: 9 },
  bill: {
    accountId: 2,
    parentAccountId: 1,
    statementDay: 24,
    dueDay: 9,
    billMinor: 7000,
    owedMinor: 11000,
    unbilledMinor: 4000,
    creditMinor: 0,
    statementMinor: 9000,
    beforeFirstStatement: false,
    statementDate: epochDay(new Date(2026, 9, 24)),
    nextStatementDate: epochDay(new Date(2026, 10, 24)),
    dueDate: epochDay(new Date(2026, 10, 9)),
    overdue: true,
  },
};
const newCard: DeckCreditCard = {
  ...visa,
  balanceMinor: -1200,
  bill: {
    ...visa.bill,
    billMinor: 0,
    owedMinor: 1200,
    unbilledMinor: 1200,
    statementMinor: 0,
    beforeFirstStatement: true,
    overdue: false,
  },
};
const period = { range: 'month', monthStart: 1 } as const;

function deck(accounts: DeckAccount[], displayRate: DisplayRate | null = null) {
  const allCurrencies = [...new Set(accounts.map((account) => account.currencyCode))];
  jest.mocked(homeDeckData).mockResolvedValue({ accounts, allCurrencies, displayRate, period });
}

beforeEach(() => {
  deck([bank, visa]);
  jest.mocked(homeListPage).mockResolvedValue({
    periods: [{ period: { start: 20000, end: 20001, label: 'November' }, rows: [] }],
    firstDay: null,
    next: null,
  });
  jest.mocked(homePace).mockResolvedValue([]);
  jest.mocked(homeTrend).mockResolvedValue([30000, 30000]);
});
async function renderHome() {
  await renderWithQueries(
    <QueryTimeContext value={new Date(2026, 10, 14)}>
      <HomeScreen />
    </QueryTimeContext>,
  );
}

test('the card shows all owed, the Bill left after a part payment, and spending not billed yet', async () => {
  const user = userEvent.setup();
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
    params: { mode: 'TRANSFER', accountId: '1', toId: '2', amountMinor: '7000' },
  });
});

test('a card without a default source settles from a Liquid Account, not from another card', async () => {
  const user = userEvent.setup();
  const amex: DeckCreditCard = {
    ...newCard,
    id: 8,
    name: 'Amex',
    card: { ...newCard.card, parentAccountId: null },
    bill: { ...newCard.bill, accountId: 8, parentAccountId: null },
  };
  const unpaid = {
    ...visa,
    card: { ...visa.card, parentAccountId: null },
    bill: { ...visa.bill, parentAccountId: null },
  };
  deck([amex, bank, unpaid]);
  await renderHome();
  const card = await screen.findByLabelText('Visa');
  await user.press(within(card).getByRole('button', { name: 'Settle Visa' }));
  expect(router.push).toHaveBeenCalledWith({
    pathname: '/quick-add',
    params: { mode: 'TRANSFER', accountId: '1', toId: '2', amountMinor: '7000' },
  });
});

test('a new card with spending only after its last statement shows the amount owed and no Bill yet', async () => {
  deck([bank, newCard]);
  await renderHome();
  const card = await screen.findByLabelText('Visa');
  expect(within(card).getByLabelText('৳12.00')).toBeOnTheScreen();
  expect(within(card).getByText('None yet')).toBeOnTheScreen();
  expect(within(card).getByText('First statement 24 Nov')).toBeOnTheScreen();
  expect(within(card).getByText('৳12.00')).toBeOnTheScreen();
  expect(within(card).queryByText(/Due|Overdue/)).not.toBeOnTheScreen();
});

test('a settled Bill stays visible while new spending is not billed yet', async () => {
  deck([
    bank,
    {
      ...visa,
      balanceMinor: -4000,
      bill: { ...visa.bill, billMinor: 0, owedMinor: 4000, overdue: false },
    },
  ]);
  await renderHome();
  const card = await screen.findByLabelText('Visa');
  expect(within(card).getByLabelText('৳40.00')).toBeOnTheScreen();
  expect(within(card).getByText('Bill 24 Oct')).toBeOnTheScreen();
  expect(within(card).getByText('Settled ✓')).toBeOnTheScreen();
  expect(within(card).getByText('Statement 24 Nov')).toBeOnTheScreen();
});

test('a statement with nothing owed shows its Bill as settled', async () => {
  deck([
    bank,
    {
      ...visa,
      balanceMinor: -4000,
      bill: { ...visa.bill, billMinor: 0, owedMinor: 4000, statementMinor: 0, overdue: false },
    },
  ]);
  await renderHome();
  const card = await screen.findByLabelText('Visa');
  expect(within(card).getByText('Settled ✓')).toBeOnTheScreen();
  expect(within(card).queryByText('None')).not.toBeOnTheScreen();
});

test('with a due day and no statement day, the Bill shows its due date and says that no statement day is set', async () => {
  deck([
    bank,
    {
      ...visa,
      bill: {
        ...visa.bill,
        statementDay: null,
        statementDate: null,
        nextStatementDate: null,
        billMinor: 11000,
        unbilledMinor: 0,
        statementMinor: 0,
      },
    },
  ]);
  await renderHome();
  const card = await screen.findByLabelText('Visa');
  expect(within(card).getByText('Overdue since 9 Nov · no statement day set')).toBeOnTheScreen();
  expect(within(card).queryByText('Not billed yet')).not.toBeOnTheScreen();
});

test('without a due day the Bill says so', async () => {
  deck([bank, { ...visa, bill: { ...visa.bill, dueDay: null, dueDate: null, overdue: false } }]);
  await renderHome();
  expect(
    within(await screen.findByLabelText('Visa')).getByText(
      'No due day set · ৳20.00 paid of ৳90.00',
    ),
  ).toBeOnTheScreen();
});

test('without a statement day all owed is the Bill and nothing is waiting to be billed', async () => {
  deck([
    bank,
    {
      ...visa,
      bill: {
        ...visa.bill,
        statementDay: null,
        dueDay: null,
        statementDate: null,
        nextStatementDate: null,
        dueDate: null,
        billMinor: 11000,
        unbilledMinor: 0,
        statementMinor: 0,
        overdue: false,
      },
    },
  ]);
  await renderHome();
  const card = await screen.findByLabelText('Visa');
  expect(within(card).getByText('Bill')).toBeOnTheScreen();
  expect(within(card).getByText('All owed is billed · no statement day set')).toBeOnTheScreen();
  expect(within(card).queryByText('Not billed yet')).not.toBeOnTheScreen();
});

test('shows overpayment as credit, excludes it from cash and offers no settlement', async () => {
  deck([
    bank,
    {
      ...visa,
      balanceMinor: 5000,
      bill: {
        ...visa.bill,
        billMinor: 0,
        owedMinor: 0,
        unbilledMinor: 0,
        creditMinor: 5000,
        overdue: false,
      },
    },
  ]);
  await renderHome();
  const all = await screen.findByLabelText('All accounts');
  expect(within(all).getByLabelText('৳300.00')).toBeOnTheScreen();
  expect(within(all).queryByText(/after cards/)).not.toBeOnTheScreen();
  const card = screen.getByLabelText('Visa');
  expect(within(card).getByText('Credit')).toBeOnTheScreen();
  expect(within(card).getByLabelText('৳50.00')).toBeOnTheScreen();
  expect(screen.queryByRole('button', { name: 'Settle Visa' })).not.toBeOnTheScreen();
});

test('the parent and All accounts show what is left after cards, also with nothing billed yet', async () => {
  deck([bank, cash, newCard]);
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

test('the after-cards line shows the Bill that is due apart from spending not billed yet', async () => {
  await renderHome();
  const parent = await screen.findByLabelText('Bank');
  expect(within(parent).getByRole('button', { name: '৳190.00 after cards' })).toBeOnTheScreen();
  expect(
    within(parent).getByText('−৳70.00 overdue since 9 Nov · −৳40.00 not billed'),
  ).toBeOnTheScreen();
});

test('with one card, a tap on the after-cards line moves Home to that card', async () => {
  const user = userEvent.setup();
  await renderHome();
  const all = await screen.findByLabelText('All accounts');
  await user.press(within(all).getByRole('button', { name: '৳190.00 after cards' }));
  expect(await screen.findByRole('button', { name: 'Visa, choose account' })).toBeOnTheScreen();
});

test('sums cards once per Currency without a Display Rate, and lists two cards in a sheet', async () => {
  const user = userEvent.setup();
  const usdParent = { ...bank, id: 3, name: 'USD bank', currencyCode: 'USD', isFavorite: 0 };
  const first = {
    ...visa,
    id: 4,
    name: 'First card',
    currencyCode: 'USD',
    bill: { ...visa.bill, accountId: 4, parentAccountId: 3, billMinor: 1000 },
  };
  const second = {
    ...newCard,
    id: 5,
    name: 'Second card',
    currencyCode: 'USD',
    bill: { ...newCard.bill, accountId: 5, parentAccountId: 3 },
  };
  deck([bank, usdParent, first, second]);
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
      params: { mode: 'TRANSFER', accountId: '3', toId: '5', amountMinor: '1200' },
    }),
  );
});

test('converts what is owed on foreign-currency cards using Display Rate', async () => {
  deck([bank, { ...visa, currencyCode: 'USD', bill: { ...visa.bill, parentAccountId: null } }], {
    base: 'USD',
    quote: 'BDT',
    rate: 120,
  });
  await renderHome();
  const all = await screen.findByLabelText('All accounts');
  expect(within(all).getByRole('button', { name: '≈ −৳12,900.00 after cards' })).toBeOnTheScreen();
});

test('Settle keeps a parent in another Currency and passes the Bill in the card Currency', async () => {
  const user = userEvent.setup();
  deck([bank, { ...visa, currencyCode: 'USD' }]);
  await renderHome();
  const card = await screen.findByLabelText('Visa');
  await user.press(within(card).getByRole('button', { name: 'Settle Visa' }));
  expect(router.push).toHaveBeenCalledWith({
    pathname: '/quick-add',
    params: { mode: 'TRANSFER', accountId: '1', toId: '2', amountMinor: '7000' },
  });
});

test('without one total for the Accounts, All accounts converts what is owed on cards', async () => {
  const euro = { ...bank, id: 7, name: 'Euro', currencyCode: 'EUR', isFavorite: 0 };
  const usdCard = {
    ...newCard,
    id: 8,
    name: 'USD card',
    currencyCode: 'USD',
    bill: { ...newCard.bill, accountId: 8, parentAccountId: null },
  };
  deck([bank, euro, visa, usdCard], { base: 'USD', quote: 'BDT', rate: 100 });
  await renderHome();
  const all = await screen.findByLabelText('All accounts');
  expect(within(all).getByRole('button', { name: '≈ ৳1,310.00 on cards' })).toBeOnTheScreen();
  expect(
    within(all).getByText('−৳70.00 overdue since 9 Nov · −৳1,240.00 not billed'),
  ).toBeOnTheScreen();
});
