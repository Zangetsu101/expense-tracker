import { act, screen, userEvent, waitFor } from '@testing-library/react-native';
import { listManagedAccounts, type ManagedAccount } from '@/lib/accounts';
import { notifyDataChanged } from '@/lib/data-changes';
import type { DisplayRate } from '@/lib/display-rate';
import { getDisplayRate, saveDisplayRate } from '@/lib/display-rate-store';
import { renderWithQueries } from '@/test/render-with-queries';
import { DisplayRateSettings } from './display-rate-settings';

jest.mock('react-native-safe-area-context', () => ({
  useSafeAreaInsets: () => ({ top: 0, right: 0, bottom: 0, left: 0 }),
}));
jest.mock('@/components/app-sheet', () => jest.requireActual('./app-sheet.tsx'));
jest.mock('@/lib/accounts', () => ({ listManagedAccounts: jest.fn() }));
jest.mock('@/lib/display-rate-store', () => ({
  getDisplayRate: jest.fn(),
  saveDisplayRate: jest.fn(),
}));
jest.mock('@/lib/transfer-rate-store', () => ({ loadLastTransferRate: async () => null }));

function account(id: number, currencyCode: string, isFavorite = false): ManagedAccount {
  return {
    id,
    name: `Account ${id}`,
    currencyCode,
    openingBalanceMinor: 0,
    isFavorite: Number(isFavorite),
    archived: false,
    kind: 'LIQUID',
  };
}
const bdtAndUsd = [account(1, 'BDT', true), account(2, 'USD'), account(3, 'BDT')];

function mockAccountsAndRate(accounts: ManagedAccount[], rate: DisplayRate | null = null) {
  jest.mocked(listManagedAccounts).mockResolvedValue(accounts);
  jest.mocked(getDisplayRate).mockResolvedValue(rate);
}

async function renderSettings() {
  return renderWithQueries(<DisplayRateSettings />);
}

const row = () => screen.getByRole('button', { name: 'Display Rate' });

test('the row loads with a placeholder, then shows the rate and the two Currencies', async () => {
  let resolve!: (accounts: ManagedAccount[]) => void;
  jest.mocked(listManagedAccounts).mockReturnValue(new Promise((done) => (resolve = done)));
  jest.mocked(getDisplayRate).mockResolvedValue(null);
  await renderSettings();
  expect(screen.getByRole('header', { name: 'Currencies' })).toBeOnTheScreen();
  expect(row()).toBeBusy();
  expect(row()).toBeDisabled();

  await act(async () => resolve(bdtAndUsd));
  expect(await screen.findByText('Not set')).toBeOnTheScreen();
  expect(screen.getByText('Combines BDT and USD totals')).toBeOnTheScreen();
  expect(row()).toBeEnabled();
});

test('a failed read offers Retry, and Retry reads again', async () => {
  const user = userEvent.setup();
  mockAccountsAndRate(bdtAndUsd);
  jest.mocked(listManagedAccounts).mockRejectedValueOnce(new Error('locked'));
  await renderSettings();
  expect(await screen.findByText('Retry')).toBeOnTheScreen();
  expect(screen.getByText('Could not read the rate.')).toBeOnTheScreen();

  await user.press(row());
  expect(await screen.findByText('Not set')).toBeOnTheScreen();
});

test('the row opens the sheet, and a saved rate shows after the write', async () => {
  const user = userEvent.setup();
  mockAccountsAndRate(bdtAndUsd);
  jest.mocked(saveDisplayRate).mockImplementation(async (rate) => {
    jest.mocked(getDisplayRate).mockResolvedValue(rate);
    notifyDataChanged();
  });
  await renderSettings();
  await screen.findByText('Not set');
  await user.press(row());
  await user.type(screen.getByLabelText('Rate, BDT for one USD'), '122.5');
  await user.press(screen.getByRole('button', { name: 'Save' }));

  expect(await screen.findByText('1 USD = 122.50 BDT')).toBeOnTheScreen();
  expect(screen.queryByLabelText('Rate, BDT for one USD')).toBeNull();
});

test('the main Currency comes from the favorite', async () => {
  const user = userEvent.setup();
  mockAccountsAndRate([account(1, 'BDT'), account(2, 'USD', true)]);
  await renderSettings();
  expect(await screen.findByText('Combines USD and BDT totals')).toBeOnTheScreen();
  await user.press(row());
  expect(screen.getByLabelText('Rate, USD for one BDT')).toBeOnTheScreen();
});

test('with three Currencies, the row is disabled and says why', async () => {
  mockAccountsAndRate([...bdtAndUsd, account(4, 'EUR')], { base: 'USD', quote: 'BDT', rate: 120 });
  await renderSettings();
  expect(
    await screen.findByText('Home combines two Currencies only. Your accounts use BDT, EUR, USD.'),
  ).toBeOnTheScreen();
  expect(row()).toBeDisabled();
  expect(screen.getByText('1 USD = 120.00 BDT')).toBeOnTheScreen();
});

test('with one Currency, the group hides unless a rate is saved', async () => {
  mockAccountsAndRate([account(1, 'BDT', true)]);
  const view = await renderSettings();
  await waitFor(() => expect(screen.queryByRole('header', { name: 'Currencies' })).toBeNull());
  await view.unmount();

  mockAccountsAndRate([account(1, 'BDT', true)], { base: 'USD', quote: 'BDT', rate: 120 });
  await renderSettings();
  expect(
    await screen.findByText('Your accounts use one Currency. Home does not use this rate.'),
  ).toBeOnTheScreen();
  expect(screen.getByText('1 USD = 120.00 BDT')).toBeOnTheScreen();
  expect(row()).toBeEnabled();
});

test('a saved rate for a Currency that no account uses shows a warning', async () => {
  mockAccountsAndRate(bdtAndUsd, { base: 'EUR', quote: 'BDT', rate: 140 });
  await renderSettings();
  expect(await screen.findByText('No account uses EUR')).toBeOnTheScreen();
  expect(screen.getByText('1 EUR = 140.00 BDT')).toBeOnTheScreen();
});
