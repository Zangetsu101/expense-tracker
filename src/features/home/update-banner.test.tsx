import { screen, userEvent } from '@testing-library/react-native';
import * as Updates from 'expo-updates';
import { Platform, Text } from 'react-native';
import { AppUpdatesProvider } from '@/components/app-updates';
import { RefreshNotice } from '@/components/refresh-notice';
import { runScheduledBackup } from '@/lib/backup-background-task';
import { driveBackups } from '@/lib/drive-backup-adapter';
import { DriveError } from '@/lib/drive-backups';
import { google } from '@/test/fake-google';
import { freshDatabase } from '@/test/fresh-database';
import { renderWithQueries } from '@/test/render-with-queries';
import { HomeLayout } from './view';

jest.mock('expo-sqlite', () => jest.requireActual('@/test/expo-sqlite-stand-in'));
jest.mock(
  '@/lib/google-sign-in',
  () => jest.requireActual('@/test/fake-google').googleSignInStandIn,
);
jest.mock('@/lib/google-drive', () => jest.requireActual('@/test/fake-google').googleDriveStandIn);
jest.mock('expo-router', () => ({
  router: { push: jest.fn() },
  Stack: {
    Screen: ({
      options,
    }: {
      options: { headerTitle?: () => React.ReactNode; headerRight?: () => React.ReactNode };
    }) => (
      <>
        {options.headerTitle?.()}
        {options.headerRight?.()}
      </>
    ),
  },
}));
jest.mock('expo-constants', () => ({
  executionEnvironment: 'standalone',
  expoConfig: { version: '0.2.2' },
}));
jest.mock('expo-updates', () => ({
  isEnabled: true,
  useUpdates: jest.fn(),
  checkForUpdateAsync: jest.fn(),
  fetchUpdateAsync: jest.fn(),
  reloadAsync: jest.fn(),
}));

const idle: ReturnType<typeof Updates.useUpdates> = {
  currentlyRunning: {
    isEmbeddedLaunch: true,
    isEmergencyLaunch: false,
    emergencyLaunchReason: null,
  },
  isStartupProcedureRunning: false,
  isUpdateAvailable: false,
  isUpdatePending: false,
  isChecking: false,
  isDownloading: false,
  isRestarting: false,
  restartCount: 0,
};

const environment = globalThis as typeof globalThis & { __DEV__: boolean };
const originalPlatform = Platform.OS;
let previousDev: boolean;

beforeEach(async () => {
  await freshDatabase();
  google.reset();
  previousDev = __DEV__;
  environment.__DEV__ = false;
  Platform.OS = 'android';
  jest.mocked(Updates.useUpdates).mockReturnValue({
    ...idle,
    isUpdatePending: true,
    downloadedUpdate: {
      type: 'new',
      updateId: 'ota-1',
      createdAt: new Date(0),
      manifest: {},
    } as unknown as Updates.UpdateInfo,
  });
  jest.mocked(Updates.checkForUpdateAsync).mockResolvedValue({
    isAvailable: false,
    isRollBackToEmbedded: false,
    manifest: undefined,
    reason: undefined as never,
  });
  jest.spyOn(globalThis, 'fetch').mockResolvedValue(
    new Response(
      JSON.stringify({
        tag_name: 'v0.2.2',
        html_url: 'https://github.com/Zangetsu101/expense-tracker/releases/tag/v0.2.2',
        assets: [],
      }),
      { status: 200 },
    ),
  );
});

afterEach(() => {
  environment.__DEV__ = previousDev;
  Platform.OS = originalPlatform;
  jest.restoreAllMocks();
});

test('Home shows RefreshNotice, BackupAttentionBanner, and update pill in order, and updates the Settings gear label on close', async () => {
  const user = userEvent.setup();
  await driveBackups.connect();
  google.failUploads(new DriveError('auth', 'Invalid Credentials'));
  await runScheduledBackup(true);

  const view = await renderWithQueries(
    <AppUpdatesProvider>
      <HomeLayout
        notice={<RefreshNotice failed onRetry={() => {}} message="Couldn’t refresh accounts" />}
        quickAddAccountId={null}
        accountsReady
      >
        <Text>Deck content</Text>
      </HomeLayout>
    </AppUpdatesProvider>,
  );

  expect(await screen.findByText('Update ready')).toBeOnTheScreen();
  expect(
    await screen.findByText('Google Drive access was removed. Reconnect to keep backing up.'),
  ).toBeOnTheScreen();
  expect(screen.getByRole('button', { name: 'Settings' })).toBeOnTheScreen();

  // Verify visual order: RefreshNotice -> BackupAttentionBanner -> HomeUpdateBanner -> Deck.
  const serialized = JSON.stringify(view.toJSON());
  const refreshPos = serialized.indexOf('Couldn’t refresh accounts');
  const backupPos = serialized.indexOf('Google Drive access was removed');
  const updatePos = serialized.indexOf('Update ready');
  const deckPos = serialized.indexOf('Deck content');
  expect(refreshPos).toBeGreaterThan(-1);
  expect(backupPos).toBeGreaterThan(refreshPos);
  expect(updatePos).toBeGreaterThan(backupPos);
  expect(deckPos).toBeGreaterThan(updatePos);

  // Closing the update pill updates the Settings gear accessibility label.
  await user.press(screen.getByRole('button', { name: 'Close' }));
  expect(screen.queryByText('Update ready')).toBeNull();
  expect(screen.getByRole('button', { name: 'Settings, update available' })).toBeOnTheScreen();
});
