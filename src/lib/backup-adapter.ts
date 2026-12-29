import { notifyDataChanged } from './data-changes.ts';
import * as DocumentPicker from 'expo-document-picker';
import * as FileSystem from 'expo-file-system/legacy';
import { File } from 'expo-file-system';
import * as Sharing from 'expo-sharing';
import { database, favoriteAccountIdSql } from '@/lib/database';
import { restoreLegsRows } from '@/lib/backup-restore';
import { restoreLegacyRows } from '@/lib/backup-v1-restore';
import { tablesByVersion, type BackupV4, type LegsBackup } from '@/lib/backup-v2';
import { legOrder } from '@/lib/ledger-store';
import { readAll } from '@/lib/read-all';
import type { BackupDocuments, BackupStore } from '@/lib/backup';

/** Selects the fields in a backup table in their export order. */
function selectBackupRows({
  table,
  uniqueKey,
  fields,
  optional,
}: {
  table: string;
  uniqueKey: readonly string[];
  fields: object;
  optional?: object;
}) {
  // A Leg has no unique key, so the Legs of a Transaction come in the order that the app
  // reads them in (ADR 0014).
  const order = table === 'legs' ? `transactionId, ${legOrder}` : uniqueKey.join(', ');
  const columns = [...Object.keys(fields), ...(optional ? Object.keys(optional) : [])];
  return `SELECT ${columns.join(', ')} FROM ${table} ORDER BY ${order}`;
}

export const backupStore: BackupStore = {
  async snapshot() {
    const db = await database();
    let snapshot!: LegsBackup;
    await db.withExclusiveTransactionAsync(async (tx) => {
      const { v3Row, v4Row } = await readAll({
        v3Row: tx.getFirstAsync(
          `SELECT 1 FROM investments
          UNION ALL SELECT 1 FROM accounts WHERE archived = 1 LIMIT 1`,
        ),
        v4Row: tx.getFirstAsync(
          `SELECT 1 FROM card_earlier_days
          UNION ALL SELECT 1 FROM card_changed_statements LIMIT 1`,
        ),
      });
      const v3OrV2 = v3Row ? 3 : 2;
      const schemaVersion = v4Row ? 4 : v3OrV2;
      const { favorite, displayRate, tables } = await readAll({
        favorite: tx.getFirstAsync<{ id: number | null }>(`SELECT ${favoriteAccountIdSql} AS id`),
        displayRate: tx.getFirstAsync<{ value: string }>(
          "SELECT value FROM app_settings WHERE key = 'displayRate'",
        ),
        tables: readAll(
          Object.fromEntries(
            Object.entries(tablesByVersion[schemaVersion]).map(([name, table]) => [
              name,
              tx.getAllAsync(selectBackupRows(table)),
            ]),
          ),
        ),
      });
      const rows = tables as Omit<BackupV4, 'schemaVersion' | 'settings'>;
      const accountRows = rows.accounts.map(({ archived, ...rest }) =>
        archived ? { ...rest, archived: true } : rest,
      );
      const transactions = rows.transactions.map((row) => ({
        ...row,
        excludeFromReport: Boolean(row.excludeFromReport),
      }));
      const settings = {
        favoriteAccountId: favorite?.id ?? null,
        displayRate: displayRate ? JSON.parse(displayRate.value) : null,
      };
      snapshot = {
        schemaVersion,
        ...rows,
        accounts: accountRows,
        transactions,
        settings,
      } as LegsBackup;
    });
    return snapshot;
  },
  async replace(data) {
    const db = await database();
    await db.withExclusiveTransactionAsync((tx) =>
      data.schemaVersion === 1 ? restoreLegacyRows(tx, data) : restoreLegsRows(tx, data),
    );
    notifyDataChanged();
  },
};

export const backupDocuments: BackupDocuments = {
  async shareJson(name, text) {
    if (!(await Sharing.isAvailableAsync()))
      throw new Error('Sharing is unavailable on this device.');
    const uri = `${FileSystem.cacheDirectory}${name}`;
    await FileSystem.writeAsStringAsync(uri, text);
    await Sharing.shareAsync(uri, { mimeType: 'application/json', dialogTitle: 'Save backup' });
  },
  async pickJsonDocument() {
    const result = await DocumentPicker.getDocumentAsync({
      type: 'application/json',
      copyToCacheDirectory: false,
    });
    if (result.canceled) return null;
    const { uri, name } = result.assets[0];
    return { uri, name };
  },
  readText: (uri) => new File(uri).text(),
};
