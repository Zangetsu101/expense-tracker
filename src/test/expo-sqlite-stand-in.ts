// An in-memory stand-in for `expo-sqlite`, backed by `node:sqlite`. Jest and Node tests put it in
// place of `expo-sqlite`, so that the app's own data modules run for real against SQLite.
// Use `freshDatabase()` from `./fresh-database` to give each test the database of a new install.
// It follows the async API of expo-sqlite that the app uses:
// https://docs.expo.dev/versions/latest/sdk/sqlite/#sqlitedatabase
import { DatabaseSync, type SQLInputValue } from 'node:sqlite';

type Statement = 'read' | 'write' | 'commit';
type Fault = { error: Error; table: string | null; statement: Statement };

/**
 * The SQLite store behind the stand-in. Tests use it only for rows that no public read returns,
 * for state at the moment of a data change, or for a write that the screen must not see.
 */
export const sqlite = new DatabaseSync(':memory:');

const faults = new Set<Fault>();
const omissions = new Set<(source: string) => boolean>();
let hold: PromiseWithResolvers<void> | null = null;
let afterCommit: (() => void) | null = null;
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

async function enter(source: string, statement: Statement) {
  if (hold) await hold.promise;
  for (const fault of faults)
    if (fault.statement === statement && (fault.table === null || usesTable(source, fault.table)))
      throw fault.error;
}

const plain = <Row>(row: unknown) => ({ ...(row as object) }) as Row;

const queries = {
  async execAsync(source: string) {
    await enter(source, 'write');
    sqlite.exec(source);
  },
  async runAsync(source: string, ...params: unknown[]) {
    await enter(source, 'write');
    const result = sqlite.prepare(source).run(...bind(params));
    return { lastInsertRowId: Number(result.lastInsertRowid), changes: Number(result.changes) };
  },
  async getAllAsync<Row>(source: string, ...params: unknown[]) {
    await enter(source, 'read');
    for (const omits of omissions) if (omits(source)) return [];
    return sqlite
      .prepare(source)
      .all(...bind(params))
      .map((row) => plain<Row>(row));
  },
  async getFirstAsync<Row>(source: string, ...params: unknown[]) {
    await enter(source, 'read');
    const row = sqlite.prepare(source).get(...bind(params));
    return row === undefined ? null : plain<Row>(row);
  },
  isInTransactionSync: () => sqlite.isTransaction,
};

const database = {
  ...queries,
  /** Runs transactions one at a time, as the separate connection of expo-sqlite does. */
  withExclusiveTransactionAsync<T>(task: (tx: typeof queries) => Promise<T>): Promise<T> {
    const result = transactions.then(async () => {
      await database.execAsync('BEGIN');
      try {
        const value = await task(database);
        await enter('COMMIT', 'commit');
        sqlite.exec('COMMIT');
        const arm = afterCommit;
        afterCommit = null;
        arm?.();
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
 * `table`, only queries that use that table fail. Call the returned function to stop.
 */
export function failQueries(
  error: Error,
  options: { table?: string; writes?: boolean } = {},
): () => void {
  const statement = options.writes ? 'write' : 'read';
  const fault = { error, table: options.table ?? null, statement } as const;
  faults.add(fault);
  return () => faults.delete(fault);
}

/**
 * Runs `start` after the next commit. Before that commit, the returned function cancels `start`.
 * After that commit, it calls the stop function that `start` returned.
 */
function afterNextCommit(start: () => () => void): () => void {
  let stop = () => {};
  const arm = () => {
    stop = start();
  };
  afterCommit = arm;
  return () => {
    if (afterCommit === arm) afterCommit = null;
    stop();
  };
}

/**
 * Makes every read fail after the next commit, so that a write succeeds and the refresh after it
 * fails. Call the returned function to stop.
 */
export function failReadsAfterNextCommit(error: Error): () => void {
  return afterNextCommit(() => failQueries(error));
}

/**
 * Holds every statement after the next commit, so that a write succeeds and the refresh after it
 * stays pending until `release()`.
 */
export function holdQueriesAfterNextCommit() {
  return { release: afterNextCommit(() => holdQueries().release) };
}

/** Makes each commit of a transaction reject with `error`, so the transaction rolls back. */
export function failCommits(error: Error): () => void {
  const fault = { error, table: null, statement: 'commit' } as const;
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
 * Holds every statement until `release()`, or rejects the held queries with `fail(error)`.
 * Use it to assert what a screen shows while a read or a write is pending.
 */
export function holdQueries() {
  const current = Promise.withResolvers<void>();
  // A held statement handles the rejection. This handler covers a hold with no queries.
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
  afterCommit = null;
  hold?.resolve();
  hold = null;
}
