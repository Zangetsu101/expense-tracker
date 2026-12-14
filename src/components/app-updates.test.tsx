import { act, screen, userEvent, waitFor, within } from '@testing-library/react-native';
import { focusManager, QueryClientProvider } from '@tanstack/react-query';
import { useFocusEffect } from 'expo-router';
import * as Updates from 'expo-updates';
import { Alert, AppState, Linking, Platform, Text } from 'react-native';
import { AppQueryLifecycle } from '@/components/app-queries';
import { freshDatabase } from '@/test/fresh-database';
import { renderWithQueries } from '@/test/render-with-queries';
import {
  AppUpdatesProvider,
  HomeUpdateBanner,
  UpdatesRow,
  useSettingsUpdateBadge,
} from './app-updates';

jest.mock('expo-sqlite', () => jest.requireActual('@/test/expo-sqlite-stand-in'));
jest.mock('expo-router', () => ({
  useFocusEffect: jest.fn((callback) =>
    jest.requireActual<typeof import('react')>('react').useEffect(callback, [callback]),
  ),
}));
jest.mock('expo-constants', () => ({
  executionEnvironment: 'standalone',
  expoConfig: { version: '0.2.2' },
}));
jest.mock('expo-updates', () => ({
  isEnabled: true,
  UpdateCheckResultNotAvailableReason: {
    NO_UPDATE_AVAILABLE_ON_SERVER: 'noUpdateAvailableOnServer',
  },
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
const noUpdate = {
  isAvailable: false,
  isRollBackToEmbedded: false,
  manifest: undefined,
  reason: Updates.UpdateCheckResultNotAvailableReason.NO_UPDATE_AVAILABLE_ON_SERVER,
} as const;
const check = jest.mocked(Updates.checkForUpdateAsync);
const native = jest.mocked(Updates.useUpdates);
const button = (name: string) => screen.getByRole('button', { name });
const downloaded = (updateId: string) =>
  ({
    type: 'new',
    updateId,
    createdAt: new Date(0),
    manifest: {},
  }) as unknown as Updates.UpdateInfo;

function BadgeProbe() {
  const badge = useSettingsUpdateBadge();
  return <Text>{badge ? 'badge:on' : 'badge:off'}</Text>;
}

function tree(showRow = true) {
  return <AppUpdatesProvider>{showRow && <UpdatesRow />}</AppUpdatesProvider>;
}

function homeAndSettingsTree() {
  return (
    <AppUpdatesProvider>
      <HomeUpdateBanner />
      <BadgeProbe />
      <UpdatesRow />
    </AppUpdatesProvider>
  );
}

async function focus() {
  const onFocus = jest.mocked(useFocusEffect).mock.lastCall?.[0];
  expect(onFocus).toBeDefined();
  await act(async () => {
    onFocus?.();
  });
}

const environment = globalThis as typeof globalThis & { __DEV__: boolean };
const originalPlatform = Platform.OS;
let previousDev: boolean;
let fetchMock: jest.Mock;
beforeEach(async () => {
  await freshDatabase();
  previousDev = __DEV__;
  environment.__DEV__ = false;
  Platform.OS = 'android';
  native.mockReturnValue(idle);
  check.mockReset().mockResolvedValue(noUpdate);
  jest.mocked(Updates.reloadAsync).mockResolvedValue(undefined);
  jest.spyOn(Alert, 'alert').mockImplementation(() => {});
  jest.spyOn(Linking, 'openURL').mockResolvedValue(undefined);
  fetchMock = jest.fn().mockResolvedValue(
    new Response(
      JSON.stringify({
        tag_name: 'v0.2.2',
        html_url: 'https://github.com/Zangetsu101/expense-tracker/releases/tag/v0.2.2',
        assets: [],
      }),
      { status: 200 },
    ),
  );
  jest.spyOn(globalThis, 'fetch').mockImplementation(fetchMock);
});

afterEach(() => {
  environment.__DEV__ = previousDev;
  Platform.OS = originalPlatform;
  jest.restoreAllMocks();
});

test('waits for native startup and reports native download progress', async () => {
  const remove = jest.fn();
  jest.spyOn(AppState, 'addEventListener').mockReturnValue({ remove });
  native.mockReturnValue({ ...idle, isStartupProcedureRunning: true });
  const view = await renderWithQueries(tree());
  const rerender = (ui: React.ReactElement) =>
    view.rerender(
      <QueryClientProvider client={view.client}>
        <AppQueryLifecycle>{ui}</AppQueryLifecycle>
      </QueryClientProvider>,
    );
  expect(button('Checking for updates')).toBeDisabled();
  expect(check).not.toHaveBeenCalled();

  for (const progress of [0.37, 0, 0.5, 1]) {
    native.mockReturnValue({ ...idle, isDownloading: true, downloadProgress: progress });
    await rerender(tree());
    expect(button(`Downloading update, ${Math.round(progress * 100)}%`)).toBeDisabled();
    expect(screen.getByLabelText('Downloading update')).toHaveAccessibilityValue({
      now: Math.round(progress * 100),
    });
  }
  native.mockReturnValue({ ...idle, isDownloading: true });
  await rerender(tree());
  expect(button('Downloading update')).toBeDisabled();
  expect(
    within(button('Downloading update')).getByLabelText('Downloading update'),
  ).toBeOnTheScreen();

  native.mockReturnValue({ ...idle, isUpdatePending: true });
  await rerender(tree());
  expect(check).toHaveBeenCalledTimes(1);
  expect(button('Restart to update')).toBeEnabled();
  await view.unmount();
  expect(remove).toHaveBeenCalledTimes(2);
});

test('checks again when Settings regains focus and restores the cached restart on failure', async () => {
  const user = userEvent.setup();
  native.mockReturnValue({ ...idle, isUpdatePending: true });
  await renderWithQueries(tree());
  expect(button('Restart to update')).toBeEnabled();
  expect(check).toHaveBeenCalledTimes(1);

  const result = Promise.withResolvers<Awaited<ReturnType<typeof check>>>();
  check.mockReturnValueOnce(result.promise);
  await focus();
  expect(check).toHaveBeenCalledTimes(2);
  expect(button('Checking for updates')).toBeBusy();
  expect(button('Checking for updates')).toBeDisabled();
  expect(screen.queryByRole('button', { name: 'Restart to update' })).toBeNull();

  await act(async () => result.reject(Error('offline')));
  expect(Alert.alert).not.toHaveBeenCalled();
  await user.press(button('Restart to update'));
  expect(Updates.reloadAsync).not.toHaveBeenCalled();
  const [title, message, choices] = jest.mocked(Alert.alert).mock.lastCall ?? [];
  expect(title).toBe('Restart to update?');
  expect(message).toMatch(/Unsaved/);
  expect(choices?.[0]?.style).toBe('cancel');
  await act(async () => choices?.find(({ text }) => text === 'Restart to update')?.onPress?.());
  expect(Updates.reloadAsync).toHaveBeenCalledTimes(1);
});

test('manual errors are actionable and their status clears on the next visit', async () => {
  const user = userEvent.setup();
  check.mockRejectedValue(Error('offline'));
  const view = await renderWithQueries(tree());
  const rerender = (ui: React.ReactElement) =>
    view.rerender(
      <QueryClientProvider client={view.client}>
        <AppQueryLifecycle>{ui}</AppQueryLifecycle>
      </QueryClientProvider>,
    );
  expect(Alert.alert).not.toHaveBeenCalled();
  await user.press(button('Check for updates'));
  expect(button('Update failed. Tap to retry')).toBeEnabled();
  expect(Alert.alert).toHaveBeenCalledWith('Update failed', expect.stringContaining('connection'));
  await focus();
  expect(button('Check for updates')).toBeEnabled();
  await rerender(tree(false));
  await rerender(tree());
  expect(button('Check for updates')).toBeEnabled();
  expect(Alert.alert).toHaveBeenCalledTimes(1);

  check.mockResolvedValue(noUpdate);
  await user.press(button('Check for updates'));
  expect(button('Up to date')).toBeEnabled();
  await focus();
  expect(button('Check for updates')).toBeEnabled();
});

test('development builds explain that updates require an installed release build', async () => {
  const user = userEvent.setup();
  environment.__DEV__ = true;
  await renderWithQueries(tree());
  const label = 'Updates are available in an installed release build.';
  await user.press(button(label));
  expect(Alert.alert).toHaveBeenCalledWith('Updates', label);
  expect(check).not.toHaveBeenCalled();
  expect(fetchMock).not.toHaveBeenCalled();
});

test('Home pill shows APK over OTA, opens download without hiding, persists close, and lights up badge', async () => {
  const user = userEvent.setup();
  const apkUrl =
    'https://github.com/Zangetsu101/expense-tracker/releases/download/v0.3.0/expense-tracker-0.3.0-arm64.apk';
  fetchMock.mockResolvedValue(
    new Response(
      JSON.stringify({
        tag_name: 'v0.3.0',
        html_url: 'https://github.com/Zangetsu101/expense-tracker/releases/tag/v0.3.0',
        assets: [{ name: 'expense-tracker-0.3.0-arm64.apk', browser_download_url: apkUrl }],
      }),
      { status: 200 },
    ),
  );
  native.mockReturnValue({
    ...idle,
    isUpdatePending: true,
    downloadedUpdate: downloaded('ota-1'),
  });

  const view = await renderWithQueries(homeAndSettingsTree());
  expect(await screen.findByText('Version 0.3.0')).toBeOnTheScreen();
  expect(screen.getByText('badge:off')).toBeOnTheScreen();
  // Settings shows the second APK row alongside the OTA row.
  expect(button('Download version 0.3.0')).toBeEnabled();
  expect(screen.getByText('Install the new APK to get it')).toBeOnTheScreen();

  // Tapping Download opens the APK URL and keeps the pill visible.
  await user.press(button('Download'));
  expect(Linking.openURL).toHaveBeenCalledWith(apkUrl);
  expect(screen.getByText('Version 0.3.0')).toBeOnTheScreen();

  // Closing the APK pill reveals the ready OTA pill and lights up the gear badge.
  await user.press(button('Close'));
  expect(screen.queryByText('Version 0.3.0')).toBeNull();
  expect(screen.getByText('Update ready')).toBeOnTheScreen();
  expect(screen.getByText('badge:on')).toBeOnTheScreen();
  // Settings still shows the APK row after closing the Home pill.
  expect(button('Download version 0.3.0')).toBeEnabled();

  // Closing the OTA pill hides the Home pill completely.
  await user.press(button('Close'));
  expect(screen.queryByText('Update ready')).toBeNull();
  expect(screen.getByText('badge:on')).toBeOnTheScreen();

  // Unmount and remount with a fresh QueryClient to verify persistence across restarts.
  await view.unmount();
  await renderWithQueries(homeAndSettingsTree());
  await waitFor(() => expect(screen.getByText('badge:on')).toBeOnTheScreen());
  expect(screen.queryByText('Version 0.3.0')).toBeNull();
  expect(screen.queryByText('Update ready')).toBeNull();
});

test('Home OTA pill restarts immediately without dialog, and shows Try again on failure', async () => {
  const user = userEvent.setup();
  native.mockReturnValue({
    ...idle,
    isUpdatePending: true,
    downloadedUpdate: downloaded('ota-1'),
  });
  const reload = Promise.withResolvers<void>();
  jest.mocked(Updates.reloadAsync).mockReturnValueOnce(reload.promise);

  await renderWithQueries(
    <AppUpdatesProvider>
      <HomeUpdateBanner />
    </AppUpdatesProvider>,
  );
  expect(await screen.findByText('Update ready')).toBeOnTheScreen();
  await user.press(button('Restart'));
  expect(Alert.alert).not.toHaveBeenCalled();
  expect(screen.getByText('Restarting')).toBeOnTheScreen();

  await act(async () => reload.reject(Error('failed')));
  expect(screen.getByText('Couldn’t restart')).toBeOnTheScreen();
  await user.press(button('Try again'));
  expect(Updates.reloadAsync).toHaveBeenCalledTimes(2);
});

test('Home pill shows downloading a newer update even if older OTA was closed, and disables Restart during quiet check', async () => {
  const user = userEvent.setup();
  native.mockReturnValue({
    ...idle,
    isUpdatePending: true,
    downloadedUpdate: downloaded('ota-1'),
  });

  const view = await renderWithQueries(
    <AppUpdatesProvider>
      <HomeUpdateBanner />
    </AppUpdatesProvider>,
  );
  const rerender = (ui: React.ReactElement) =>
    view.rerender(
      <QueryClientProvider client={view.client}>
        <AppQueryLifecycle>{ui}</AppQueryLifecycle>
      </QueryClientProvider>,
    );
  expect(await screen.findByText('Update ready')).toBeOnTheScreen();

  // Quiet checking keeps Update ready and disables Restart.
  native.mockReturnValue({
    ...idle,
    isUpdatePending: true,
    isChecking: true,
    downloadedUpdate: downloaded('ota-1'),
  });
  await rerender(
    <AppUpdatesProvider>
      <HomeUpdateBanner />
    </AppUpdatesProvider>,
  );
  expect(screen.getByText('Update ready')).toBeOnTheScreen();
  expect(button('Restart')).toBeDisabled();

  // Close the older OTA pill.
  native.mockReturnValue({
    ...idle,
    isUpdatePending: true,
    downloadedUpdate: downloaded('ota-1'),
  });
  await rerender(
    <AppUpdatesProvider>
      <HomeUpdateBanner />
    </AppUpdatesProvider>,
  );
  await user.press(button('Close'));
  expect(screen.queryByText('Update ready')).toBeNull();

  // Downloading a newer update shows in the pill even though ota-1 was closed.
  native.mockReturnValue({
    ...idle,
    isUpdatePending: true,
    isDownloading: true,
    downloadProgress: 0.42,
    downloadedUpdate: downloaded('ota-1'),
  });
  await rerender(
    <AppUpdatesProvider>
      <HomeUpdateBanner />
    </AppUpdatesProvider>,
  );
  expect(screen.getByText('Downloading a newer update')).toBeOnTheScreen();
  expect(screen.getByText('42%')).toBeOnTheScreen();
  expect(screen.queryByRole('button', { name: 'Restart' })).toBeNull();
  expect(screen.queryByRole('button', { name: 'Close' })).toBeNull();
});

test('Settings manual Check for updates runs both OTA and GitHub checks bypassing the 6-hour limit', async () => {
  const user = userEvent.setup();
  await renderWithQueries(tree());
  await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(1));

  fetchMock.mockResolvedValueOnce(
    new Response(
      JSON.stringify({
        tag_name: 'v0.3.0',
        html_url: 'https://github.com/Zangetsu101/expense-tracker/releases/tag/v0.3.0',
        assets: [],
      }),
      { status: 200 },
    ),
  );
  await user.press(button('Check for updates'));
  expect(fetchMock).toHaveBeenCalledTimes(2);
  expect(await screen.findByRole('button', { name: 'Download version 0.3.0' })).toBeEnabled();
});

test('failed GitHub check shows nothing and retries at the next foreground', async () => {
  fetchMock.mockResolvedValueOnce(new Response('rate limited', { status: 403 }));
  await renderWithQueries(homeAndSettingsTree());
  await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(1));
  expect(screen.queryByText(/^Version /)).toBeNull();
  expect(screen.queryByRole('button', { name: /^Download version / })).toBeNull();

  fetchMock.mockResolvedValueOnce(
    new Response(
      JSON.stringify({
        tag_name: 'v0.3.0',
        html_url: 'https://github.com/Zangetsu101/expense-tracker/releases/tag/v0.3.0',
        assets: [],
      }),
      { status: 200 },
    ),
  );
  await act(async () => {
    focusManager.setFocused(false);
    focusManager.setFocused(true);
  });
  expect(await screen.findByText('Version 0.3.0')).toBeOnTheScreen();
  expect(button('Download version 0.3.0')).toBeEnabled();
});
