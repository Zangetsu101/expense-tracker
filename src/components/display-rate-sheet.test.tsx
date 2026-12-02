import { useState } from 'react';
import { act, screen, userEvent } from '@testing-library/react-native';
import { saveDisplayRate } from '@/lib/display-rate-store';
import type { DisplayRate } from '@/lib/display-rate';
import { loadLastTransferRate } from '@/lib/transfer-rate-store';
import { createQueryClient } from '@/lib/query-client';
import { renderWithQueries } from '@/test/render-with-queries';
import { DisplayRateSheet } from './display-rate-sheet';

jest.mock('react-native-safe-area-context', () => ({
  useSafeAreaInsets: () => ({ top: 0, right: 0, bottom: 0, left: 0 }),
}));
jest.mock('@/components/app-sheet', () => jest.requireActual('./app-sheet.tsx'));
jest.mock('@/lib/display-rate-store', () => ({ saveDisplayRate: jest.fn() }));
jest.mock('@/lib/transfer-rate-store', () => ({ loadLastTransferRate: jest.fn() }));

// 12 Nov 2026 as an epoch day.
const transferDay = Date.UTC(2026, 10, 12) / 86400000;
const transfer = {
  paid: 10000,
  received: 1218000,
  source: 'USD',
  destination: 'BDT',
  date: transferDay,
};

beforeEach(() => {
  jest.mocked(saveDisplayRate).mockResolvedValue();
  jest.mocked(loadLastTransferRate).mockResolvedValue(null);
});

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
  // A finished mutation starts a timer to remove it. Infinity starts no timer, so Jest can exit.
  const client = createQueryClient();
  client.setDefaultOptions({ ...client.getDefaultOptions(), mutations: { gcTime: Infinity } });
  await renderWithQueries(
    <Parent currencies={currencies} mainCurrency="BDT" rate={rate} onClose={onClose} />,
    client,
  );
  return onClose;
}

test('a new rate starts as one unit of the other Currency in the main Currency', async () => {
  const user = userEvent.setup();
  const onClose = await open();
  const field = screen.getByLabelText('Rate, BDT for one USD');
  expect(field).toHaveDisplayValue('');
  expect(screen.getByRole('button', { name: 'Save' })).toBeDisabled();
  expect(screen.queryByRole('button', { name: 'Remove rate' })).toBeNull();

  await user.type(field, '122.5');
  expect(screen.getByText('1 BDT = 0.0082 USD')).toBeOnTheScreen();
  await user.press(screen.getByRole('button', { name: 'Save' }));

  expect(saveDisplayRate).toHaveBeenCalledWith({ base: 'USD', quote: 'BDT', rate: 122.5 });
  expect(onClose).toHaveBeenCalled();
  expect(screen.queryByText('Display Rate')).toBeNull();
});

test('swap flips the Currencies and converts the typed number', async () => {
  const user = userEvent.setup();
  await open();
  await user.type(screen.getByLabelText('Rate, BDT for one USD'), '122.5');
  await user.press(screen.getByRole('button', { name: 'Swap currencies' }));

  expect(screen.getByLabelText('Rate, USD for one BDT')).toHaveDisplayValue('0.00816327');
  await user.press(screen.getByRole('button', { name: 'Swap currencies' }));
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
  jest.mocked(loadLastTransferRate).mockResolvedValue(transfer);
  await open({ base: 'USD', quote: 'BDT', rate: 118 });

  expect(loadLastTransferRate).toHaveBeenCalledWith('BDT', 'USD');
  const chip = await screen.findByRole('button', { name: /Use 121.8 from your Transfer on/ });
  expect(chip).toHaveTextContent(/12 Nov|Nov 12/);
  await user.press(chip);
  expect(screen.getByLabelText('Rate, BDT for one USD')).toHaveDisplayValue('121.8');
  expect(screen.queryByRole('button', { name: /from your Transfer/ })).toBeNull();

  await user.press(screen.getByRole('button', { name: 'Swap currencies' }));
  const flipped = screen.getByLabelText('Rate, USD for one BDT');
  expect(flipped).toHaveDisplayValue('0.00821018');
  expect(screen.queryByRole('button', { name: /from your Transfer/ })).toBeNull();
  await user.clear(flipped);
  expect(
    screen.getByRole('button', { name: /Use 0.00821018 from your Transfer/ }),
  ).toBeOnTheScreen();
});

test('without a Transfer, the sheet shows no chip', async () => {
  await open();
  await act(async () => {});
  expect(screen.queryByRole('button', { name: /from your Transfer/ })).toBeNull();
});

test('a saved rate fills the field, and Remove rate clears it', async () => {
  const user = userEvent.setup();
  const onClose = await open({ base: 'BDT', quote: 'USD', rate: 0.0082 });
  expect(screen.getByLabelText('Rate, USD for one BDT')).toHaveDisplayValue('0.0082');

  await user.press(screen.getByRole('button', { name: 'Remove rate' }));
  expect(saveDisplayRate).toHaveBeenCalledWith(null);
  expect(onClose).toHaveBeenCalled();
});

test('a saved rate for a Currency that no account uses can be replaced', async () => {
  const user = userEvent.setup();
  await open({ base: 'EUR', quote: 'BDT', rate: 140 });
  const field = screen.getByLabelText('Rate, BDT for one USD');
  expect(field).toHaveDisplayValue('');
  expect(screen.getByRole('button', { name: 'Remove rate' })).toBeEnabled();
  await user.type(field, '120');
  await user.press(screen.getByRole('button', { name: 'Save' }));
  expect(saveDisplayRate).toHaveBeenCalledWith({ base: 'USD', quote: 'BDT', rate: 120 });
});

test('while the rate saves, the sheet blocks changes, and a failure keeps the number', async () => {
  const user = userEvent.setup();
  let fail!: (error: Error) => void;
  jest.mocked(saveDisplayRate).mockReturnValue(new Promise<void>((_, reject) => (fail = reject)));
  const onClose = await open({ base: 'USD', quote: 'BDT', rate: 118 });
  const field = screen.getByLabelText('Rate, BDT for one USD');
  await user.clear(field);
  await user.type(field, '121');
  await user.press(screen.getByRole('button', { name: 'Save' }));

  expect(screen.getByRole('button', { name: 'Save' })).toBeBusy();
  expect(screen.getByRole('button', { name: 'Remove rate' })).toBeDisabled();
  expect(screen.getByRole('button', { name: 'Swap currencies' })).toBeDisabled();
  expect(field).not.toBeEnabled();

  await act(async () => fail(new Error('disk full')));
  expect(await screen.findByRole('alert')).toHaveTextContent(
    'Could not save the rate. Your number is still here. Try again.',
  );
  expect(field).toHaveDisplayValue('121');
  expect(onClose).not.toHaveBeenCalled();
});

test('with three Currencies, the sheet shows nothing', async () => {
  await open(null, ['BDT', 'USD', 'EUR']);
  expect(screen.queryByText('Display Rate')).toBeNull();
});
