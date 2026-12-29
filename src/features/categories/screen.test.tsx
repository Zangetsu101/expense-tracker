import { useState, type ReactNode } from 'react';
import { act, fireEvent, screen, userEvent, waitFor } from '@testing-library/react-native';
import { AccessibilityInfo, Pressable } from 'react-native';
import { createCategory, updateCategory } from '@/lib/categories';
import { TabFocusProvider } from '@/lib/screen-focus';
import { addCategory, storedCategory } from '@/test/app-data';
import {
  failQueries,
  failReadsAfterNextCommit,
  holdQueries,
  holdQueriesAfterNextCommit,
} from '@/test/expo-sqlite-stand-in';
import { freshDatabase } from '@/test/fresh-database';
import { renderWithQueries } from '@/test/render-with-queries';
import { required } from '@/test/required';
import { CategoriesScreen } from './index';

jest.mock('expo-sqlite', () => jest.requireActual('@/test/expo-sqlite-stand-in'));
let mockFocused = true;
jest.mock('expo-router', () => ({
  Stack: {
    Screen: ({ options }: { options?: { headerRight?: () => ReactNode } }) =>
      options?.headerRight?.() ?? null,
  },
  useIsFocused: () => mockFocused,
}));

beforeEach(async () => {
  mockFocused = true;
  jest.spyOn(AccessibilityInfo, 'isReduceMotionEnabled').mockResolvedValue(true);
  await freshDatabase();
});

afterEach(() => jest.restoreAllMocks());

test('first load shows a skeleton and then the categories', async () => {
  await addCategory('Lunch', 'EXPENSE');
  const read = holdQueries();
  await renderWithQueries(<CategoriesScreen />);

  expect(screen.getByLabelText('Loading categories')).toBeOnTheScreen();
  await act(async () => read.release());

  expect(await screen.findByRole('button', { name: /^Lunch, EXPENSE/ })).toBeOnTheScreen();
  expect(screen.queryByLabelText('Loading categories')).not.toBeOnTheScreen();
});

test('categories load when the read of the reduce motion setting fails', async () => {
  jest.mocked(AccessibilityInfo.isReduceMotionEnabled).mockRejectedValue(new Error('Unavailable'));
  await addCategory('Lunch', 'EXPENSE');
  await renderWithQueries(<CategoriesScreen />);

  expect(await screen.findByRole('button', { name: /^Lunch, EXPENSE/ })).toBeOnTheScreen();
});

test('a failed first load shows an error, and Retry reads again', async () => {
  const user = userEvent.setup();
  await addCategory('Lunch', 'EXPENSE');
  const stopFailing = failQueries(new Error('Disk error'));
  await renderWithQueries(<CategoriesScreen />);

  expect(await screen.findByText('Could not load categories.')).toBeOnTheScreen();
  stopFailing();
  await user.press(screen.getByRole('button', { name: 'Retry loading categories' }));

  expect(await screen.findByRole('button', { name: /^Lunch, EXPENSE/ })).toBeOnTheScreen();
  expect(screen.queryByText('Could not load categories.')).not.toBeOnTheScreen();
});

test('a data change shows the new categories and keeps the search text', async () => {
  const user = userEvent.setup();
  await addCategory('Lunch', 'EXPENSE');
  await addCategory('Salary', 'INCOME');
  const view = await renderWithQueries(<CategoriesScreen />);
  await user.type(await screen.findByLabelText('Search categories'), 'Lun');

  const refresh = holdQueriesAfterNextCommit();
  try {
    await act(() => createCategory({ name: 'Lunch out', type: 'EXPENSE' }));

    await waitFor(() => expect(view.client.isFetching()).toBe(2));
    expect(screen.getByRole('button', { name: 'Add' })).toBeEnabled();
    expect(screen.getByRole('button', { name: /^Lunch, EXPENSE/ })).toBeOnTheScreen();
    expect(screen.queryByRole('button', { name: /^Lunch out, EXPENSE/ })).not.toBeOnTheScreen();
    expect(screen.queryByLabelText('Loading categories')).not.toBeOnTheScreen();
  } finally {
    await act(async () => refresh.release());
  }

  expect(await screen.findByRole('button', { name: /^Lunch out, EXPENSE/ })).toBeOnTheScreen();
  expect(screen.getByLabelText('Search categories')).toHaveDisplayValue('Lun');
  expect(screen.getByRole('button', { name: 'Add' })).toBeEnabled();
});

test('a data change replaces a renamed category', async () => {
  const lunch = await addCategory('Lunch', 'EXPENSE');
  await renderWithQueries(<CategoriesScreen />);
  await screen.findByRole('button', { name: /^Lunch, EXPENSE/ });

  await act(() => updateCategory(lunch, 'Brunch'));

  expect(await screen.findByRole('button', { name: /^Brunch, EXPENSE/ })).toBeOnTheScreen();
  expect(screen.queryByRole('button', { name: /^Lunch, EXPENSE/ })).not.toBeOnTheScreen();
});

test('a failed refresh keeps the categories and shows an alert with Retry', async () => {
  const user = userEvent.setup();
  await addCategory('Lunch', 'EXPENSE');
  await renderWithQueries(<CategoriesScreen />);
  await screen.findByRole('button', { name: /^Lunch, EXPENSE/ });

  const stopFailing = failReadsAfterNextCommit(new Error('Disk error'));
  await act(() => createCategory({ name: 'Salary', type: 'INCOME' }));

  expect(await screen.findByText('Could not refresh categories.')).toBeOnTheScreen();
  expect(screen.getByRole('button', { name: /^Lunch, EXPENSE/ })).toBeOnTheScreen();
  expect(screen.queryByRole('button', { name: /^Salary, INCOME/ })).not.toBeOnTheScreen();

  // A failing disk also fails the read of icon suggestions.
  expect(screen.getByText('Could not load icon suggestions.')).toBeOnTheScreen();
  stopFailing();

  await user.press(screen.getByRole('button', { name: 'Retry icon suggestions' }));
  await waitFor(() =>
    expect(screen.queryByText('Could not load icon suggestions.')).not.toBeOnTheScreen(),
  );
  expect(screen.getByText('Could not refresh categories.')).toBeOnTheScreen();

  await user.press(screen.getByRole('button', { name: 'Retry' }));
  expect(await screen.findByRole('button', { name: /^Salary, INCOME/ })).toBeOnTheScreen();
  expect(screen.queryByText('Could not refresh categories.')).not.toBeOnTheScreen();
});

test('batch review starts checked and applies only the categories still selected', async () => {
  const user = userEvent.setup();
  await addCategory('Salary', 'INCOME');
  await addCategory('Deposit', 'INCOME');
  await renderWithQueries(<CategoriesScreen />);

  await user.press(await screen.findByRole('button', { name: 'Review suggested icons' }));
  const salaryRow = screen.getByRole('checkbox', { name: /^Salary, Income/, checked: true });
  await user.press(salaryRow);
  await user.press(screen.getByRole('button', { name: 'Apply 1' }));

  expect(await screen.findByText('1 category icon applied.')).toBeOnTheScreen();
  expect(required(await storedCategory('Salary')).emoji).toBeNull();
  expect(required(await storedCategory('Deposit')).emoji).toBe('➕');
});

test('a failed batch review keeps the choices, and the user can apply again', async () => {
  const user = userEvent.setup();
  await addCategory('Salary', 'INCOME');
  await addCategory('Deposit', 'INCOME');
  await renderWithQueries(<CategoriesScreen />);
  await user.press(await screen.findByRole('button', { name: 'Review suggested icons' }));
  await user.press(screen.getByRole('checkbox', { name: /^Salary, Income/ }));
  const stopFailing = failQueries(new Error('Disk full'), { writes: true });
  await user.press(screen.getByRole('button', { name: 'Apply 1' }));
  expect(await screen.findByText('Could not apply category icons. Try again.')).toBeOnTheScreen();
  expect(screen.getByRole('checkbox', { name: /^Salary, Income/ })).not.toBeChecked();
  expect(screen.getByRole('checkbox', { name: /^Deposit, Income/ })).toBeChecked();
  stopFailing();
  await user.press(screen.getByRole('button', { name: 'Apply 1' }));
  expect(await screen.findByText('1 category icon applied.')).toBeOnTheScreen();
  expect(screen.queryByRole('button', { name: 'Apply 1' })).not.toBeOnTheScreen();
});

test('a category that cannot be saved shows why, and a change to its name or type removes the error', async () => {
  const user = userEvent.setup();
  await addCategory('Salary', 'INCOME');
  await renderWithQueries(<CategoriesScreen />);
  await user.press(await screen.findByRole('button', { name: 'Add' }));
  const name = screen.getByLabelText('New category name');
  const save = () => user.press(screen.getByRole('button', { name: 'Save' }));
  const expectNoError = () =>
    waitFor(() => expect(screen.queryByRole('alert')).not.toBeOnTheScreen());
  // No write starts, so the form does not lock. A locked field closes the keyboard.
  await fireEvent.press(screen.getByRole('button', { name: 'Save' }));
  expect(screen.getByText('Enter a category name.')).toBeOnTheScreen();
  expect(name).toBeEnabled();

  await user.paste(name, 'a'.repeat(101));
  await expectNoError();
  await save();
  expect(await screen.findByText('Use 100 characters or fewer.')).toBeOnTheScreen();

  await user.clear(name);
  await user.type(name, ' salary ');
  await user.press(screen.getByRole('radio', { name: 'Income' }));
  await save();
  expect(
    await screen.findByText('A category with this name and type already exists.'),
  ).toBeOnTheScreen();
  expect(name).toHaveDisplayValue(' salary ');
  await user.press(screen.getByRole('radio', { name: 'Expense' }));
  await expectNoError();
  await save();
  expect(await screen.findByText('salary added.')).toBeOnTheScreen();
});

test('a category can have a name of 100 characters', async () => {
  const user = userEvent.setup();
  const longName = 'a'.repeat(100);
  await renderWithQueries(<CategoriesScreen />);
  await user.press(await screen.findByRole('button', { name: 'Add' }));
  await user.paste(screen.getByLabelText('New category name'), longName);
  await user.press(screen.getByRole('button', { name: 'Save' }));
  expect(await screen.findByText(`${longName} added.`)).toBeOnTheScreen();
  expect(await storedCategory(longName)).toMatchObject({ type: 'EXPENSE' });
});

test('an edit keeps its sheet open while it saves and after a failure, and can keep the name', async () => {
  const user = userEvent.setup();
  await addCategory('Salary', 'INCOME');
  await renderWithQueries(<CategoriesScreen />);
  await user.longPress(await screen.findByRole('button', { name: /^Salary, INCOME/ }));
  await user.press(screen.getByRole('button', { name: /^Edit/ }));
  await user.type(screen.getByLabelText('Emoji'), '💼');
  const hold = holdQueries();
  await user.press(screen.getByRole('button', { name: 'Save' }));
  expect(await screen.findByRole('button', { name: 'Saving…' })).toBeBusy();
  await user.press(screen.getByRole('button', { name: 'Dismiss sheet' }));
  expect(screen.getByLabelText('Category name')).toHaveDisplayValue('Salary');
  await act(async () => hold.fail(new Error('Disk full')));
  expect(await screen.findByText('Disk full')).toBeOnTheScreen();

  await user.clear(screen.getByLabelText('Emoji'));
  await waitFor(() => expect(screen.queryByText('Disk full')).not.toBeOnTheScreen());
  await user.type(screen.getByLabelText('Emoji'), '💼');
  await user.press(screen.getByRole('button', { name: 'Save' }));
  expect(await screen.findByText('Salary saved.')).toBeOnTheScreen();
  expect(await storedCategory('Salary')).toMatchObject({ emoji: '💼' });
});

test('choosing an editor suggestion fills the Emoji field and waits for Save', async () => {
  const user = userEvent.setup();
  await renderWithQueries(<CategoriesScreen />);

  await user.press(await screen.findByRole('button', { name: 'Add' }));
  await user.type(screen.getByLabelText('New category name'), 'Supermarket');
  await user.press(screen.getByRole('button', { name: 'Use 🥦' }));

  expect(screen.getByLabelText('Emoji')).toHaveDisplayValue('🥦');
  expect(await storedCategory('Supermarket')).toBeUndefined();
  await user.press(screen.getByRole('button', { name: 'Save' }));

  expect(await screen.findByRole('button', { name: /^Supermarket, EXPENSE/ })).toBeOnTheScreen();
  expect(await storedCategory('Supermarket')).toMatchObject({
    type: 'EXPENSE',
    parentId: null,
    emoji: '🥦',
  });
});

test('shows Selected and Parent only after long-pressing a category', async () => {
  const user = userEvent.setup();
  await addCategory('Lunch', 'EXPENSE');
  await renderWithQueries(<CategoriesScreen />);

  const lunch = await screen.findByRole('button', { name: /^Lunch, EXPENSE/ });
  expect(screen.queryByText(/^Selected:/)).not.toBeOnTheScreen();

  await user.press(screen.getByRole('button', { name: 'Add' }));
  expect(screen.queryByText(/^Parent:/)).not.toBeOnTheScreen();
  await user.press(screen.getByRole('button', { name: 'Cancel' }));

  await user.longPress(lunch);
  expect(screen.getByText('Selected: Lunch')).toBeOnTheScreen();

  await user.press(screen.getByRole('button', { name: 'Add' }));
  expect(screen.getByText('Parent: Lunch')).toBeOnTheScreen();
});

function CategoriesFocusHost() {
  const [, setTick] = useState(0);
  return (
    <>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel="Sync focus"
        onPress={() => setTick((n) => n + 1)}
      />
      <TabFocusProvider>
        <CategoriesScreen />
      </TabFocusProvider>
    </>
  );
}

test('unfocused Categories tab skips refetches on data change and refetches when focus returns', async () => {
  const user = userEvent.setup();
  await addCategory('Salary', 'INCOME');
  const view = await renderWithQueries(<CategoriesFocusHost />);
  await screen.findByRole('button', { name: 'Review suggested icons' });
  await waitFor(() => expect(view.client.isFetching()).toBe(0));

  mockFocused = false;
  await user.press(screen.getByRole('button', { name: 'Sync focus' }));
  const commitRefresh = holdQueriesAfterNextCommit();
  await act(async () => {
    await createCategory({ name: 'Dinner', type: 'EXPENSE' });
  });
  expect(view.client.isFetching()).toBe(0);
  expect(screen.queryByRole('button', { name: /^Dinner, EXPENSE/ })).not.toBeOnTheScreen();
  await act(async () => commitRefresh.release());

  const focusRefresh = holdQueries();
  try {
    mockFocused = true;
    await user.press(screen.getByRole('button', { name: 'Sync focus' }));
    await waitFor(() => expect(view.client.isFetching()).toBe(2));
    expect(screen.getByRole('button', { name: 'Add' })).toBeEnabled();
    expect(screen.getByRole('button', { name: 'Review suggested icons' })).toBeOnTheScreen();
  } finally {
    await act(async () => focusRefresh.release());
  }
  expect(await screen.findByRole('button', { name: /^Dinner, EXPENSE/ })).toBeOnTheScreen();
});

test('returning focus to Categories without a data change does not refetch or disable controls', async () => {
  const user = userEvent.setup();
  await addCategory('Salary', 'INCOME');
  const view = await renderWithQueries(<CategoriesFocusHost />);
  await screen.findByRole('button', { name: 'Review suggested icons' });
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
    expect(screen.getByRole('button', { name: 'Add' })).toBeEnabled();
    expect(screen.getByRole('button', { name: 'Review suggested icons' })).toBeOnTheScreen();
  } finally {
    dateNow.mockRestore();
    await act(async () => read.release());
  }
});
