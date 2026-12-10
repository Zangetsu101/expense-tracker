import { act, screen, userEvent, within } from '@testing-library/react-native';
import { router } from 'expo-router';
import { epochDay } from '@/lib/database';
import { createPerson, type LendingInput } from '@/lib/lending';
import { addLending, liquid, replaceAccounts } from '@/test/app-data';
import { failQueries, failReadsAfterNextCommit, holdQueries } from '@/test/expo-sqlite-stand-in';
import { freshDatabase } from '@/test/fresh-database';
import { renderWithQueries } from '@/test/render-with-queries';
import LendingScreen from './overview-screen';

jest.mock('expo-sqlite', () => jest.requireActual('@/test/expo-sqlite-stand-in'));
jest.mock('expo-router', () => ({ router: { push: jest.fn() }, Stack: { Screen: () => null } }));

const now = new Date(2026, 10, 14, 12);
let wallet: number;

beforeEach(async () => {
  // A write rejects a date after today. The fake clock runs on, so waits still end.
  jest.useFakeTimers({ now, advanceTimers: true });
  jest.mocked(router.push).mockReset();
  await freshDatabase();
  [wallet] = await replaceAccounts(liquid('Wallet', '100', 'USD'));
});
afterEach(() => jest.useRealTimers());

/** Saves an entry from the Wallet today. */
const lend = (personId: number, kind: LendingInput['kind'], amountMinor: number) =>
  addLending({
    personId,
    kind,
    amountMinor,
    date: epochDay(now),
    note: null,
    accountId: wallet,
  });

/** Saves Rafi, who owes $30.00. */
async function addRafi() {
  const rafi = await createPerson('Rafi');
  await lend(rafi.id, 'LEND', 3000);
  return rafi;
}

test('the overview shows the skeleton until its totals and people can appear together', async () => {
  await addRafi();
  const read = holdQueries();
  await renderWithQueries(<LendingScreen />);
  expect(screen.getByLabelText('Loading lending')).toBeOnTheScreen();
  await act(async () => read.release());
  expect(await screen.findByText('Owed to you')).toBeOnTheScreen();
  expect(screen.queryByLabelText('Loading lending')).not.toBeOnTheScreen();
  expect(screen.getByRole('button', { name: 'Rafi, Owes you · Today' })).toBeOnTheScreen();
});

test('open people sort by balance, followed by settled people', async () => {
  const user = userEvent.setup();
  const rafi = await addRafi();
  const sam = await createPerson('Sam');
  await lend(sam.id, 'BORROW', 8000);
  const kai = await createPerson('Kai');
  await lend(kai.id, 'LEND', 500);
  await lend(kai.id, 'RECEIVE_REPAYMENT', 500);
  await createPerson('Ana');
  await renderWithQueries(<LendingScreen />);
  await screen.findByText('People');
  expect(screen.getAllByRole('button').map((button) => button.props.accessibilityLabel)).toEqual([
    'Sam, You owe · Today',
    'Rafi, Owes you · Today',
    'Ana, Settled',
    'Kai, Settled',
    'Add entry',
  ]);
  expect(
    within(screen.getByRole('button', { name: 'Rafi, Owes you · Today' })).getByText('$30.00'),
  ).toBeOnTheScreen();
  expect(
    within(screen.getByRole('button', { name: 'Sam, You owe · Today' })).getByText('$80.00'),
  ).toBeOnTheScreen();
  // The summary shows each total once more.
  expect(screen.getAllByText('$30.00')).toHaveLength(2);
  expect(screen.getAllByText('$80.00')).toHaveLength(2);
  await user.press(screen.getByRole('button', { name: 'Rafi, Owes you · Today' }));
  expect(router.push).toHaveBeenLastCalledWith({
    pathname: '/accounts/lending/person',
    params: { id: String(rafi.id), name: 'Rafi' },
  });
});

test('Retry recovers a failed load and a failed refresh keeps the people visible', async () => {
  const user = userEvent.setup();
  const rafi = await addRafi();
  const stopFailing = failQueries(new Error('Read failed'));
  await renderWithQueries(<LendingScreen />);
  expect(await screen.findByText('Could not load lending')).toBeOnTheScreen();
  stopFailing();
  await user.press(screen.getByRole('button', { name: 'Retry' }));
  expect(await screen.findByText('Rafi')).toBeOnTheScreen();

  const stopRefreshFailing = failReadsAfterNextCommit(new Error('Refresh failed'));
  await act(() => lend(rafi.id, 'RECEIVE_REPAYMENT', 3000));
  expect(await screen.findByText('Could not refresh lending')).toBeOnTheScreen();
  expect(screen.getByRole('button', { name: 'Rafi, Owes you · Today' })).toBeOnTheScreen();
  stopRefreshFailing();
  await user.press(screen.getByRole('button', { name: 'Retry' }));
  expect(await screen.findByRole('button', { name: 'Rafi, Settled' })).toBeOnTheScreen();
  expect(screen.queryByText('Could not refresh lending')).not.toBeOnTheScreen();
});

test('with no saved people the overview offers the first entry', async () => {
  const user = userEvent.setup();
  await renderWithQueries(<LendingScreen />);
  expect(await screen.findByText('No lending or borrowing yet')).toBeOnTheScreen();
  await user.press(screen.getByRole('button', { name: 'Add entry' }));
  expect(router.push).toHaveBeenLastCalledWith({
    pathname: '/quick-add',
    params: { mode: 'PERSON' },
  });
});
