import type { DatabaseSync, SQLInputValue } from 'node:sqlite';
import type { SQLiteDatabase } from 'expo-sqlite';

export type ExpoQueries = Pick<
  SQLiteDatabase,
  'execAsync' | 'getAllAsync' | 'getFirstAsync' | 'runAsync' | 'isInTransactionSync'
>;

/** Takes the parameters of expo-sqlite: one array, one object of named values, or a list. */
function bind(params: unknown[]): SQLInputValue[] {
  const [first] = params;
  if (params.length === 1 && Array.isArray(first)) return first;
  return params as SQLInputValue[];
}

const plain = <Row>(row: unknown) => ({ ...(row as object) }) as Row;

/**
 * Gives the async query methods of expo-sqlite over a `node:sqlite` database. Use it to pass a
 * connection to a data function. To replace `expo-sqlite` for the whole app, use
 * `registerSqliteStandIn()` instead.
 */
export function expoQueries(db: DatabaseSync): ExpoQueries {
  return {
    async execAsync(source: string) {
      db.exec(source);
    },
    async runAsync(source: string, ...params: unknown[]) {
      const result = db.prepare(source).run(...bind(params));
      return { lastInsertRowId: Number(result.lastInsertRowid), changes: Number(result.changes) };
    },
    async getAllAsync<Row>(source: string, ...params: unknown[]) {
      return db
        .prepare(source)
        .all(...bind(params))
        .map((row) => plain<Row>(row));
    },
    async getFirstAsync<Row>(source: string, ...params: unknown[]) {
      const row = db.prepare(source).get(...bind(params));
      return row === undefined ? null : plain<Row>(row);
    },
    isInTransactionSync: () => db.isTransaction,
  };
}
