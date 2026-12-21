import { use } from 'react';
import { AppState, Text, type AppStateStatus } from 'react-native';
import { act, render, screen } from '@testing-library/react-native';
import { notifyManager, useQuery } from '@tanstack/react-query';
import { AppQueriesProvider } from './app-queries';
import { notifyDataChanged } from '@/lib/data-changes';
import { QueryTimeContext } from '@/lib/query-time';
import { TabFocusProvider, useScreenFocused } from '@/lib/screen-focus';

let mockFocused = true;
jest.mock('expo-router', () => ({
  useIsFocused: () => mockFocused,
}));

beforeAll(() => notifyManager.setScheduler(queueMicrotask));
afterAll(() => notifyManager.setScheduler((callback) => setTimeout(callback, 0)));

beforeEach(() => {
  mockFocused = true;
  jest.useFakeTimers({ now: new Date(2026, 10, 12, 10, 0, 0) });
});

afterEach(() => {
  jest.useRealTimers();
});

function TimeReader({ seen }: { seen: Date[] }) {
  const now = use(QueryTimeContext);
  seen.push(now);
  return <Text>{now.toISOString()}</Text>;
}

test('same-day data changes keep QueryTimeContext stable, while a new day updates it', async () => {
  const seen: Date[] = [];
  await render(
    <AppQueriesProvider>
      <TimeReader seen={seen} />
    </AppQueriesProvider>,
  );
  expect(seen).toHaveLength(1);

  jest.setSystemTime(new Date(2026, 10, 12, 10, 5, 0));
  await act(async () => notifyDataChanged());
  expect(seen).toHaveLength(1);

  const nextDay = new Date(2026, 10, 13, 0, 1, 0);
  jest.setSystemTime(nextDay);
  await act(async () => notifyDataChanged());
  expect(seen).toHaveLength(2);
  expect(seen[1]).toEqual(nextDay);
});

test('returning from background keeps QueryTimeContext stable on the same day and updates on a new day', async () => {
  let onStateChange: ((next: AppStateStatus) => void) | undefined;
  const original = AppState.addEventListener;
  AppState.addEventListener = jest.fn((_, handler: (next: AppStateStatus) => void) => {
    onStateChange = handler;
    return { remove: jest.fn() };
  }) as unknown as typeof AppState.addEventListener;
  try {
    const seen: Date[] = [];
    await render(
      <AppQueriesProvider>
        <TimeReader seen={seen} />
      </AppQueriesProvider>,
    );
    expect(seen).toHaveLength(1);

    await act(async () => onStateChange?.('background'));
    jest.setSystemTime(new Date(2026, 10, 12, 18, 30, 0));
    await act(async () => onStateChange?.('active'));
    expect(seen).toHaveLength(1);

    await act(async () => onStateChange?.('background'));
    const nextDay = new Date(2026, 10, 13, 8, 0, 0);
    jest.setSystemTime(nextDay);
    await act(async () => onStateChange?.('active'));
    expect(seen).toHaveLength(2);
    expect(seen[1]).toEqual(nextDay);
  } finally {
    AppState.addEventListener = original;
  }
});

test('an unfocused tab skips refetches on data change and refetches when it regains focus', async () => {
  let reads = 0;
  function TabQuery() {
    const focused = useScreenFocused();
    const { data } = useQuery({
      queryKey: ['tab-test'],
      queryFn: async () => ++reads,
      subscribed: focused,
    });
    return <Text>{`reads:${data ?? 0}`}</Text>;
  }
  const tree = () => (
    <AppQueriesProvider>
      <TabFocusProvider>
        <TabQuery />
      </TabFocusProvider>
    </AppQueriesProvider>
  );

  const view = await render(tree());
  expect(await screen.findByText('reads:1')).toBeOnTheScreen();

  mockFocused = false;
  await view.rerender(tree());
  await act(async () => notifyDataChanged());
  expect(reads).toBe(1);

  mockFocused = true;
  await view.rerender(tree());
  expect(await screen.findByText('reads:2')).toBeOnTheScreen();

  mockFocused = false;
  await view.rerender(tree());
  mockFocused = true;
  await view.rerender(tree());
  expect(reads).toBe(2);
});
