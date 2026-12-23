import { act, screen, userEvent } from '@testing-library/react-native';
import SettingsScreen from '@/app/settings';
import { AppUpdatesProvider } from '@/components/app-updates';
import { setFavoriteAccount } from '@/lib/accounts';
import { liquid, replaceAccounts } from '@/test/app-data';
import { deviceFiles } from '@/test/fake-device-files';
import { google } from '@/test/fake-google';
import { freshDatabase } from '@/test/fresh-database';
import { renderWithQueries } from '@/test/render-with-queries';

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
jest.mock('expo-router', () => ({
  Stack: { Screen: () => null },
  useFocusEffect: () => {},
}));
jest.mock('expo-router/react-navigation', () => ({ usePreventRemove: () => {} }));
jest.mock('expo-updates', () => ({ useUpdates: () => ({}), isEnabled: false }));

beforeEach(async () => {
  await freshDatabase();
  deviceFiles.reset();
  google.reset();
});

test('Settings exposes data actions and hides other navigation until a backup finishes', async () => {
  const [cash] = await replaceAccounts(liquid('Cash', '0', 'BDT'), liquid('Wise', '0', 'USD'));
  await setFavoriteAccount(cash);
  const user = userEvent.setup();
  const sharing = deviceFiles.holdSharing();
  await renderWithQueries(
    <AppUpdatesProvider>
      <SettingsScreen />
    </AppUpdatesProvider>,
  );
  expect(await screen.findByRole('button', { name: 'Display Rate' })).toBeEnabled();
  for (const name of ['Restore', 'Export transactions CSV', /^Version /]) {
    expect(screen.getByRole('button', { name })).toBeOnTheScreen();
  }
  await user.press(screen.getByRole('button', { name: 'Share a backup file' }));
  expect(await screen.findByText('Preparing backup file…')).toBeOnTheScreen();
  expect(
    screen.queryByRole('button', { name: 'Lending & borrowing', includeHiddenElements: true }),
  ).toBeNull();
  expect(screen.queryByRole('button', { name: /^Version / })).toBeNull();
  expect(screen.queryByRole('button', { name: 'Display Rate' })).toBeNull();
  await act(async () => sharing.release());
  expect(deviceFiles.shared).toHaveLength(1);
  expect(screen.getByRole('button', { name: /^Version / })).toBeOnTheScreen();
  expect(screen.getByRole('button', { name: 'Display Rate' })).toBeEnabled();
  for (const name of ['Import from MoneyLover', 'Review transfer candidates']) {
    expect(screen.queryByRole('button', { name })).toBeNull();
  }
});
