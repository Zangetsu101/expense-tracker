import { act, screen, userEvent, waitFor } from '@testing-library/react-native';
import { setFavoriteAccount } from '@/lib/accounts';
import { getDisplayRate, saveDisplayRate } from '@/lib/display-rate-store';
import { liquid, replaceAccounts } from '@/test/app-data';
import { failQueries, holdQueries } from '@/test/expo-sqlite-stand-in';
import { freshDatabase } from '@/test/fresh-database';
import { renderWithQueries } from '@/test/render-with-queries';
import { DisplayRateSettings } from './display-rate-settings';

jest.mock('expo-sqlite', () => jest.requireActual('@/test/expo-sqlite-stand-in'));

beforeEach(freshDatabase);

/** Replaces the Accounts with one Account for each Currency, and makes the first the favorite. */
async function useCurrencies(...currencies: string[]) {
  const ids = await replaceAccounts(
    ...currencies.map((currency, index) => liquid(`Account ${index + 1}`, '0', currency)),
  );
  await setFavoriteAccount(ids[0]);
  return ids;
}

const row = () => screen.getByRole('button', { name: 'Display Rate' });

test('the row loads with a placeholder, then shows the rate and the two Currencies', async () => {
  await useCurrencies('BDT', 'USD', 'BDT');
  const hold = holdQueries();
  await renderWithQueries(<DisplayRateSettings />);
  expect(await screen.findByRole('header', { name: 'Currencies' })).toBeOnTheScreen();
  expect(row()).toBeBusy();
  expect(row()).toBeDisabled();

  await act(async () => hold.release());
  expect(await screen.findByText('Not set')).toBeOnTheScreen();
  expect(screen.getByText('Combines BDT and USD totals')).toBeOnTheScreen();
  expect(row()).toBeEnabled();
});

test('a failed read offers Retry, and Retry reads again', async () => {
  const user = userEvent.setup();
  await useCurrencies('BDT', 'USD');
  const stop = failQueries(new Error('locked'), { table: 'app_settings' });
  await renderWithQueries(<DisplayRateSettings />);
  expect(await screen.findByText('Retry')).toBeOnTheScreen();
  expect(screen.getByText('Could not read the rate.')).toBeOnTheScreen();

  stop();
  await user.press(row());
  expect(await screen.findByText('Not set')).toBeOnTheScreen();
});

test('the row opens the sheet, and a saved rate shows after the write', async () => {
  const user = userEvent.setup();
  await useCurrencies('BDT', 'USD');
  await renderWithQueries(<DisplayRateSettings />);
  await user.press(await screen.findByRole('button', { name: 'Display Rate' }));
  await user.type(screen.getByLabelText('Rate, BDT for one USD'), '122.5');
  await user.press(screen.getByRole('button', { name: 'Save' }));

  expect(await screen.findByText('1 USD = 122.50 BDT')).toBeOnTheScreen();
  expect(screen.queryByLabelText('Rate, BDT for one USD')).toBeNull();
  expect(await getDisplayRate()).toEqual({ base: 'USD', quote: 'BDT', rate: 122.5 });
});

test('the main Currency comes from the favorite', async () => {
  const user = userEvent.setup();
  const [, usd] = await useCurrencies('BDT', 'USD');
  await setFavoriteAccount(usd);
  await renderWithQueries(<DisplayRateSettings />);
  expect(await screen.findByText('Combines USD and BDT totals')).toBeOnTheScreen();
  await user.press(row());
  expect(screen.getByLabelText('Rate, USD for one BDT')).toBeOnTheScreen();
});

test('with three Currencies, the row is disabled and says why', async () => {
  await useCurrencies('BDT', 'USD', 'EUR');
  await saveDisplayRate({ base: 'USD', quote: 'BDT', rate: 120 });
  await renderWithQueries(<DisplayRateSettings />);
  expect(
    await screen.findByText('Home combines two Currencies only. Your accounts use BDT, EUR, USD.'),
  ).toBeOnTheScreen();
  expect(row()).toBeDisabled();
  expect(screen.getByText('1 USD = 120.00 BDT')).toBeOnTheScreen();
});

test('with one Currency, the group hides unless a rate is saved', async () => {
  await useCurrencies('BDT');
  const view = await renderWithQueries(<DisplayRateSettings />);
  await waitFor(() => expect(view.client.isFetching()).toBe(0));
  expect(screen.queryByRole('header', { name: 'Currencies' })).toBeNull();
  await view.unmount();

  await saveDisplayRate({ base: 'USD', quote: 'BDT', rate: 120 });
  await renderWithQueries(<DisplayRateSettings />);
  expect(
    await screen.findByText('Your accounts use one Currency. Home does not use this rate.'),
  ).toBeOnTheScreen();
  expect(screen.getByText('1 USD = 120.00 BDT')).toBeOnTheScreen();
  expect(row()).toBeEnabled();
});

test('a saved rate for a Currency that no account uses shows a warning', async () => {
  await useCurrencies('BDT', 'USD');
  await saveDisplayRate({ base: 'EUR', quote: 'BDT', rate: 140 });
  await renderWithQueries(<DisplayRateSettings />);
  expect(await screen.findByText('No account uses EUR')).toBeOnTheScreen();
  expect(screen.getByText('1 EUR = 140.00 BDT')).toBeOnTheScreen();
});
