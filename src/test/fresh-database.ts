import assert from 'node:assert/strict';
import type { SQLInputValue } from 'node:sqlite';
import { checkLedger } from '@/lib/backup-restore';
import { database } from '@/lib/database';
import { expoQueries } from './expo-queries';
import { finishTransactions, resetQueryFaults, sqlite } from './expo-sqlite-stand-in';

type Row = Record<string, SQLInputValue>;

let newInstall: Map<string, Row[]> | undefined;
let skipCheck = false;

/**
 * Turns off the ledger check until the next `freshDatabase()`, for a test that stores bad data on
 * purpose. The test fails if its data is valid.
 */
export function skipLedgerCheck() {
  skipCheck = true;
}

// Jest gives a global afterEach(). Node tests get it from `node:test`, which does not work in Jest.
const jestGlobals = globalThis as { afterEach?: (check: () => Promise<void>) => void };
const afterEachTest = jestGlobals.afterEach ?? process.getBuiltinModule('node:test').afterEach;

afterEachTest(async () => {
  await finishTransactions();
  if (!newInstall) return;
  const check = checkLedger(expoQueries(sqlite));
  if (skipCheck) await assert.rejects(check, 'The data is valid. Remove skipLedgerCheck().');
  else await check;
});

function triggers() {
  const rows = sqlite.prepare("SELECT name, sql FROM sqlite_master WHERE type = 'trigger'").all();
  return rows.map((row) => ({ name: String(row.name), sql: String(row.sql) }));
}

function tableNames() {
  const rows = sqlite.prepare("SELECT name FROM sqlite_master WHERE type = 'table'").all();
  return rows.map((row) => String(row.name));
}

function saveRows() {
  const tables = new Map<string, Row[]>();
  for (const table of tableNames())
    tables.set(table, sqlite.prepare(`SELECT * FROM "${table}"`).all() as Row[]);
  return tables;
}

// Tests do not change the schema, so a reset only puts back the rows of each table. The triggers
// are dropped during the reset, because some of them block a delete. CI runs Node 22, which has
// no `DatabaseSync.serialize()`.
function restoreRows(tables: Map<string, Row[]>) {
  const foreignKeys = sqlite.prepare('PRAGMA foreign_keys').get()?.foreign_keys;
  const saved = triggers();
  sqlite.exec('PRAGMA foreign_keys = OFF; BEGIN');
  try {
    for (const { name } of saved) sqlite.exec(`DROP TRIGGER "${name}"`);
    for (const table of tableNames()) sqlite.exec(`DELETE FROM "${table}"`);
    for (const [table, rows] of tables)
      for (const row of rows) {
        const columns = Object.keys(row);
        const names = columns.map((column) => `"${column}"`).join(', ');
        const values = columns.map(() => '?').join(', ');
        sqlite
          .prepare(`INSERT INTO "${table}" (${names}) VALUES (${values})`)
          .run(...columns.map((column) => row[column]));
      }
    for (const { sql } of saved) sqlite.exec(sql);
    sqlite.exec('COMMIT');
  } catch (error) {
    sqlite.exec('ROLLBACK');
    throw error;
  } finally {
    sqlite.exec(`PRAGMA foreign_keys = ${foreignKeys ? 'ON' : 'OFF'}`);
  }
}

/**
 * Gives the test the database of a new install: the schema, the Cash Account as the favorite,
 * and the Other category. It also clears the faults and holds of the last test. Call it before
 * each test, after `expo-sqlite` is replaced with `./expo-sqlite-stand-in`.
 */
export async function freshDatabase() {
  resetQueryFaults();
  skipCheck = false;
  if (newInstall) restoreRows(newInstall);
  else {
    await database();
    newInstall = saveRows();
  }
}
