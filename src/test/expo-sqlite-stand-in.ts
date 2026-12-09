// An in-memory stand-in for `expo-sqlite`, backed by `node:sqlite`. Jest and Node tests put it in
// place of `expo-sqlite`, so that the app's own data modules run for real against SQLite.
// Use `freshDatabase()` from `./fresh-database` to give each test the database of a new install.
import { DatabaseSync, type SQLInputValue } from 'node:sqlite';

type Fault = { error: Error; table: string | null; writes: boolean };

/** The SQLite store behind the stand-in. Tests read it, or write rows that no app API writes. */
export const sqlite = new DatabaseSync(':memory:');

const faults = new Set<Fault>();
const omissions = new Set<(source: string) => boolean>();
let hold: PromiseWithResolvers<void> | null = null;
let transactions: Promise<unknown> = Promise.resolve();

/** Takes the parameters of expo-sqlite: one array, one object of named values, or a list. */
function bind(params: unknown[]): SQLInputValue[] {
  const [first] = params;
  if (params.length === 1 && Array.isArray(first)) return first;
  return params as SQLInputValue[];
}

function usesTable(source: string, table: string) {
  return new RegExp(`\\b(FROM|JOIN|INTO|UPDATE)\\s+${table}\\b`, 'i').test(source);
}

async function enter(source: string, write: boolean) {
  if (hold) await hold.promise;
  for (const fault of faults)
    if (fault.writes === write && (fault.table === null || usesTable(source, fault.table)))
      throw fault.error;
}

const plain = <Row>(row: unknown) => ({ ...(row as object) }) as Row;

const statements = {
  async execAsync(source: string) {
    await enter(source, true);
    sqlite.exec(source);
  },
  async runAsync(source: string, ...params: unknown[]) {
    await enter(source, true);
    const result = sqlite.prepare(source).run(...bind(params));
    return { lastInsertRowId: Number(result.lastInsertRowid), changes: Number(result.changes) };
  },
  async getAllAsync<Row>(source: string, ...params: unknown[]) {
    await enter(source, false);
    for (const omits of omissions) if (omits(source)) return [];
    return sqlite
      .prepare(source)
      .all(...bind(params))
      .map((row) => plain<Row>(row));
  },
  async getFirstAsync<Row>(source: string, ...params: unknown[]) {
    await enter(source, false);
    const row = sqlite.prepare(source).get(...bind(params));
    return row === undefined ? null : plain<Row>(row);
  },
  isInTransactionSync: () => sqlite.isTransaction,
};

const database = {
  ...statements,
  /** Runs transactions one at a time, as the separate connection of expo-sqlite does. */
  withExclusiveTransactionAsync<T>(task: (tx: typeof statements) => Promise<T>): Promise<T> {
    const result = transactions.then(async () => {
      await database.execAsync('BEGIN');
      try {
        const value = await task(database);
        await database.execAsync('COMMIT');
        return value;
      } catch (error) {
        if (sqlite.isTransaction) sqlite.exec('ROLLBACK');
        throw error;
      }
    });
    transactions = result.catch(() => {});
    return result;
  },
};

export async function openDatabaseAsync(_name: string) {
  return database;
}

/**
 * Makes reads (or writes, with `writes`) reject with `error`, as a failing disk does. With
 * `table`, only statements that use that table fail. Call the returned function to stop.
 */
export function failQueries(
  error: Error,
  options: { table?: string; writes?: boolean } = {},
): () => void {
  const fault = { error, table: options.table ?? null, writes: options.writes ?? false };
  faults.add(fault);
  return () => faults.delete(fault);
}

/**
 * Makes reads that `match` return no rows, until the returned function runs. Use it only to
 * reproduce a race between two reads that a test cannot reach through the app.
 */
export function omitRows(match: (source: string) => boolean): () => void {
  omissions.add(match);
  return () => omissions.delete(match);
}

/**
 * Holds every statement until `release()`, or rejects the held statements with `fail(error)`.
 * Use it to assert what a screen shows while a read or a write is pending.
 */
export function holdQueries() {
  const current = Promise.withResolvers<void>();
  // A held statement handles the rejection. This handler covers a hold with no statements.
  current.promise.catch(() => {});
  hold = current;
  const stop = () => {
    if (hold === current) hold = null;
  };
  return {
    release() {
      stop();
      current.resolve();
    },
    fail(error: Error) {
      stop();
      current.reject(error);
    },
  };
}

/** Clears the faults and holds of the last test. */
export function resetQueryFaults() {
  faults.clear();
  omissions.clear();
  hold?.resolve();
  hold = null;
}
