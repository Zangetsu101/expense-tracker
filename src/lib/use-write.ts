import { useReducer, useRef } from 'react';
import { useMutation } from '@tanstack/react-query';

/** The text that the user sees for a failure. */
export function errorText(cause: unknown) {
  return cause instanceof Error && cause.message ? cause.message : 'Could not save. Try again.';
}

/**
 * Runs the writes of one screen or sheet, one at a time: it ignores a second `run()` until the
 * promise of the first write ends. Use one runner for two writes when one must block the other.
 *
 * - `error` is a text for the user. When a sheet can open again without a new mount, call
 *   `clearError()` as it opens.
 * - `onDone` does not run after a failure, or after the component that calls `useWrite()` unmounts.
 *   `error` does not show an error that `onDone` throws, because the write is saved.
 */
export function useWrite() {
  const running = useRef(false);
  const [, renderPending] = useReducer((count: number) => count + 1, 0);
  const mutation = useMutation({
    mutationFn: (write: () => Promise<() => void>) => write(),
    // A write to SQLite needs no network. The default pauses it while the browser is offline.
    networkMode: 'always',
  });
  return {
    pending: mutation.isPending,
    error: mutation.isError ? errorText(mutation.error) : undefined,
    run<T>(write: () => Promise<T>, onDone?: (result: T) => void) {
      if (running.current) return;
      running.current = true;
      mutation.mutate(
        async () => {
          try {
            const result = await write();
            return () => onDone?.(result);
          } finally {
            running.current = false;
          }
        },
        { onSuccess: (done) => done() },
      );
      // TanStack Query sends the pending state on a timer. Until then, the user could close the
      // sheet or start another operation.
      renderPending();
    },
    clearError() {
      // A reset during a write would hide its pending state and its result.
      if (!running.current) mutation.reset();
    },
  };
}

export type WriteRunner = ReturnType<typeof useWrite>;
