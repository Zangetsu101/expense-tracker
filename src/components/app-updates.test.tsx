import type { ReactElement } from 'react';
import { act, screen, userEvent, waitFor, within } from '@testing-library/react-native';
import { notifyManager, QueryClientProvider, useQuery } from '@tanstack/react-query';
import { useFocusEffect } from 'expo-router';
import * as Updates from 'expo-updates';
import { Alert, AppState, Linking, Platform, Text, type AppStateStatus } from 'react-native';
import { AppQueryLifecycle } from '@/components/app-queries';
import { notifyDataChanged } from '@/lib/data-changes';
import { failQueries, holdQueries } from '@/test/expo-sqlite-stand-in';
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

function releaseResponse(
  tag = 'v0.2.2',
  assets: { name: string; browser_download_url: string }[] = [],
) {
  return new Response(
    JSON.stringify({
      tag_name: tag,
      html_url: `https://github.com/Zangetsu101/expense-tracker/releases/tag/${tag}`,
      assets,
    }),
    { status: 200 },
  );
}

async function renderUpdates(ui: ReactElement) {
  const view = await renderWithQueries(ui);
  const rerender = (next: ReactElement) =>
    view.rerender(
      <QueryClientProvider client={view.client}>
        <AppQueryLifecycle>{next}</AppQueryLifecycle>
      </QueryClientProvider>,
    );
  return { ...view, rerender };
}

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

beforeAll(() => notifyManager.setScheduler(queueMicrotask));
afterAll(() => notifyManager.setScheduler((callback) => setTimeout(callback, 0)));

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
  fetchMock = jest.fn().mockImplementation(() => Promise.resolve(releaseResponse()));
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
  const { rerender, unmount } = await renderUpdates(tree());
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
  await unmount();
  expect(remove).toHaveBeenCalledTimes(2);
});

test('checks again when Settings regains focus and restores the cached restart on failure', async () => {
  const user = userEvent.setup();
  native.mockReturnValue({ ...idle, isUpdatePending: true });
  await renderUpdates(tree());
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
  expect(message).toBe('The app will close and reopen with the update.');
  expect(choices?.[0]?.style).toBe('cancel');
  await act(async () => choices?.find(({ text }) => text === 'Restart')?.onPress?.());
  expect(Updates.reloadAsync).toHaveBeenCalledTimes(1);
});

test('manual errors are actionable and their status clears on the next visit', async () => {
  const user = userEvent.setup();
  check.mockRejectedValue(Error('offline'));
  const { rerender } = await renderUpdates(tree());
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
  await renderUpdates(tree());
  const label = 'Updates are available in an installed release build.';
  await user.press(button(label));
  expect(Alert.alert).toHaveBeenCalledWith('Updates', label);
  expect(check).not.toHaveBeenCalled();
  expect(fetchMock).not.toHaveBeenCalled();
});

test('non-Android platforms disable OTA and GitHub APK checks', async () => {
  Platform.OS = 'ios';
  await renderUpdates(homeAndSettingsTree());
  expect(button('Updates are available in an installed release build.')).toBeEnabled();
  expect(check).not.toHaveBeenCalled();
  expect(fetchMock).not.toHaveBeenCalled();
});

test('Home pill shows APK over OTA, opens download without hiding, persists close, and lights up badge', async () => {
  const user = userEvent.setup();
  const apkUrl =
    'https://github.com/Zangetsu101/expense-tracker/releases/download/v0.3.0/expense-tracker-0.3.0-arm64.apk';
  fetchMock.mockImplementation(() =>
    Promise.resolve(
      releaseResponse('v0.3.0', [
        { name: 'expense-tracker-0.3.0-arm64.apk', browser_download_url: apkUrl },
      ]),
    ),
  );
  native.mockReturnValue({
    ...idle,
    isUpdatePending: true,
    downloadedUpdate: downloaded('ota-1'),
  });

  const view = await renderUpdates(homeAndSettingsTree());
  expect(await screen.findByText('Version 0.3.0')).toBeOnTheScreen();
  expect(screen.getByText('badge:off')).toBeOnTheScreen();
  expect(button('Download version 0.3.0')).toBeEnabled();
  expect(screen.getByText('Install the new APK to get it')).toBeOnTheScreen();

  await user.press(button('Download'));
  expect(Linking.openURL).toHaveBeenCalledWith(apkUrl);
  expect(screen.getByText('Version 0.3.0')).toBeOnTheScreen();

  await user.press(button('Download version 0.3.0'));
  expect(Linking.openURL).toHaveBeenCalledTimes(2);
  expect(Linking.openURL).toHaveBeenLastCalledWith(apkUrl);

  await user.press(button('Close'));
  expect(screen.queryByText('Version 0.3.0')).toBeNull();
  expect(screen.getByText('Update ready')).toBeOnTheScreen();
  expect(screen.getByText('badge:on')).toBeOnTheScreen();
  expect(button('Download version 0.3.0')).toBeEnabled();

  await user.press(button('Close'));
  expect(screen.queryByText('Update ready')).toBeNull();
  expect(screen.getByText('badge:on')).toBeOnTheScreen();
  await waitFor(() => expect(view.client.isMutating()).toBe(0));

  await view.unmount();
  await renderUpdates(homeAndSettingsTree());
  expect(await screen.findByRole('button', { name: 'Download version 0.3.0' })).toBeEnabled();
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

  await renderUpdates(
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

  const { rerender } = await renderUpdates(
    <AppUpdatesProvider>
      <HomeUpdateBanner />
    </AppUpdatesProvider>,
  );
  expect(await screen.findByText('Update ready')).toBeOnTheScreen();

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

  native.mockReturnValue({
    ...idle,
    isUpdatePending: true,
    isDownloading: true,
    downloadedUpdate: downloaded('ota-1'),
  });
  await rerender(
    <AppUpdatesProvider>
      <HomeUpdateBanner />
    </AppUpdatesProvider>,
  );
  expect(screen.getByText('Downloading a newer update')).toBeOnTheScreen();
  expect(screen.getByLabelText('Downloading a newer update')).toBeOnTheScreen();
  expect(screen.queryByText(/%$/)).toBeNull();
});

test('Home pill still renders when reading dismissed versions fails', async () => {
  failQueries(Error('disk'), { table: 'app_settings' });
  native.mockReturnValue({
    ...idle,
    isUpdatePending: true,
    downloadedUpdate: downloaded('ota-1'),
  });
  await renderUpdates(
    <AppUpdatesProvider>
      <HomeUpdateBanner />
    </AppUpdatesProvider>,
  );
  expect(await screen.findByText('Update ready')).toBeOnTheScreen();
});

test('Home pill stays hidden while dismissed versions load from SQLite', async () => {
  const user = userEvent.setup();
  native.mockReturnValue({
    ...idle,
    isUpdatePending: true,
    downloadedUpdate: downloaded('ota-1'),
  });
  const first = await renderUpdates(homeAndSettingsTree());
  expect(await screen.findByText('Update ready')).toBeOnTheScreen();
  await user.press(button('Close'));
  await waitFor(() => expect(first.client.isMutating()).toBe(0));
  await first.unmount();

  const hold = holdQueries({ table: 'app_settings' });
  await renderUpdates(homeAndSettingsTree());
  expect(screen.queryByText('Update ready')).toBeNull();
  expect(screen.getByText('badge:off')).toBeOnTheScreen();

  await act(async () => hold.release());
  await waitFor(() => expect(screen.getByText('badge:on')).toBeOnTheScreen());
  expect(screen.queryByText('Update ready')).toBeNull();
});

test('closing the Home pill still hides it and lights up the badge when saving fails', async () => {
  const user = userEvent.setup();
  failQueries(Error('disk'), { table: 'app_settings', writes: true });
  native.mockReturnValue({
    ...idle,
    isUpdatePending: true,
    downloadedUpdate: downloaded('ota-1'),
  });
  const view = await renderUpdates(homeAndSettingsTree());
  expect(await screen.findByText('Update ready')).toBeOnTheScreen();

  await user.press(button('Close'));
  expect(screen.queryByText('Update ready')).toBeNull();
  expect(screen.getByText('badge:on')).toBeOnTheScreen();
  await waitFor(() => expect(view.client.isMutating()).toBe(0));
});

test('Settings manual Check for updates runs both OTA and GitHub checks bypassing the 6-hour limit', async () => {
  const user = userEvent.setup();
  await renderUpdates(tree());
  await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(1));

  fetchMock.mockResolvedValueOnce(releaseResponse('v0.3.0'));
  await user.press(button('Check for updates'));
  expect(fetchMock).toHaveBeenCalledTimes(2);
  expect(await screen.findByRole('button', { name: 'Download version 0.3.0' })).toBeEnabled();
  expect(button('Up to date')).toBeEnabled();
});

test('failed GitHub check shows nothing and retries at the next foreground', async () => {
  const listeners: ((state: AppStateStatus) => void)[] = [];
  jest.spyOn(AppState, 'addEventListener').mockImplementation((_type, listener) => {
    listeners.push(listener);
    return { remove: () => {} };
  });
  fetchMock.mockResolvedValueOnce(new Response('rate limited', { status: 403 }));
  await renderUpdates(homeAndSettingsTree());
  await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(1));
  expect(screen.queryByText(/^Version /)).toBeNull();
  expect(screen.queryByRole('button', { name: /^Download version / })).toBeNull();

  fetchMock.mockResolvedValueOnce(releaseResponse('v0.3.0'));
  await act(async () => {
    for (const listener of listeners) listener('background');
    for (const listener of listeners) listener('active');
  });
  expect(await screen.findByText('Version 0.3.0')).toBeOnTheScreen();
  expect(button('Download version 0.3.0')).toBeEnabled();
});

test('successful GitHub APK check is not refetched on foreground within the 6-hour stale window', async () => {
  const listeners: ((state: AppStateStatus) => void)[] = [];
  jest.spyOn(AppState, 'addEventListener').mockImplementation((_type, listener) => {
    listeners.push(listener);
    return { remove: () => {} };
  });
  await renderUpdates(homeAndSettingsTree());
  await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(1));

  await act(async () => {
    for (const listener of listeners) listener('background');
    for (const listener of listeners) listener('active');
  });
  expect(fetchMock).toHaveBeenCalledTimes(1);
});

test('data changes refresh ledger queries without refetching the GitHub APK release', async () => {
  let dataReads = 0;
  function DataProbe() {
    const { data } = useQuery({
      queryKey: ['probe', 'data'],
      queryFn: async () => ++dataReads,
    });
    return <Text>{`reads:${data ?? 0}`}</Text>;
  }

  await renderUpdates(
    <AppUpdatesProvider>
      <DataProbe />
      <HomeUpdateBanner />
    </AppUpdatesProvider>,
  );
  await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(1));
  expect(await screen.findByText('reads:1')).toBeOnTheScreen();

  await act(async () => {
    notifyDataChanged();
  });
  expect(await screen.findByText('reads:2')).toBeOnTheScreen();
  expect(fetchMock).toHaveBeenCalledTimes(1);
});
