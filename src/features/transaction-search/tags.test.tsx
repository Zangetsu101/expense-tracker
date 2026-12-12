import { screen, userEvent, waitFor, within } from '@testing-library/react-native';
import { database, dateFromEpochDay } from '@/lib/database';
import { addQuickTransaction, type QuickAddInput } from '@/lib/quick-add-tags';
import { findOrCreateTag, readTagCounts } from '@/lib/tag-store';
import { addCategory, liquid, replaceAccounts } from '@/test/app-data';
import { holdQueries } from '@/test/expo-sqlite-stand-in';
import { freshDatabase } from '@/test/fresh-database';
import { renderWithQueries } from '@/test/render-with-queries';
import { required } from '@/test/required';
import { TransactionSearchScreen } from './index';

const mockParams: Record<string, string | undefined> = {};
jest.mock('expo-sqlite', () => jest.requireActual('@/test/expo-sqlite-stand-in'));
jest.mock('expo-router', () => ({
  router: { push: jest.fn() },
  useLocalSearchParams: () => mockParams,
}));

/** 8 November 2025. */
const firstDay = 20400;
let cash: number;
let card: number;
let food: number;

beforeEach(async () => {
  for (const key of Object.keys(mockParams)) delete mockParams[key];
  await freshDatabase();
  [cash, card] = await replaceAccounts(liquid('Cash', '0', 'BDT'), liquid('Card', '0', 'USD'));
  food = await addCategory('Food', 'EXPENSE');
});

type Row = Partial<QuickAddInput> & { note: string; amountMinor: number; day?: number };

/** Saves Expenses from Cash on the first day unless the row says otherwise. */
async function add(tags: string, ...rows: Row[]) {
  for (const { day = firstDay, ...row } of rows)
    await addQuickTransaction(
      { type: 'EXPENSE', accountId: cash, categoryId: food, date: dateFromEpochDay(day), ...row },
      tags,
    );
}

/** A trip with Expenses in two Currencies and a refund, a Transaction with 5 tags, and one with none. */
async function addTrip() {
  await add('japan-trip', { note: 'Ichiran ramen', amountMinor: 1850 });
  await add('japan-trip', { note: 'Suica', amountMinor: 2500, accountId: card, day: firstDay + 1 });
  await add('japan-trip', {
    note: 'Hotel refund',
    amountMinor: 1200,
    type: 'INCOME',
    categoryId: null,
    day: firstDay + 2,
  });
  await add('office, reimbursable, acme-offsite, client, dinner', {
    note: 'Team dinner',
    amountMinor: 9800,
  });
  await add('', { note: 'office supplies', amountMinor: 100 });
}

/** The route parameter for the tag with this name. */
async function tagParam(name: string) {
  const tags = await readTagCounts(await database());
  return String(required(tags.find((tag) => tag.name === name)).id);
}

const row = (note: string) => screen.getByRole('button', { name: new RegExp(`^${note},`) });

async function open() {
  const user = userEvent.setup();
  await renderWithQueries(<TransactionSearchScreen />);
  await screen.findByRole('button', { name: /^Ichiran ramen,/ });
  return user;
}

test('the search placeholder names the tags', async () => {
  await addTrip();
  await open();
  expect(screen.getByLabelText('Search transactions')).toHaveProp(
    'placeholder',
    'Search note, category, account or tag',
  );
});

test('the text search finds tag names, and each row shows its tags', async () => {
  await addTrip();
  const user = await open();
  await user.type(screen.getByLabelText('Search transactions'), 'japan');

  expect(await screen.findByText('3 results · 2 BDT · 1 USD')).toBeOnTheScreen();
  expect(row('Ichiran ramen')).toHaveAccessibleName(/Tags: japan-trip$/);
  expect(within(row('Suica')).getByText('#japan-trip')).toBeOnTheScreen();
  expect(within(row('Hotel refund')).getByText('#japan-trip')).toBeOnTheScreen();
  expect(screen.queryByRole('button', { name: /^Team dinner,/ })).not.toBeOnTheScreen();
});

test('a row shows 2 tags and "+N", with the tag that matches the search first', async () => {
  await addTrip();
  const user = await open();
  expect(within(row('Team dinner')).getByText('#office')).toBeOnTheScreen();
  expect(within(row('Team dinner')).getByText('#reimbursable')).toBeOnTheScreen();
  expect(within(row('Team dinner')).getByText('+3')).toBeOnTheScreen();
  expect(row('office supplies')).not.toHaveAccessibleName(/Tags/);

  await user.type(screen.getByLabelText('Search transactions'), 'dinn');
  await screen.findByText('1 result · 1 BDT');
  expect(within(row('Team dinner')).getByText('#dinner')).toBeOnTheScreen();
  expect(within(row('Team dinner')).getByText('#office')).toBeOnTheScreen();
  expect(within(row('Team dinner')).queryByText('#reimbursable')).not.toBeOnTheScreen();
  expect(row('Team dinner')).toHaveAccessibleName(
    /Tags: office, reimbursable, acme-offsite, client, dinner$/,
  );
});

test('text that starts with # matches tag names only', async () => {
  await addTrip();
  const user = await open();
  await user.type(screen.getByLabelText('Search transactions'), '#office');

  expect(await screen.findByText('1 result · 1 BDT')).toBeOnTheScreen();
  expect(row('Team dinner')).toBeOnTheScreen();
  expect(screen.queryByRole('button', { name: /^office supplies,/ })).not.toBeOnTheScreen();
});

test('the filter sheet filters by one tag, and the count bar shows its totals', async () => {
  await addTrip();
  const user = await open();
  await user.press(screen.getByRole('button', { name: 'Edit filters' }));
  expect(await screen.findByRole('button', { name: '#japan-trip, 3' })).toBeOnTheScreen();
  const tags = screen
    .getAllByRole('button', { name: /^#/ })
    .map((chip) => chip.props.accessibilityLabel);
  expect(tags).toEqual([
    '#japan-trip, 3',
    '#acme-offsite, 1',
    '#client, 1',
    '#dinner, 1',
    '#office, 1',
    '#reimbursable, 1',
  ]);
  await user.press(screen.getByRole('button', { name: '#office, 1' }));
  await user.press(screen.getByRole('button', { name: '#japan-trip, 3' }));
  expect(screen.getByRole('button', { name: '#office, 1' })).not.toBeSelected();
  await user.press(screen.getByRole('button', { name: 'Show results' }));

  expect(await screen.findByText('3 results · 8 Nov – 10 Nov')).toBeOnTheScreen();
  expect(screen.getByText('Spent ৳18.50 · $25.00')).toBeOnTheScreen();
  expect(screen.getByText('Received +৳12.00')).toBeOnTheScreen();
  expect(screen.getByRole('button', { name: 'Tag: japan-trip ×' })).toBeOnTheScreen();
  expect(screen.getByRole('button', { name: 'Edit filters, 1 in use' })).toBeOnTheScreen();

  await user.type(screen.getByLabelText('Search transactions'), 'refund');
  expect(await screen.findByText('1 result · 10 Nov')).toBeOnTheScreen();
  expect(screen.getByText('Received +৳12.00')).toBeOnTheScreen();
  expect(screen.queryByText(/^Spent/)).not.toBeOnTheScreen();

  await user.press(screen.getByRole('button', { name: 'Tag: japan-trip ×' }));
  expect(await screen.findByText('1 result · 1 BDT')).toBeOnTheScreen();
  expect(screen.queryByText(/^Received/)).not.toBeOnTheScreen();
});

test('while the search text changes, the old totals stay and are hidden like the old rows', async () => {
  await addTrip();
  mockParams.tagId = await tagParam('japan-trip');
  const user = userEvent.setup();
  const { client } = await renderWithQueries(<TransactionSearchScreen />);
  expect(await screen.findByText('3 results · 8 Nov – 10 Nov')).toBeOnTheScreen();

  const hold = holdQueries({ table: 'transaction_tags' });
  await user.type(screen.getByLabelText('Search transactions'), 'refund');
  await waitFor(() => expect(client.isFetching()).toBeGreaterThan(0));

  expect(screen.queryByText('3 results · 8 Nov – 10 Nov')).not.toBeOnTheScreen();
  expect(
    screen.getByText('3 results · 8 Nov – 10 Nov', { includeHiddenElements: true }),
  ).toBeOnTheScreen();
  expect(
    screen.getByText('Spent ৳18.50 · $25.00', { includeHiddenElements: true }),
  ).toBeOnTheScreen();
  expect(screen.queryByLabelText('Loading results')).not.toBeOnTheScreen();
  hold.release();

  expect(await screen.findByText('1 result · 10 Nov')).toBeOnTheScreen();
});

test('the totals of a tag filter count every result, not only the loaded page', async () => {
  for (let index = 0; index < 55; index++)
    await add('weekly', { note: `Shop ${index}`, amountMinor: 100 });
  mockParams.tagId = await tagParam('weekly');
  await renderWithQueries(<TransactionSearchScreen />);

  expect(await screen.findByText('55 results · 8 Nov')).toBeOnTheScreen();
  expect(screen.getByText('Spent ৳55.00')).toBeOnTheScreen();
  expect(screen.getByText('Showing 50 loaded results')).toBeOnTheScreen();
});

test('a tag in the route opens the screen with that filter and no search text', async () => {
  await addTrip();
  mockParams.tagId = await tagParam('office');
  await renderWithQueries(<TransactionSearchScreen />);

  expect(await screen.findByRole('button', { name: 'Tag: office ×' })).toBeOnTheScreen();
  expect(screen.getByLabelText('Search transactions')).toHaveDisplayValue('');
  expect(await screen.findByText('1 result · 8 Nov')).toBeOnTheScreen();
  expect(row('Team dinner')).toBeOnTheScreen();
  expect(within(row('Team dinner')).getByText('#office')).toBeOnTheScreen();
});

test('the filter sheet shows a tag that no Transaction has, with its count of 0', async () => {
  await add('japan-trip', { note: 'Ichiran ramen', amountMinor: 1850 });
  await findOrCreateTag(await database(), 'old-tag');
  const user = await open();
  await user.press(screen.getByRole('button', { name: 'Edit filters' }));

  expect(await screen.findByRole('button', { name: '#old-tag, 0' })).toBeOnTheScreen();
});

test('the filter sheet has no Tag section when there are no tags', async () => {
  await add('', { note: 'Ichiran ramen', amountMinor: 1850 });
  const user = await open();
  await user.press(screen.getByRole('button', { name: 'Edit filters' }));

  expect(await screen.findByText('Account')).toBeOnTheScreen();
  expect(screen.queryByText('Tag')).not.toBeOnTheScreen();
});
