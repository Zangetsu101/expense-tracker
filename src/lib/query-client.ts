import { QueryClient } from '@tanstack/react-query';

export function createQueryClient() {
  return new QueryClient({
    defaultOptions: {
      queries: {
        networkMode: 'always',
        retry: false,
        // Local SQLite reads stay fresh until notifyDataChanged() invalidates them or the day key changes.
        staleTime: Infinity,
        refetchOnWindowFocus: true,
        refetchOnReconnect: false,
      },
    },
  });
}
