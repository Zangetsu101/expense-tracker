import assert from 'node:assert/strict';
import { registerHooks } from 'node:module';
import { test } from 'node:test';
import * as fc from 'fast-check';
import { resolveSource } from '../test/node-source-resolve.ts';
import { registerSqliteStandIn } from '../test/node-sqlite-stand-in.ts';

registerSqliteStandIn();
const unusedDeviceModules = {
  'expo-document-picker': 'data:text/javascript,',
  'expo-file-system': 'data:text/javascript,export class File {}',
  'expo-file-system/legacy': 'data:text/javascript,',
  'expo-sharing': 'data:text/javascript,',
};
registerHooks({ resolve: resolveSource(unusedDeviceModules) });
const { sqlite } = await import('../test/expo-sqlite-stand-in.ts');
const { freshDatabase } = await import('../test/fresh-database.ts');
const { randomLedger, saveLedger } = await import('../test/random-ledger.ts');
const { restoreBackup, shareBackup } = await import('./backup.ts');
const { backupStore } = await import('./backup-adapter.ts');
const { checkLedger } = await import('./backup-restore.ts');
const { database } = await import('./database.ts');

async function sharedBackupText() {
  let shared = '';
  await shareBackup(backupStore, {
    shareJson: async (_name, text) => {
      shared = text;
    },
  });
  return shared;
}

const restoreText = (text: string) =>
  restoreBackup(
    backupStore,
    {
      pickJsonDocument: async () => ({ uri: 'content://backup', name: 'backup.json' }),
      readText: async () => text,
    },
    async () => true,
  );

/**
 * The export and the restore share one list of columns. When this list misses a column, both
 * backups miss it and are equal. So this function reads all tables and columns from SQLite.
 */
function storedRows() {
  const names = sqlite.prepare("SELECT name FROM sqlite_master WHERE type = 'table'").all();
  return Object.fromEntries(
    names.map(({ name }) => {
      const rows = sqlite.prepare(`SELECT * FROM ${name}`).all();
      // A restore gives new ids to Legs (ADR 0014).
      if (name === 'legs') for (const row of rows) delete row.id;
      return [name, rows.map((row) => JSON.stringify(row)).sort()];
    }),
  );
}

test('a backup of any ledger restores the same data on a new install', async () => {
  await fc.assert(
    fc.asyncProperty(randomLedger, async (ledger) => {
      await freshDatabase();
      await saveLedger(ledger);
      const savedRows = storedRows();
      const backup = await sharedBackupText();

      await freshDatabase();
      assert.equal(await restoreText(backup), true);

      await checkLedger(await database());
      assert.deepEqual(storedRows(), savedRows);
      assert.deepEqual(JSON.parse(await sharedBackupText()), JSON.parse(backup));
    }),
    { numRuns: 200 },
  );
});
