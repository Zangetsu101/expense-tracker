// Shared setup for the Quick Add tests. Each test file still replaces `expo-sqlite` and the
// platform modules itself, because Jest applies `jest.mock` only to the file that calls it.
import { act, cleanup, waitFor } from '@testing-library/react-native';
import { notifyManager } from '@tanstack/react-query';
import { router } from 'expo-router';
import QuickAdd from '@/features/quick-add/screen';
import { recordAddedIds } from './app-data';
import { renderWithQueries } from './render-with-queries';

let added: ReturnType<typeof recordAddedIds> | undefined;

// The tests use fake timers, so query updates run as microtasks.
beforeAll(() => notifyManager.setScheduler(queueMicrotask));
afterAll(() => notifyManager.setScheduler((callback) => setTimeout(callback, 0)));
afterEach(async () => {
  await act(async () => {
    await cleanup();
  });
  added?.stop();
  added = undefined;
});

/** Renders Quick Add, and records the Transactions that it saves from now on. */
export async function renderQuickAdd() {
  added = recordAddedIds();
  await act(async () => {
    await renderWithQueries(<QuickAdd />);
  });
}

/** Waits until the screen closes after a save, and returns the id of the one saved Transaction. */
export async function savedId() {
  await waitFor(() => expect(router.back).toHaveBeenCalledTimes(1));
  expect(added?.ids).toHaveLength(1);
  return added!.ids[0];
}
