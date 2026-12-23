import type { DatabaseSync, SQLInputValue } from 'node:sqlite';
import type { SQLiteDatabase } from 'expo-sqlite';

export type ExpoQueries = Pick<
  SQLiteDatabase,
  'execAsync' | 'getAllAsync' | 'getFirstAsync' | 'runAsync' | 'isInTransactionSync'
>;

const largestLong = 2n ** 63n - 1n;

/**
 * On Android, expo-sqlite binds a whole number as a 64-bit INTEGER, and limits it to that range.
 * node:sqlite binds only a BigInt as an INTEGER, and binds each number as a REAL.
 */
function bindValue(value: SQLInputValue): SQLInputValue {
  if (!Number.isInteger(value)) return value;
  const whole = BigInt(value as number);
  if (whole > largestLong) return largestLong;
  return whole < -largestLong - 1n ? -largestLong - 1n : whole;
}

const isNamedValues = (value: unknown): value is Record<string, SQLInputValue> =>
  typeof value === 'object' && value !== null && !ArrayBuffer.isView(value);

const bindNamedValues = (values: Record<string, SQLInputValue>) =>
  Object.fromEntries(Object.entries(values).map(([name, value]) => [name, bindValue(value)]));

/** Takes the parameters of expo-sqlite: one array, one object of named values, or a list. */
export function bind(params: unknown[]): SQLInputValue[] {
  const [first] = params;
  const values = params.length === 1 && Array.isArray(first) ? first : params;
  // The types of node:sqlite have no list that starts with an object of named values.
  return values.map((value) =>
    isNamedValues(value) ? bindNamedValues(value) : bindValue(value),
  ) as SQLInputValue[];
}

// node:sqlite returns rows without a prototype. Copy them, as expo-sqlite gives plain objects.
export const plain = <Row>(row: unknown) => ({ ...(row as object) }) as Row;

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

export type ExpoConnection = ExpoQueries & {
  withExclusiveTransactionAsync(task: (tx: ExpoConnection) => Promise<void>): Promise<void>;
};

/**
 * Gives `expoQueries(db)` and the transaction method of expo-sqlite. As in the stand-in, a task
 * that fails rolls back the transaction.
 */
export function expoConnection(db: DatabaseSync): ExpoConnection {
  const connection: ExpoConnection = {
    ...expoQueries(db),
    async withExclusiveTransactionAsync(task) {
      db.exec('BEGIN');
      try {
        await task(connection);
        db.exec('COMMIT');
      } catch (error) {
        if (db.isTransaction) db.exec('ROLLBACK');
        throw error;
      }
    },
  };
  return connection;
}
