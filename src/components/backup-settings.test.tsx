import { act, render, screen, userEvent, within } from '@testing-library/react-native';
import type { ReactNode } from 'react';
import { Alert, Platform } from 'react-native';
import { listManagedAccounts } from '@/lib/accounts';
import { decodeBackup, encodeBackup } from '@/lib/backup';
import { backupStore } from '@/lib/backup-adapter';
import { runScheduledBackup } from '@/lib/backup-background-task';
import { driveBackups } from '@/lib/drive-backup-adapter';
import { DriveError } from '@/lib/drive-backups';
import { liquid, replaceAccounts } from '@/test/app-data';
import { deviceFiles } from '@/test/fake-device-files';
import { google } from '@/test/fake-google';
import { failQueries } from '@/test/expo-sqlite-stand-in';
import { freshDatabase } from '@/test/fresh-database';
import { BackupSettings } from './backup-settings';

jest.mock('expo-sqlite', () => jest.requireActual('@/test/expo-sqlite-stand-in'));
jest.mock(
  '@/lib/google-sign-in',
  () => jest.requireActual('@/test/fake-google').googleSignInStandIn,
);
jest.mock('@/lib/google-drive', () => jest.requireActual('@/test/fake-google').googleDriveStandIn);
jest.mock(
  'expo-document-picker',
  () => jest.requireActual('@/test/fake-device-files').documentPickerStandIn,
);
jest.mock(
  'expo-file-system',
  () => jest.requireActual('@/test/fake-device-files').fileSystemStandIn,
);
jest.mock(
  'expo-file-system/legacy',
  () => jest.requireActual('@/test/fake-device-files').legacyFileSystemStandIn,
);
jest.mock('expo-sharing', () => jest.requireActual('@/test/fake-device-files').sharingStandIn);

/** The scheduler for background tasks on Android. */
const mockScheduler = { available: true, registered: new Set<string>() };
jest.mock('expo-task-manager', () => ({
  defineTask: () => {},
  isAvailableAsync: async () => mockScheduler.available,
  isTaskRegisteredAsync: async (name: string) => mockScheduler.registered.has(name),
}));
jest.mock('expo-background-task', () => ({
  BackgroundTaskResult: { Success: 1, Failed: 2 },
  BackgroundTaskStatus: { Restricted: 1, Available: 2 },
  getStatusAsync: async () => 2,
  registerTaskAsync: async (name: string) => mockScheduler.registered.add(name),
  unregisterTaskAsync: async (name: string) => mockScheduler.registered.delete(name),
}));
jest.mock('@expo/ui', () => {
  const { Pressable, Text, View } =
    jest.requireActual<typeof import('react-native')>('react-native');
  return {
    Host: ({ children }: { children: ReactNode }) => <View>{children}</View>,
    Column: ({ children }: { children: ReactNode }) => <View>{children}</View>,
    Text: ({ children }: { children: ReactNode }) => <Text>{children}</Text>,
    Button: ({
      label,
      onPress,
      children,
    }: {
      label: string;
      onPress: () => void;
      children: ReactNode;
    }) => (
      <Pressable accessibilityRole="button" accessibilityLabel={label} onPress={onPress}>
        {children}
      </Pressable>
    ),
    BottomSheet: ({ isPresented, children }: { isPresented: boolean; children: ReactNode }) =>
      isPresented ? <View testID="sheet">{children}</View> : null,
  };
});

const day = 24 * 60 * 60 * 1000;
const me = 'you@example.com';
const platform = Platform.OS;
let alert: jest.SpyInstance<ReturnType<typeof Alert.alert>, Parameters<typeof Alert.alert>>;
beforeEach(async () => {
  await freshDatabase();
  google.reset();
  deviceFiles.reset();
  mockScheduler.available = true;
  mockScheduler.registered.clear();
  Platform.OS = 'android';
  alert = jest.spyOn(Alert, 'alert').mockImplementation(() => {});
});
afterEach(() => {
  jest.restoreAllMocks();
  Platform.OS = platform;
});

/** The text of a backup of these Accounts. The database stays as a new install. */
async function backupOf(...names: string[]) {
  await replaceAccounts(...names.map((name) => liquid(name)));
  const json = encodeBackup(await backupStore.snapshot());
  await freshDatabase();
  return json;
}
const accountNames = async () => (await listManagedAccounts()).map((account) => account.name);

/** Connects the Drive of `you@example.com`, which has no backups, before the screen opens. */
async function connectDrive() {
  const result = await driveBackups.connect();
  expect(result.kind).toBe('connected');
}

/** Runs a backup that fails with `error`. Later uploads succeed. */
async function failBackup(error: Error) {
  const restore = google.failUploads(error);
  await runScheduledBackup(true);
  restore();
}

async function mount(props: { disabled?: boolean } = {}) {
  const onBusyChange = jest.fn();
  await render(<BackupSettings disabled={props.disabled ?? false} onBusyChange={onBusyChange} />);
  return { onBusyChange };
}
const button = (name: string | RegExp) => screen.getByRole('button', { name });
async function chooseAlert(label: string) {
  const option = alert.mock.calls.at(-1)?.[2]?.find((candidate) => candidate.text === label);
  expect(option?.onPress).toBeDefined();
  await act(async () => option!.onPress!());
}

describe('not connected', () => {
  test('offers Connect, sharing a file and restoring from a file', async () => {
    await mount();
    expect(await screen.findByText('Back up to Google Drive')).toBeOnTheScreen();
    expect(button('Connect Google Drive')).toBeEnabled();
    expect(button('Share a backup file')).toBeEnabled();
    expect(screen.queryByRole('button', { name: 'Schedule' })).not.toBeOnTheScreen();
    expect(screen.queryByRole('button', { name: 'Google account' })).not.toBeOnTheScreen();

    const user = userEvent.setup();
    deviceFiles.pick('backup.json', await backupOf('Restored'));
    await user.press(button('Restore'));
    expect(alert.mock.calls.at(-1)?.[1]).toMatch(/^Selected: backup\.json\n/);
    await chooseAlert('Cancel');
    expect(screen.queryByText(/Backup restored/)).not.toBeOnTheScreen();
    expect(await accountNames()).toEqual(['Cash']);
  });

  test('connecting to an empty Drive shows the first backup and the daily schedule', async () => {
    await mount();
    const user = userEvent.setup();
    await user.press(await screen.findByRole('button', { name: 'Connect Google Drive' }));
    expect(await screen.findByRole('button', { name: 'Google account' })).toHaveAccessibilityValue({
      text: me,
    });
    expect(screen.getByText(/^Last backup: Today at /)).toBeOnTheScreen();
    expect(button('Back up now')).toBeEnabled();
    expect(button('Schedule')).toHaveAccessibilityValue({ text: 'Daily' });
    expect(screen.getByText('Backs up daily. Keeps the latest 7 backups.')).toBeOnTheScreen();
    expect(google.drive.files.size).toBe(1);
    expect(mockScheduler.registered).toEqual(new Set(['expense-tracker-scheduled-backup']));
  });

  test('cancelling the account chooser changes nothing', async () => {
    google.chooser = null;
    await mount();
    const user = userEvent.setup();
    await user.press(await screen.findByRole('button', { name: 'Connect Google Drive' }));
    expect(button('Connect Google Drive')).toBeEnabled();
    expect(screen.queryByTestId('sheet')).not.toBeOnTheScreen();
    expect(await driveBackups.status()).toEqual({ status: 'disconnected' });
  });

  test('a sign-in failure shows the reason and keeps Connect available', async () => {
    google.signInError = new Error('DEVELOPER_ERROR');
    await mount();
    const user = userEvent.setup();
    await user.press(await screen.findByRole('button', { name: 'Connect Google Drive' }));
    expect(screen.getByRole('alert')).toHaveTextContent('DEVELOPER_ERROR');
    expect(button('Connect Google Drive')).toBeEnabled();
  });
});

describe('backups found at first connect', () => {
  /** Another phone made two backups in the Drive of `you@example.com`. */
  async function connectToFound() {
    const json = await backupOf('Restored');
    const size = 1.2 * 1024 * 1024;
    google.drive.addBackup(me, { json, size, createdAt: Date.now() - 3 * day, transactions: 2300 });
    google.drive.addBackup(me, { json, size, createdAt: Date.now() - day, transactions: 2318 });
    await mount();
    const user = userEvent.setup();
    await user.press(await screen.findByRole('button', { name: 'Connect Google Drive' }));
    return user;
  }

  test('the sheet offers the newest backup first, other backups, and keeping local data', async () => {
    await connectToFound();
    const sheet = within(screen.getByTestId('sheet'));
    expect(sheet.getByText('Backups found in Google Drive')).toBeOnTheScreen();
    expect(sheet.getByText(/1\.2 MB · 2,318 transactions$/)).toBeOnTheScreen();
    expect(sheet.getByRole('button', { name: 'Choose another backup…' })).toBeOnTheScreen();
    expect(sheet.getByRole('button', { name: 'Keep this phone’s data' })).toBeOnTheScreen();
    expect(google.drive.files.size).toBe(2);
  });

  test('closing the sheet leaves the schedule off and offers Review backups', async () => {
    const user = await connectToFound();
    await user.press(within(screen.getByTestId('sheet')).getByRole('button', { name: 'Cancel' }));
    expect(screen.queryByRole('button', { name: 'Schedule' })).not.toBeOnTheScreen();
    expect(screen.getByText(/Choose what to do with them\.$/)).toBeOnTheScreen();

    await user.press(button('Review backups'));
    expect(
      within(screen.getByTestId('sheet')).getByText('Backups found in Google Drive'),
    ).toBeOnTheScreen();
  });

  test('restoring the newest backup asks for confirmation first', async () => {
    const user = await connectToFound();
    await user.press(button('Restore the newest backup'));
    expect(alert.mock.calls.at(-1)?.[0]).toBe('Replace all current data?');
    expect(alert.mock.calls.at(-1)?.[1]).toMatch(
      /^Selected: Google Drive backup from Yesterday at /,
    );
    expect(await accountNames()).toEqual(['Cash']);
    await chooseAlert('Replace data');
    expect(
      await screen.findByText('Backup restored. Current data has been replaced.'),
    ).toBeOnTheScreen();
    expect(await accountNames()).toEqual(['Restored']);
    expect(button('Schedule')).toHaveAccessibilityValue({ text: 'Daily' });
  });

  test('keeping this phone’s data backs up now', async () => {
    const user = await connectToFound();
    await user.press(button('Keep this phone’s data'));
    expect(await screen.findByText(/^Last backup: Today at /)).toBeOnTheScreen();
    expect(google.drive.files.size).toBe(3);
    expect(await accountNames()).toEqual(['Cash']);
  });

  test('Choose another backup lists every backup and a file option', async () => {
    const user = await connectToFound();
    await user.press(button('Choose another backup…'));
    const sheet = within(screen.getByTestId('sheet'));
    expect(sheet.getByText('Restore a backup')).toBeOnTheScreen();
    expect(sheet.getAllByText(/ · 2,3\d\d transactions$/)).toHaveLength(2);
    expect(sheet.getByRole('button', { name: 'Choose a file…' })).toBeOnTheScreen();
  });

  test('restoring a file counts as the choice and turns on the schedule', async () => {
    deviceFiles.pick('from-email.json', await backupOf('From email'));
    const user = await connectToFound();
    await user.press(button('Choose another backup…'));
    await user.press(button('Choose a file…'));
    await chooseAlert('Replace data');
    expect(await screen.findByRole('button', { name: 'Schedule' })).toHaveAccessibilityValue({
      text: 'Daily',
    });
    expect(screen.getByText('Backup restored. Current data has been replaced.')).toBeOnTheScreen();
    expect(await accountNames()).toEqual(['From email']);
    expect(google.drive.files.size).toBe(3);
  });
});

describe('connected', () => {
  test('the card shows the Google account photo', async () => {
    await connectDrive();
    await mount();
    expect(await screen.findByRole('image', { name: 'Profile photo' })).toHaveProp('source', {
      uri: `https://photos.example/${me}`,
    });
  });

  test('without a photo, the card shows the first letter of the email', async () => {
    google.hasPhoto = false;
    await connectDrive();
    await mount();
    // The letter is decorative, so screen readers skip it.
    expect(await screen.findByText('Y', { includeHiddenElements: true })).toBeOnTheScreen();
    expect(screen.queryByRole('image', { name: 'Profile photo' })).not.toBeOnTheScreen();
  });

  test('Back up now runs a backup and locks every control while it runs', async () => {
    await connectDrive();
    const { onBusyChange } = await mount();
    const user = userEvent.setup();
    const upload = google.drive.folder.upload;
    const uploading = Promise.withResolvers<void>();
    google.drive.folder.upload = async (...args) => {
      await uploading.promise;
      return upload(...args);
    };
    await user.press(await screen.findByRole('button', { name: 'Back up now' }));

    expect(screen.getByText('Backing up to Google Drive…')).toBeOnTheScreen();
    for (const name of [
      'Back up now',
      'Schedule',
      'Share a backup file',
      'Restore',
      'Google account',
    ])
      expect(button(name)).toBeDisabled();
    expect(onBusyChange).toHaveBeenLastCalledWith(true);
    await act(async () => uploading.resolve());
    expect(button('Back up now')).toBeEnabled();
    expect(onBusyChange).toHaveBeenLastCalledWith(false);
    // A backup that the user starts runs even when the last one is less than a day old.
    expect(google.drive.files.size).toBe(2);
  });

  test('the parent can disable every control', async () => {
    await connectDrive();
    await mount({ disabled: true });
    for (const name of ['Back up now', 'Schedule', 'Share a backup file', 'Restore'])
      expect(await screen.findByRole('button', { name })).toBeDisabled();
  });

  test('Share a backup file opens the share sheet with a backup of the data', async () => {
    await connectDrive();
    await replaceAccounts(liquid('Wise'));
    await mount();
    const user = userEvent.setup();
    await user.press(await screen.findByRole('button', { name: 'Share a backup file' }));
    expect(screen.queryByRole('alert')).not.toBeOnTheScreen();
    expect(deviceFiles.shared).toHaveLength(1);
    const [shared] = deviceFiles.shared;
    expect(shared.mimeType).toBe('application/json');
    expect(shared.uri).toMatch(/^file:\/\/\/cache\/expense-backup-\d{4}-\d\d-\d\d\.json$/);
    const backup = decodeBackup(shared.text);
    expect(backup.accounts.map((account) => account.name)).toEqual(['Wise']);
  });

  test('the schedule sheet changes the interval', async () => {
    await connectDrive();
    await mount();
    const user = userEvent.setup();
    await user.press(await screen.findByRole('button', { name: 'Schedule' }));
    expect(screen.getByRole('button', { name: 'Daily' })).toHaveTextContent('Daily  ✓');
    await user.press(screen.getByRole('button', { name: 'Off' }));
    expect(button('Schedule')).toHaveAccessibilityValue({ text: 'Off' });
    expect(screen.getByText(/^Automatic backups off\./)).toBeOnTheScreen();
    expect(mockScheduler.registered).toEqual(new Set());
  });

  test('Restore lists the Drive backups; cancelling the confirmation keeps the data', async () => {
    const json = await backupOf('Restored');
    await connectDrive();
    google.drive.addBackup(me, {
      json,
      createdAt: Date.now() - day,
      size: 1.2 * 1024 * 1024,
      transactions: 1,
    });
    await mount();
    const user = userEvent.setup();
    await user.press(await screen.findByRole('button', { name: 'Restore' }));
    const sheet = within(screen.getByTestId('sheet'));
    expect(sheet.getByText(/1\.2 MB · 1 transaction$/)).toBeOnTheScreen();
    expect(sheet.getByText('1 KB · 0 transactions')).toBeOnTheScreen();
    await user.press(screen.getByRole('button', { name: /^Yesterday at / }));
    await chooseAlert('Cancel');
    expect(screen.queryByText(/Backup restored/)).not.toBeOnTheScreen();
    expect(screen.queryByRole('alert')).not.toBeOnTheScreen();
    expect(await accountNames()).toEqual(['Cash']);
  });

  test('a failed restore keeps the data and the Restore row offers Retry', async () => {
    await connectDrive();
    google.drive.addBackup(me, { json: '[]', createdAt: Date.now() - day, transactions: 1 });
    await mount();
    const user = userEvent.setup();
    await user.press(await screen.findByRole('button', { name: 'Restore' }));
    await user.press(screen.getByRole('button', { name: /^Yesterday at / }));
    expect(screen.getByRole('alert')).toHaveTextContent(
      'Restore failed. Current data was kept. Invalid backup',
    );
    expect(button('Restore')).toHaveAccessibilityValue({ text: 'Retry' });
    expect(await accountNames()).toEqual(['Cash']);
  });

  test('the account sheet can switch accounts or disconnect', async () => {
    await connectDrive();
    await mount();
    const user = userEvent.setup();
    await user.press(await screen.findByRole('button', { name: 'Google account' }));
    expect(screen.getByText('Stops automatic backups. Files in Drive stay.')).toBeOnTheScreen();
    google.chooser = 'other@example.com';
    await user.press(screen.getByRole('button', { name: 'Switch account' }));
    expect(await screen.findByRole('button', { name: 'Google account' })).toHaveAccessibilityValue({
      text: 'other@example.com',
    });

    await user.press(button('Google account'));
    await user.press(screen.getByRole('button', { name: 'Disconnect' }));
    expect(await screen.findByRole('button', { name: 'Connect Google Drive' })).toBeOnTheScreen();
    expect(google.signedIn).toBeNull();
    expect(mockScheduler.registered).toEqual(new Set());
  });
});

describe('failures', () => {
  test('removed access asks the user to reconnect', async () => {
    await connectDrive();
    await failBackup(new DriveError('auth', 'Invalid Credentials'));
    await mount();
    expect(
      await screen.findByText('Google Drive access was removed. Reconnect to keep backing up.'),
    ).toBeOnTheScreen();
    const user = userEvent.setup();
    await user.press(button('Reconnect'));
    expect(await screen.findByRole('button', { name: 'Back up now' })).toBeOnTheScreen();
    expect(screen.queryByRole('alert')).not.toBeOnTheScreen();
  });

  test('a full Drive is a warning', async () => {
    await connectDrive();
    await failBackup(new DriveError('quota', 'quota'));
    await mount();
    expect(await screen.findByRole('button', { name: 'Retry backup' })).toBeOnTheScreen();
    expect(screen.getByRole('alert')).toHaveTextContent('Your Google Drive is full.', {
      exact: false,
    });
  });

  test('a retention failure is a warning', async () => {
    const json = await backupOf('Other phone');
    for (let index = 1; index <= 7; index++)
      google.drive.addBackup(me, { json, createdAt: Date.now() - index * day, transactions: 0 });
    expect((await driveBackups.connect()).kind).toBe('backupsFound');
    google.drive.folder.remove = async () => {
      throw new DriveError('network', 'offline');
    };
    await driveBackups.keepLocalData();
    await mount();
    expect(
      await screen.findByText('Backup saved. Older backups couldn’t be removed.'),
    ).toBeOnTheScreen();
    expect(google.drive.files.size).toBe(8);
  });

  test('one network failure is quiet', async () => {
    await connectDrive();
    await failBackup(new DriveError('network', 'offline'));
    await mount();
    expect(await screen.findByText(/· waiting for internet$/)).toBeOnTheScreen();
    expect(screen.queryByRole('alert')).not.toBeOnTheScreen();
  });

  test('a failed first read can retry in place', async () => {
    await connectDrive();
    const stop = failQueries(new Error('database locked'));
    await mount();
    expect(await screen.findByText('Backup settings couldn’t be loaded.')).toBeOnTheScreen();
    stop();
    const user = userEvent.setup();
    await user.press(button('Retry'));
    expect(await screen.findByRole('button', { name: 'Back up now' })).toBeOnTheScreen();
  });

  test('a restricted background scheduler is a short footer note', async () => {
    mockScheduler.available = false;
    await connectDrive();
    await mount();
    expect(
      await screen.findByText('Automatic backups run when you open the app.'),
    ).toBeOnTheScreen();
  });
});

test('other platforms can share and restore files, without Drive backups', async () => {
  Platform.OS = 'ios';
  await mount();
  expect(screen.getByText('Automatic backups are available on Android.')).toBeOnTheScreen();
  expect(screen.queryByRole('button', { name: 'Connect Google Drive' })).not.toBeOnTheScreen();
  expect(button('Share a backup file')).toBeEnabled();
  expect(button('Restore')).toBeEnabled();
});
