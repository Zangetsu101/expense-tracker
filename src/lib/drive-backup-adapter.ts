import { encodeBackup } from '@/lib/backup';
import { backupStore } from '@/lib/backup-adapter';
import { database } from '@/lib/database';
import {
  createDriveBackups,
  disconnectedState,
  type ConnectedBackupState,
  type DriveBackupState,
} from '@/lib/drive-backups';
import { createGoogleDrive } from '@/lib/google-drive';
import { accessToken, invalidateToken, signIn, signOut } from '@/lib/google-sign-in';

const settingsKey = 'driveBackups';
type UnmarkedState = Omit<ConnectedBackupState, 'status' | 'account'> & {
  status?: undefined;
  account: ConnectedBackupState['account'] | null;
  awaitingChoice?: boolean;
};

export const driveBackups = createDriveBackups({
  async load() {
    const row = await (
      await database()
    ).getFirstAsync<{ value: string }>('SELECT value FROM app_settings WHERE key = ?', [
      settingsKey,
    ]);
    if (!row) return disconnectedState;
    const stored = JSON.parse(row.value) as DriveBackupState | UnmarkedState;
    if (stored.status) return stored;
    // A test build of 0.2.0 saved the state without a status. Convert it to the new form.
    // Remove this conversion and UnmarkedState in 0.2.1. Only test phones have these rows.
    const { account, awaitingChoice, folderId, connectedAt, ...rest } = stored;
    if (!account) return disconnectedState;
    if (awaitingChoice) return { status: 'awaitingChoice', account, folderId, connectedAt };
    return { ...rest, status: 'connected', account, folderId, connectedAt };
  },
  async save(state) {
    await (
      await database()
    ).runAsync('INSERT OR REPLACE INTO app_settings (key, value) VALUES (?, ?)', [
      settingsKey,
      JSON.stringify(state),
    ]);
  },
  signIn,
  signOut,
  drive: createGoogleDrive({
    accessToken,
    invalidate: invalidateToken,
    fetch: (url, init) => fetch(url, init),
  }),
  async snapshot() {
    const data = await backupStore.snapshot();
    return { json: encodeBackup(data), transactions: data.transactions.length };
  },
  replace: (data) => backupStore.replace(data),
  now: () => Date.now(),
});
