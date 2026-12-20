import type { ReactElement } from 'react';
import { QueryClientProvider, type QueryClient, type QueryKey } from '@tanstack/react-query';
import { act, render } from '@testing-library/react-native';
import { AppQueryLifecycle } from '@/components/app-queries';
import { createQueryClient } from '@/lib/query-client';

const clients: QueryClient[] = [];
// Clear each cache after its test. If not, the cache timers keep Jest running.
afterEach(async () => {
  await act(async () => {
    for (const client of clients.splice(0)) {
      for (const mutation of client.getMutationCache().getAll()) mutation.destroy();
      client.clear();
    }
  });
});

/**
 * Renders a screen with the app query lifecycle, using a fresh client by default.
 * A call to notifyDataChanged() then refreshes the queries, as in the app.
 */
export async function renderWithQueries(ui: ReactElement, client = createQueryClient()) {
  clients.push(client);
  const wrap = (element: ReactElement) => (
    <QueryClientProvider client={client}>
      <AppQueryLifecycle>{element}</AppQueryLifecycle>
    </QueryClientProvider>
  );
  const view = await render(wrap(ui));
  /** Renders `next` in the same client and lifecycle, so the screen keeps its state. */
  const rerender = (next: ReactElement) => view.rerender(wrap(next));
  return { ...view, rerender, client };
}

/** Returns the name of each read in the cache. `readName` works as in `fetchingReads`. */
export function cachedReads(client: QueryClient, readName: (key: QueryKey) => unknown) {
  return client
    .getQueryCache()
    .getAll()
    .map((query) => readName(query.queryKey));
}

/**
 * Returns the name of each read that is fetching. `readName` gets the name from a query key. A
 * test that holds one table can then check that only the read that owns the table waits.
 */
export function fetchingReads(client: QueryClient, readName: (key: QueryKey) => unknown) {
  return client
    .getQueryCache()
    .findAll({ fetchStatus: 'fetching' })
    .map((query) => readName(query.queryKey));
}
