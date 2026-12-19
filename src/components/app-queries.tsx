import { useEffect, useState, type ReactNode } from 'react';
import { AppState } from 'react-native';
import { focusManager, QueryClientProvider, useQueryClient } from '@tanstack/react-query';
import { createQueryClient } from '@/lib/query-client';
import { APP_UPDATES_QUERY_SCOPE } from '@/lib/app-updates';
import { epochDay } from '@/lib/database';
import { QueryTimeContext } from '@/lib/query-time';
import { subscribeDataChanges } from '@/lib/data-changes';

export function AppQueryLifecycle({ children }: { children: ReactNode }) {
  const client = useQueryClient();
  const [now, setNow] = useState(() => new Date());
  useEffect(() => {
    const syncDay = () => {
      const next = new Date();
      setNow((prev) => (epochDay(prev) === epochDay(next) ? prev : next));
    };
    let previous = AppState.currentState;
    const lifecycle = AppState.addEventListener('change', (next) => {
      if (next !== 'inactive') focusManager.setFocused(next === 'active');
      if (next === 'active' && previous === 'background') syncDay();
      if (next !== 'inactive') previous = next;
    });
    // Keep this bridge. Import, restore, and background backup write outside React.
    const unsubscribe = subscribeDataChanges(() => {
      syncDay();
      void client.invalidateQueries({
        predicate: (query) => query.queryKey[0] !== APP_UPDATES_QUERY_SCOPE,
      });
    });
    return () => {
      lifecycle.remove();
      unsubscribe();
      focusManager.setFocused(undefined);
    };
  }, [client]);
  return <QueryTimeContext value={now}>{children}</QueryTimeContext>;
}

export function AppQueriesProvider({ children }: { children: ReactNode }) {
  const [client] = useState(createQueryClient);
  return (
    <QueryClientProvider client={client}>
      <AppQueryLifecycle>{children}</AppQueryLifecycle>
    </QueryClientProvider>
  );
}
