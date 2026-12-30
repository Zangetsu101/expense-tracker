import { createContext, useState, type ReactNode } from 'react';
import { act, screen, userEvent, waitFor } from '@testing-library/react-native';
import { Pressable } from 'react-native';
import { router } from 'expo-router';
import { epochDay } from '@/lib/database';
import { createPerson, loadPersonLedger, type LendingInput, type Person } from '@/lib/lending';
import { addLending, liquid, replaceAccounts } from '@/test/app-data';
import { failQueries, failReadsAfterNextCommit, holdQueries } from '@/test/expo-sqlite-stand-in';
import { freshDatabase } from '@/test/fresh-database';
import { renderWithQueries } from '@/test/render-with-queries';
import PersonScreen from './person-screen';

jest.mock('expo-sqlite', () => jest.requireActual('@/test/expo-sqlite-stand-in'));

const MockParamsContext = createContext<{ id?: string; name?: string }>({});
let mockTitle: string | undefined;
jest.mock('expo-router', () => ({
  router: { push: jest.fn(), setParams: jest.fn() },
  useLocalSearchParams: () =>
    jest.requireActual<typeof import('react')>('react').use(MockParamsContext),
  Stack: {
    Screen: ({ options }: { options?: { title?: string; headerRight?: () => ReactNode } }) => {
      mockTitle = options?.title;
      return options?.headerRight?.() ?? null;
    },
  },
}));
jest.mock('@expo/ui', () => {
  const { View } = jest.requireActual<typeof import('react-native')>('react-native');
  const Box = ({ children }: { children: ReactNode }) => <View>{children}</View>;
  return { BottomSheet: Box, Host: Box, RNHostView: Box };
});

const now = new Date(2026, 10, 14, 12);
let cash: number;
let rafi: Person;
let sam: Person;

/** Saves an entry from Cash today. */
const lend = (personId: number, kind: LendingInput['kind'], amountMinor: number, note: string) =>
  addLending({ personId, kind, amountMinor, date: epochDay(now), note, accountId: cash });

beforeEach(async () => {
  // A write rejects a date after today. The fake clock runs on, so waits still end.
  jest.useFakeTimers({ now, advanceTimers: true });
  jest.mocked(router.push).mockReset();
  jest.mocked(router.setParams).mockReset();
  mockTitle = undefined;
  await freshDatabase();
  [cash] = await replaceAccounts(liquid('Cash', '100', 'USD'));
  rafi = await createPerson('Rafi');
  sam = await createPerson('Sam');
  await lend(rafi.id, 'LEND', 2500, 'Lunch money');
});
afterEach(() => jest.useRealTimers());

/** Renders the screen with a route param that a test button can change. */
function Route({ initialId }: { initialId: number }) {
  const [id, setId] = useState(initialId);
  return (
    <MockParamsContext
      value={{ id: String(id), name: [rafi, sam].find((person) => person.id === id)?.name }}
    >
      <Pressable
        accessibilityRole="button"
        accessibilityLabel="Open Sam"
        onPress={() => setId(sam.id)}
      />
      <Pressable
        accessibilityRole="button"
        accessibilityLabel="Open Rafi"
        onPress={() => setId(rafi.id)}
      />
      <PersonScreen />
    </MockParamsContext>
  );
}

async function renderScreen(id = rafi.id) {
  const view = await renderWithQueries(<Route initialId={id} />);
  return view;
}

test('first load shows a skeleton with the route name, then the ledger', async () => {
  const read = holdQueries();
  await renderScreen();

  expect(screen.getByLabelText('Loading person')).toBeOnTheScreen();
  expect(mockTitle).toBe('Rafi');
  await act(async () => read.release());

  expect(await screen.findByText('Owes you · USD')).toBeOnTheScreen();
  expect(screen.queryByLabelText('Loading person')).not.toBeOnTheScreen();
  expect(mockTitle).toBe('Rafi');
  expect(screen.getByText('−$25.00')).toBeOnTheScreen();
  expect(screen.getByText(/Lunch money/)).toBeOnTheScreen();
});

test('a failed load shows an error, and Retry shows the ledger', async () => {
  const user = userEvent.setup();
  const stopFailing = failQueries(new Error('Read failed'));
  await renderScreen();

  expect(await screen.findByText('Could not load this person')).toBeOnTheScreen();
  expect(mockTitle).toBe('Rafi');
  stopFailing();
  await user.press(screen.getByRole('button', { name: 'Retry' }));

  expect(await screen.findByText(/Lunch money/)).toBeOnTheScreen();
  expect(screen.queryByText('Could not load this person')).not.toBeOnTheScreen();
});

test('an unknown person shows the error', async () => {
  await renderScreen(9999);

  expect(await screen.findByText('Could not load this person')).toBeOnTheScreen();
});

test('a failed refresh keeps the ledger and shows an alert with Retry', async () => {
  const user = userEvent.setup();
  await renderScreen();
  await screen.findByText(/Lunch money/);

  const stopFailing = failReadsAfterNextCommit(new Error('Refresh failed'));
  await act(() => lend(rafi.id, 'LEND', 500, 'Taxi'));

  expect(await screen.findByText('Could not refresh this person')).toBeOnTheScreen();
  expect(screen.getByText(/Lunch money/)).toBeOnTheScreen();
  expect(screen.queryByText(/Taxi/)).not.toBeOnTheScreen();
  stopFailing();
  await user.press(screen.getByRole('button', { name: 'Retry' }));

  expect(await screen.findByText(/Taxi/)).toBeOnTheScreen();
  expect(screen.queryByText('Could not refresh this person')).not.toBeOnTheScreen();
});

test('a data change shows new entries and the new balance', async () => {
  await renderScreen();
  await screen.findByText(/Lunch money/);

  await act(() => lend(rafi.id, 'RECEIVE_REPAYMENT', 1000, 'Taxi'));

  expect(await screen.findByText(/Taxi/)).toBeOnTheScreen();
  expect(screen.getByText(/Lunch money/)).toBeOnTheScreen();
  expect(screen.getByText('$10.00 repaid of $25.00')).toBeOnTheScreen();
});

test('Add entry opens Quick add and a history row opens Receipt', async () => {
  const user = userEvent.setup();
  const [entry] = (await loadPersonLedger(rafi.id)).entries;
  await renderScreen();
  await user.press(await screen.findByRole('button', { name: 'Add entry' }));
  expect(router.push).toHaveBeenLastCalledWith({
    pathname: '/quick-add',
    params: { mode: 'PERSON', personId: rafi.id },
  });
  await user.press(screen.getByRole('button', { name: 'Lent, Cash · Lunch money' }));
  expect(router.push).toHaveBeenLastCalledWith({
    pathname: '/transaction/[id]',
    params: { id: entry.transactionId },
  });
});

test('a person change during a pending read shows the new person, not the old one', async () => {
  const user = userEvent.setup();
  await lend(sam.id, 'BORROW', 700, 'Bus fare');
  const read = holdQueries();
  await renderScreen();
  expect(screen.getByLabelText('Loading person')).toBeOnTheScreen();

  await user.press(screen.getByRole('button', { name: 'Open Sam' }));
  expect(screen.getByLabelText('Loading person')).toBeOnTheScreen();
  await act(async () => read.release());

  expect(await screen.findByText(/Bus fare/)).toBeOnTheScreen();
  expect(screen.queryByText(/Lunch money/)).not.toBeOnTheScreen();
  expect(mockTitle).toBe('Sam');
});

test('a return to a person whose read failed reads again', async () => {
  const user = userEvent.setup();
  const stopFailing = failQueries(new Error('Read failed'));
  await renderScreen();
  expect(await screen.findByText('Could not load this person')).toBeOnTheScreen();
  stopFailing();

  await user.press(screen.getByRole('button', { name: 'Open Sam' }));
  expect(await screen.findByText('No entries yet')).toBeOnTheScreen();

  await user.press(screen.getByRole('button', { name: 'Open Rafi' }));

  expect(await screen.findByText(/Lunch money/)).toBeOnTheScreen();
  expect(screen.queryByText('Could not load this person')).not.toBeOnTheScreen();
});

test('a balance offers its direction actions and a write-off starts at the open amount', async () => {
  const user = userEvent.setup();
  await renderScreen();
  await user.press(await screen.findByRole('button', { name: /Owes you · USD/ }));
  expect(screen.getByRole('button', { name: 'Receive repayment' })).toBeOnTheScreen();
  expect(screen.getByRole('button', { name: 'Lend more' })).toBeOnTheScreen();
  await user.press(screen.getByRole('button', { name: 'Write off what they owe' }));
  expect(screen.getByLabelText('Amount')).toHaveDisplayValue('25.00');
  await user.clear(screen.getByLabelText('Amount'));
  await user.type(screen.getByLabelText('Amount'), '12');
  await user.press(screen.getByRole('button', { name: 'Write off $12.00' }));

  expect(await screen.findByText('$0.00 repaid · $12.00 written off of $25.00')).toBeOnTheScreen();
  const { entries, totals } = await loadPersonLedger(rafi.id);
  expect(entries.find((entry) => entry.kind === 'WRITE_OFF_LENT')).toMatchObject({
    currencyCode: 'USD',
    amountMinor: 1200,
  });
  expect(totals).toMatchObject([
    { direction: 'LENT', writtenOffMinor: 1200, outstandingMinor: 1300 },
  ]);
});

test.each([
  ['LENT', 'Receive repayment', 'RECEIVE_REPAYMENT'],
  ['LENT', 'Lend more', 'LEND'],
  ['BORROWED', 'Repay', 'REPAY'],
  ['BORROWED', 'Borrow more', 'BORROW'],
])('a %s balance: %s closes the sheet and opens Quick add', async (direction, label, action) => {
  const user = userEvent.setup();
  await lend(sam.id, direction === 'LENT' ? 'LEND' : 'BORROW', 900, 'Taxi');
  await renderScreen(sam.id);
  await user.press(await screen.findByRole('button', { name: /(Owes you|You owe) · USD/ }));
  await user.press(screen.getByRole('button', { name: label }));
  expect(router.push).toHaveBeenCalledWith({
    pathname: '/quick-add',
    params: { personId: sam.id, mode: 'PERSON', action, currency: 'USD' },
  });
  expect(screen.queryByRole('button', { name: 'Dismiss sheet' })).not.toBeOnTheScreen();
});

test('a write-off of a debt lowers what the user owes', async () => {
  const user = userEvent.setup();
  await lend(sam.id, 'BORROW', 900, 'Taxi');
  await renderScreen(sam.id);
  await user.press(await screen.findByRole('button', { name: /You owe · USD/ }));
  await user.press(screen.getByRole('button', { name: 'Write off what you owe' }));
  await user.clear(screen.getByLabelText('Amount'));
  await user.type(screen.getByLabelText('Amount'), '4');
  await user.press(screen.getByRole('button', { name: 'Write off $4.00' }));
  expect(await screen.findByText('$0.00 repaid · $4.00 written off of $9.00')).toBeOnTheScreen();
  expect((await loadPersonLedger(sam.id)).totals).toMatchObject([
    { direction: 'BORROWED', writtenOffMinor: 400, outstandingMinor: 500 },
  ]);
});

test('the person menu renames the existing person', async () => {
  const user = userEvent.setup();
  await renderScreen();
  await user.press(await screen.findByRole('button', { name: 'Person options' }));
  await user.press(screen.getByRole('button', { name: 'Rename' }));
  await user.clear(screen.getByLabelText('Person name'));
  await user.type(screen.getByLabelText('Person name'), ' Nadia ');
  await user.press(screen.getByRole('button', { name: 'Save name' }));
  expect(router.setParams).toHaveBeenCalledWith({ name: 'Nadia' });
  expect((await loadPersonLedger(rafi.id)).person.name).toBe('Nadia');
  await waitFor(() => expect(screen.queryByLabelText('Person name')).not.toBeOnTheScreen());
});

test('a failed rename shows its error and keeps the draft, and the sheet opens again without them', async () => {
  const user = userEvent.setup();
  await renderScreen();
  const openRename = async () => {
    await user.press(await screen.findByRole('button', { name: 'Person options' }));
    await user.press(screen.getByRole('button', { name: 'Rename' }));
  };
  await openRename();
  await user.type(screen.getByLabelText('Person name'), ' Khan');
  const hold = holdQueries();
  await user.press(screen.getByRole('button', { name: 'Save name' }));
  await user.press(screen.getByRole('button', { name: 'Dismiss sheet' }));
  expect(screen.getByLabelText('Person name')).not.toBeEnabled();
  await act(async () => hold.fail(new Error('Disk full')));
  expect(await screen.findByRole('alert')).toHaveTextContent('Disk full');
  expect(screen.getByLabelText('Person name')).toHaveDisplayValue('Rafi Khan');
  expect(router.setParams).not.toHaveBeenCalled();
  await user.press(screen.getByRole('button', { name: 'Dismiss sheet' }));

  await openRename();
  expect(screen.getByLabelText('Person name')).toHaveDisplayValue('Rafi');
  expect(screen.queryByRole('alert')).not.toBeOnTheScreen();
});

test('a write-off locks its form while it saves, and a failure keeps the draft', async () => {
  const user = userEvent.setup();
  await renderScreen();
  await user.press(await screen.findByRole('button', { name: /Owes you · USD/ }));
  await user.press(screen.getByRole('button', { name: 'Write off what they owe' }));
  await user.type(screen.getByLabelText('Note'), 'Agreed');
  const hold = holdQueries();
  await user.press(screen.getByRole('button', { name: 'Write off $25.00' }));
  expect(
    await screen.findByRole('button', { name: 'Write off $25.00', busy: true }),
  ).toBeDisabled();
  await user.press(screen.getByRole('button', { name: 'Dismiss sheet' }));
  expect(screen.getByLabelText('Note')).not.toBeEnabled();

  await act(async () => hold.fail(new Error('Disk full')));
  expect(await screen.findByRole('alert')).toHaveTextContent('Disk full');
  expect(screen.getByLabelText('Note')).toHaveDisplayValue('Agreed');
  await user.press(screen.getByRole('button', { name: 'Write off $25.00' }));
  expect(await screen.findByText('$0.00 repaid · $25.00 written off of $25.00')).toBeOnTheScreen();
  await waitFor(() => expect(screen.queryByLabelText('Note')).not.toBeOnTheScreen());
});
