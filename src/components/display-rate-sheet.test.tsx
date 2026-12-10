import { useState } from 'react';
import { act, screen, userEvent, waitFor } from '@testing-library/react-native';
import type { DisplayRate } from '@/lib/display-rate';
import { getDisplayRate, saveDisplayRate } from '@/lib/display-rate-store';
import { addTransfer } from '@/lib/transfers';
import { liquid, replaceAccounts } from '@/test/app-data';
import { holdQueries } from '@/test/expo-sqlite-stand-in';
import { freshDatabase } from '@/test/fresh-database';
import { renderWithQueries } from '@/test/render-with-queries';
import { DisplayRateSheet } from './display-rate-sheet';

jest.mock('expo-sqlite', () => jest.requireActual('@/test/expo-sqlite-stand-in'));

beforeEach(freshDatabase);

/** Removes the sheet when it closes, as the screens do. */
function Parent({ onClose, ...props }: Parameters<typeof DisplayRateSheet>[0]) {
  const [open, setOpen] = useState(true);
  if (!open) return null;
  return (
    <DisplayRateSheet
      {...props}
      onClose={() => {
        setOpen(false);
        onClose();
      }}
    />
  );
}

async function open(rate: DisplayRate | null = null, currencies = ['BDT', 'USD']) {
  const onClose = jest.fn();
  const { client } = await renderWithQueries(
    <Parent currencies={currencies} mainCurrency="BDT" rate={rate} onClose={onClose} />,
  );
  return { onClose, client };
}

test('a new rate starts as one unit of the other Currency in the main Currency', async () => {
  const user = userEvent.setup();
  const { onClose } = await open();
  const field = screen.getByLabelText('Rate, BDT for one USD');
  expect(field).toHaveDisplayValue('');
  expect(screen.getByRole('button', { name: 'Save' })).toBeDisabled();
  expect(screen.queryByRole('button', { name: 'Remove rate' })).toBeNull();

  await user.type(field, '122.5');
  expect(screen.getByText('1 BDT = 0.0082 USD')).toBeOnTheScreen();
  await user.press(screen.getByRole('button', { name: 'Save' }));

  expect(onClose).toHaveBeenCalled();
  expect(await getDisplayRate()).toEqual({ base: 'USD', quote: 'BDT', rate: 122.5 });
  expect(screen.queryByRole('header', { name: 'Display Rate' })).toBeNull();
});

test('swap flips the Currencies and converts the typed number', async () => {
  const user = userEvent.setup();
  await open();
  await user.type(screen.getByLabelText('Rate, BDT for one USD'), '122.5');
  await user.press(screen.getByRole('button', { name: 'Swap Currencies' }));

  expect(screen.getByLabelText('Rate, USD for one BDT')).toHaveDisplayValue('0.00816327');
  await user.press(screen.getByRole('button', { name: 'Swap Currencies' }));
  expect(screen.getByLabelText('Rate, BDT for one USD')).toHaveDisplayValue('122.5');
});

test('a comma from the keyboard counts as a decimal point, and other text does not save', async () => {
  const user = userEvent.setup();
  await open();
  const field = screen.getByLabelText('Rate, BDT for one USD');
  await user.type(field, '121,8');
  expect(field).toHaveDisplayValue('121.8');
  await user.clear(field);
  await user.type(field, '0');
  expect(screen.getByRole('button', { name: 'Save' })).toBeDisabled();
});

test('the chip fills the rate of the last Transfer, in the direction of the sheet', async () => {
  const user = userEvent.setup();
  const [usd, bdt] = await replaceAccounts(liquid('Wise', '0', 'USD'), liquid('Bank', '0', 'BDT'));
  // An older Transfer, in the other direction, at another rate.
  await addTransfer({
    amountMinor: 1150000,
    receivedAmountMinor: 10000,
    fromAccountId: bdt,
    toAccountId: usd,
    note: null,
    date: new Date(2026, 10, 2),
  });
  await addTransfer({
    amountMinor: 10000,
    receivedAmountMinor: 1218000,
    fromAccountId: usd,
    toAccountId: bdt,
    note: null,
    date: new Date(2026, 10, 12),
  });
  await open({ base: 'USD', quote: 'BDT', rate: 118 });

  const chip = await screen.findByRole('button', { name: /Use 121.80 from your Transfer on/ });
  expect(chip).toHaveTextContent(/12 Nov|Nov 12/);
  await user.press(chip);
  expect(screen.getByLabelText('Rate, BDT for one USD')).toHaveDisplayValue('121.8');
  expect(screen.queryByRole('button', { name: /from your Transfer/ })).toBeNull();

  await user.press(screen.getByRole('button', { name: 'Swap Currencies' }));
  const flipped = screen.getByLabelText('Rate, USD for one BDT');
  expect(flipped).toHaveDisplayValue('0.00821018');
  expect(screen.queryByRole('button', { name: /from your Transfer/ })).toBeNull();
  await user.clear(flipped);
  expect(screen.getByRole('button', { name: /Use 0.0082 from your Transfer/ })).toBeOnTheScreen();
});

test('without a Transfer, the sheet shows no chip', async () => {
  const { client } = await open();
  await waitFor(() => expect(client.isFetching()).toBe(0));
  expect(screen.queryByRole('button', { name: /from your Transfer/ })).toBeNull();
});

test('a saved rate fills the field, and Remove rate clears it', async () => {
  const user = userEvent.setup();
  const saved = { base: 'BDT', quote: 'USD', rate: 0.0082 };
  await saveDisplayRate(saved);
  const { onClose } = await open(saved);
  expect(screen.getByLabelText('Rate, USD for one BDT')).toHaveDisplayValue('0.0082');

  await user.press(screen.getByRole('button', { name: 'Remove rate' }));
  expect(onClose).toHaveBeenCalled();
  expect(await getDisplayRate()).toBeNull();
});

test('a saved rate for a Currency that no account uses can be replaced', async () => {
  const user = userEvent.setup();
  await open({ base: 'EUR', quote: 'BDT', rate: 140 });
  const field = screen.getByLabelText('Rate, BDT for one USD');
  expect(field).toHaveDisplayValue('');
  expect(screen.getByRole('button', { name: 'Remove rate' })).toBeEnabled();
  await user.type(field, '120');
  await user.press(screen.getByRole('button', { name: 'Save' }));
  expect(await getDisplayRate()).toEqual({ base: 'USD', quote: 'BDT', rate: 120 });
});

test('while the rate saves, the sheet blocks changes, and a failure keeps the number', async () => {
  const user = userEvent.setup();
  const saved = { base: 'USD', quote: 'BDT', rate: 118 };
  await saveDisplayRate(saved);
  const { onClose } = await open(saved);
  const field = screen.getByLabelText('Rate, BDT for one USD');
  await user.clear(field);
  await user.type(field, '121');
  const hold = holdQueries({ table: 'app_settings' });
  await user.press(screen.getByRole('button', { name: 'Save' }));

  expect(screen.getByRole('button', { name: 'Save' })).toBeBusy();
  expect(screen.getByRole('button', { name: 'Remove rate' })).toBeDisabled();
  expect(screen.getByRole('button', { name: 'Swap Currencies' })).toBeDisabled();
  expect(field).not.toBeEnabled();

  await act(async () => hold.fail(new Error('disk full')));
  expect(await screen.findByRole('alert')).toHaveTextContent(
    'Could not save the rate. Your number is still here. Try again.',
  );
  expect(field).toHaveDisplayValue('121');
  expect(onClose).not.toHaveBeenCalled();
  expect(await getDisplayRate()).toEqual(saved);
});

test('with three Currencies, the sheet shows nothing', async () => {
  await open(null, ['BDT', 'USD', 'EUR']);
  expect(screen.queryByRole('header', { name: 'Display Rate' })).toBeNull();
});
