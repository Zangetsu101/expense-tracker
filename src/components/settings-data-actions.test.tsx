import { act, screen, userEvent } from '@testing-library/react-native';
import { usePreventRemove } from 'expo-router/react-navigation';
import { Platform } from 'react-native';
import { addExpense, liquid, replaceAccounts } from '@/test/app-data';
import { failQueries, holdQueries } from '@/test/expo-sqlite-stand-in';
import { deviceFiles } from '@/test/fake-device-files';
import { google } from '@/test/fake-google';
import { freshDatabase } from '@/test/fresh-database';
import { renderWithQueries } from '@/test/render-with-queries';
import { SettingsDataActions } from './settings-data-actions';

jest.mock('expo-sqlite', () => jest.requireActual('@/test/expo-sqlite-stand-in'));
jest.mock(
  '@/lib/google-sign-in',
  () => jest.requireActual('@/test/fake-google').googleSignInStandIn,
);
jest.mock('@/lib/google-drive', () => jest.requireActual('@/test/fake-google').googleDriveStandIn);
jest.mock(
  'expo-file-system/legacy',
  () => jest.requireActual('@/test/fake-device-files').legacyFileSystemStandIn,
);
jest.mock('expo-sharing', () => jest.requireActual('@/test/fake-device-files').sharingStandIn);
jest.mock('expo-router', () => ({ Stack: { Screen: () => null } }));
jest.mock('expo-router/react-navigation', () => ({ usePreventRemove: jest.fn() }));

const csvUri = 'content://downloads/expense-transactions.csv';
const backupUri = expect.stringMatching(/^file:\/\/\/cache\/expense-backup-.*\.json$/);
const exportLabel = 'Export transactions CSV';
const platform = Platform.OS;
beforeEach(async () => {
  await freshDatabase();
  deviceFiles.reset();
  google.reset();
  Platform.OS = 'android';
});
afterEach(() => {
  Platform.OS = platform;
});

/** Opens the actions after the backup card has read the Drive state. */
async function open(onBusyChange?: (busy: boolean) => void) {
  await renderWithQueries(<SettingsDataActions onBusyChange={onBusyChange} />);
  await screen.findByRole('button', { name: 'Connect Google Drive' });
}
const leavingBlocked = () => jest.mocked(usePreventRemove).mock.calls.at(-1)?.[0];

test('pending work blocks duplicate actions and leaving, and reports success only after completion', async () => {
  const [wise] = await replaceAccounts(liquid('Wise'));
  await addExpense(wise, 1250, new Date(2026, 10, 12));
  const user = userEvent.setup();
  const onBusyChange = jest.fn();
  await open(onBusyChange);
  expect(onBusyChange).toHaveBeenLastCalledWith(false);
  const hold = holdQueries();
  await user.press(screen.getByRole('button', { name: exportLabel }));

  expect(screen.getByRole('button', { name: exportLabel })).toBeBusy();
  for (const name of [exportLabel, 'Share a backup file', 'Restore', 'Connect Google Drive'])
    expect(screen.getByRole('button', { name })).toBeDisabled();
  expect(screen.getByText('Export transactions CSV in progress…')).toBeOnTheScreen();
  expect(screen.queryByText('Transactions CSV exported.')).not.toBeOnTheScreen();
  expect(onBusyChange).toHaveBeenLastCalledWith(true);
  expect(leavingBlocked()).toBe(true);
  await user.press(screen.getByRole('button', { name: exportLabel }));

  await act(async () => hold.release());
  expect(await screen.findByText('Transactions CSV exported.')).toBeOnTheScreen();
  expect(deviceFiles.writes).toEqual([csvUri]);
  expect(deviceFiles.files.get(csvUri)).toBe(
    'Type,Amount,Currency,Account,Transfer Destination,Category,Date,Note,Exclude Report\r\n' +
      `"EXPENSE","-12.50","USD","Wise","","","2026-11-12","","false"\r\n`,
  );
  expect(onBusyChange).toHaveBeenLastCalledWith(false);
  expect(leavingBlocked()).toBe(false);
  for (const name of [exportLabel, 'Share a backup file'])
    expect(screen.getByRole('button', { name })).toBeEnabled();
});

test('cancelling CSV export never reports success', async () => {
  const user = userEvent.setup();
  deviceFiles.folderAllowed = false;
  await open();
  await user.press(screen.getByRole('button', { name: exportLabel }));

  expect(await screen.findByText('Export transactions CSV cancelled.')).toBeOnTheScreen();
  expect(screen.queryByText('Transactions CSV exported.')).not.toBeOnTheScreen();
  expect(screen.queryByRole('alert')).not.toBeOnTheScreen();
  expect(screen.getByRole('button', { name: exportLabel })).toBeEnabled();
  expect(deviceFiles.writes).toEqual([]);
});

/** Opens the actions and runs an export that fails, as a failing disk does. */
async function failExport() {
  const user = userEvent.setup();
  await open();
  const stop = failQueries(new Error('disk unavailable'));
  await user.press(screen.getByRole('button', { name: exportLabel }));
  expect(await screen.findByRole('alert')).toHaveTextContent(
    'Export transactions CSV failed. disk unavailable',
  );
  stop();
  return user;
}

test('Retry runs the export again after a failure', async () => {
  const user = await failExport();
  expect(deviceFiles.writes).toEqual([]);
  await user.press(screen.getByRole('button', { name: 'Retry' }));

  expect(await screen.findByText('Transactions CSV exported.')).toBeOnTheScreen();
  expect(deviceFiles.writes).toEqual([csvUri]);
  expect(screen.queryByRole('alert')).not.toBeOnTheScreen();
});

test('Retry stays blocked during a backup and resumes when the backup finishes', async () => {
  const user = await failExport();
  const sharing = deviceFiles.holdSharing();
  await user.press(screen.getByRole('button', { name: 'Share a backup file' }));
  expect(await screen.findByText('Preparing backup file…')).toBeOnTheScreen();
  expect(screen.getByRole('button', { name: 'Retry' })).toBeDisabled();
  expect(leavingBlocked()).toBe(true);
  await user.press(screen.getByRole('button', { name: 'Retry' }));

  await act(async () => sharing.release());
  expect(screen.getByRole('button', { name: 'Retry' })).toBeEnabled();
  expect(deviceFiles.writes).toEqual([backupUri]);
  await user.press(screen.getByRole('button', { name: 'Retry' }));
  expect(await screen.findByText('Transactions CSV exported.')).toBeOnTheScreen();
  expect(deviceFiles.writes).toEqual([backupUri, csvUri]);
});

test('a failure after a successful export shows only the failure', async () => {
  const user = userEvent.setup();
  await open();
  await user.press(screen.getByRole('button', { name: exportLabel }));
  expect(await screen.findByText('Transactions CSV exported.')).toBeOnTheScreen();
  failQueries(new Error('disk unavailable'));
  await user.press(screen.getByRole('button', { name: exportLabel }));
  expect(await screen.findByRole('alert')).toHaveTextContent(
    'Export transactions CSV failed. disk unavailable',
  );
  expect(screen.queryByText('Transactions CSV exported.')).not.toBeOnTheScreen();
});
