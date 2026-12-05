import { act, screen, userEvent } from '@testing-library/react-native';
import SettingsScreen from '@/app/settings';
import { AppUpdatesProvider } from './app-updates';
import { shareBackup } from '@/lib/backup';
import { disconnectedState as mockDisconnectedState } from '@/lib/drive-backups';
import type { ManagedAccount } from '@/lib/accounts';
import { renderWithQueries } from '@/test/render-with-queries';

jest.mock('expo-router', () => ({
  Stack: { Screen: () => null },
  useFocusEffect: () => {},
}));
jest.mock('expo-router/react-navigation', () => ({ usePreventRemove: jest.fn() }));
jest.mock('react-native-safe-area-context', () => ({ useSafeAreaInsets: () => ({ bottom: 0 }) }));
jest.mock('expo-updates', () => ({ useUpdates: () => ({}), isEnabled: false }));
jest.mock('@/lib/backup', () => ({ shareBackup: jest.fn(), restoreBackup: jest.fn() }));
jest.mock('@/lib/backup-adapter', () => ({ backupStore: {}, backupDocuments: {} }));
jest.mock('@/lib/drive-backup-adapter', () => ({
  driveBackups: { status: async () => mockDisconnectedState },
}));
jest.mock('@/lib/backup-background-task', () => ({
  subscribeBackupSchedule: () => () => {},
  reconcileBackupTask: async () => null,
  withBackupChangeNotice: (operation: () => Promise<unknown>) => operation(),
}));
jest.mock('@/lib/export-csv', () => ({ exportTransactionsCsv: jest.fn() }));
jest.mock('@/lib/accounts', () => {
  const accounts: ManagedAccount[] = [
    {
      id: 1,
      name: 'Cash',
      currencyCode: 'BDT',
      openingBalanceMinor: 0,
      isFavorite: 1,
      archived: false,
      kind: 'LIQUID',
    },
    {
      id: 2,
      name: 'Wise',
      currencyCode: 'USD',
      openingBalanceMinor: 0,
      isFavorite: 0,
      archived: false,
      kind: 'LIQUID',
    },
  ];
  return { listManagedAccounts: async () => accounts };
});
jest.mock('@/lib/display-rate-store', () => ({ getDisplayRate: async () => null }));
test('Settings exposes data actions and hides other navigation until a backup finishes', async () => {
  const user = userEvent.setup();
  const pending = Promise.withResolvers<Awaited<ReturnType<typeof shareBackup>>>();
  jest.mocked(shareBackup).mockReturnValueOnce(pending.promise);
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
  expect(shareBackup).toHaveBeenCalledTimes(1);
  expect(
    screen.queryByRole('button', { name: 'Lending & borrowing', includeHiddenElements: true }),
  ).toBeNull();
  expect(screen.queryByRole('button', { name: /^Version / })).toBeNull();
  expect(screen.queryByRole('button', { name: 'Display Rate' })).toBeNull();
  await act(async () => pending.resolve(undefined));
  expect(screen.getByRole('button', { name: /^Version / })).toBeOnTheScreen();
  expect(screen.getByRole('button', { name: 'Display Rate' })).toBeEnabled();
  for (const name of ['Import from MoneyLover', 'Review transfer candidates']) {
    expect(screen.queryByRole('button', { name })).toBeNull();
  }
});
