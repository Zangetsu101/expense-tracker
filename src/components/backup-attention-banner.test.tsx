import { act, render, screen, userEvent } from '@testing-library/react-native';
import { router } from 'expo-router';
import { AppState, Platform, type AppStateStatus } from 'react-native';
import { runScheduledBackup } from '@/lib/backup-background-task';
import { driveBackups } from '@/lib/drive-backup-adapter';
import { DriveError } from '@/lib/drive-backups';
import { google } from '@/test/fake-google';
import { freshDatabase } from '@/test/fresh-database';
import { BackupAttentionBanner } from './backup-attention-banner';

jest.mock('expo-sqlite', () => jest.requireActual('@/test/expo-sqlite-stand-in'));
jest.mock(
  '@/lib/google-sign-in',
  () => jest.requireActual('@/test/fake-google').googleSignInStandIn,
);
jest.mock('@/lib/google-drive', () => jest.requireActual('@/test/fake-google').googleDriveStandIn);
jest.mock('expo-router', () => ({ router: { push: jest.fn() } }));

const day = 24 * 60 * 60 * 1000;
const platform = Platform.OS;
let appState: (state: AppStateStatus) => void;
beforeEach(async () => {
  await freshDatabase();
  google.reset();
  Platform.OS = 'android';
  jest.spyOn(AppState, 'addEventListener').mockImplementation((_type, listener) => {
    appState = listener;
    return { remove: () => {} };
  });
});
afterEach(() => {
  jest.restoreAllMocks();
  Platform.OS = platform;
});

async function connectDrive() {
  expect((await driveBackups.connect()).kind).toBe('connected');
}

/** Backup operations run one at a time, so this waits until the banner has read the state. */
const readsDone = () => act(() => driveBackups.status());

test('no banner while backups are healthy or only waiting for internet', async () => {
  await connectDrive();
  google.failUploads(new DriveError('network', 'offline'));
  await runScheduledBackup(true);
  await render(<BackupAttentionBanner />);
  await readsDone();
  expect(screen.queryByRole('alert')).not.toBeOnTheScreen();
});

test('a problem that needs attention shows until a backup succeeds', async () => {
  await connectDrive();
  const restore = google.failUploads(new DriveError('auth', 'Invalid Credentials'));
  await runScheduledBackup(true);
  await render(<BackupAttentionBanner />);
  expect(await screen.findByRole('alert')).toHaveTextContent(
    'Google Drive access was removed. Reconnect to keep backing up.',
  );
  const user = userEvent.setup();
  await user.press(screen.getByRole('button', { name: 'Open backup settings' }));
  expect(router.push).toHaveBeenCalledWith('/settings');

  restore();
  await act(() => runScheduledBackup(true));
  await readsDone();
  expect(screen.queryByRole('alert')).not.toBeOnTheScreen();

  // A change that sends no notice shows when the app becomes active again.
  google.failUploads(new DriveError('quota', 'quota'));
  await act(() => driveBackups.runDue(true));
  await readsDone();
  expect(screen.queryByRole('alert')).not.toBeOnTheScreen();
  await act(async () => appState('active'));
  expect(await screen.findByRole('alert')).toHaveTextContent(
    'Your Google Drive is full. Free up space, then retry.',
  );
});

test('an overdue schedule shows a banner', async () => {
  const now = Date.now();
  const clock = jest.spyOn(Date, 'now').mockReturnValue(now - 3 * day);
  await connectDrive();
  clock.mockRestore();
  google.failUploads(new DriveError('network', 'offline'));
  await runScheduledBackup();
  await render(<BackupAttentionBanner />);
  expect(await screen.findByRole('alert')).toHaveTextContent(
    /^No backup since .*\. The app couldn’t reach Google Drive\.$/,
  );
});

test('no banner on other platforms', async () => {
  Platform.OS = 'ios';
  await connectDrive();
  google.failUploads(new DriveError('auth', ''));
  await runScheduledBackup(true);
  await render(<BackupAttentionBanner />);
  await readsDone();
  expect(screen.queryByRole('alert')).not.toBeOnTheScreen();
});
