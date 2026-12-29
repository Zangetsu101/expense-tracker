import { useState } from 'react';
import { act, fireEvent, screen, userEvent } from '@testing-library/react-native';
import { onlineManager } from '@tanstack/react-query';
import { Pressable, Text } from 'react-native';
import { renderWithQueries } from '@/test/render-with-queries';
import { useWrite } from './use-write';

// The clock stops, so TanStack Query sends its state only when a test moves the clock.
beforeEach(() => jest.useFakeTimers());
afterEach(() => {
  onlineManager.setOnline(true);
  jest.useRealTimers();
});

const tick = () => act(() => jest.advanceTimersByTimeAsync(1));
const button = (name: string) => screen.getByRole('button', { name });
const press = (name: string) =>
  userEvent.setup({ advanceTimers: jest.advanceTimersByTime }).press(button(name));

function heldWrite() {
  const calls: PromiseWithResolvers<string>[] = [];
  const write = () => {
    const call = Promise.withResolvers<string>();
    calls.push(call);
    return call.promise;
  };
  return { calls, write };
}

function Button({ name, busy, onPress }: { name: string; busy?: boolean; onPress: () => void }) {
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={name}
      accessibilityState={{ busy }}
      disabled={busy}
      onPress={onPress}
    />
  );
}

function Form({ write, onDone }: { write: () => Promise<string>; onDone?: () => void }) {
  const { pending, error, run, clearError } = useWrite();
  const [result, setResult] = useState('');
  const save = () =>
    run(write, (saved) => {
      setResult(saved);
      onDone?.();
    });
  return (
    <>
      <Button name="Save" busy={pending} onPress={save} />
      <Button
        name="Save twice"
        onPress={() => {
          save();
          save();
        }}
      />
      <Button name="Clear error" onPress={clearError} />
      <Text>{result}</Text>
      {error !== undefined && <Text accessibilityRole="alert">{error}</Text>}
    </>
  );
}

test('a second run before the pending state shows does not write again', async () => {
  const { calls, write } = heldWrite();
  await renderWithQueries(<Form write={write} />);
  await press('Save twice');
  expect(calls).toHaveLength(1);

  await act(async () => calls[0].resolve('Rent'));
  await tick();
  await press('Save');
  expect(calls).toHaveLength(2);
});

test('the pending state shows before a timer runs', async () => {
  const { write } = heldWrite();
  await renderWithQueries(<Form write={write} />);
  // userEvent moves the clock, so it would also run the timer of TanStack Query.
  await fireEvent.press(button('Save'));
  expect(button('Save')).toBeBusy();
});

test('a write is pending until it ends, and then onDone receives its result', async () => {
  const { calls, write } = heldWrite();
  await renderWithQueries(<Form write={write} />);
  await press('Save');
  await tick();
  expect(button('Save')).toBeBusy();

  await act(async () => calls[0].resolve('Rent'));
  await tick();
  expect(screen.getByText('Rent')).toBeOnTheScreen();
  expect(button('Save')).toBeEnabled();
});

test.each([
  ['the message of an Error, without its name', new RangeError('Disk full'), 'Disk full'],
  ['a fixed text for an Error with no message', new Error(''), 'Could not save. Try again.'],
  ['a fixed text for a value that is not an Error', 'code 5', 'Could not save. Try again.'],
])('a failed write shows %s', async (_, cause, text) => {
  const { calls, write } = heldWrite();
  await renderWithQueries(<Form write={write} />);
  await press('Save');
  await act(async () => calls[0].reject(cause));
  await tick();
  expect(screen.getByRole('alert')).toHaveTextContent(text);
  expect(button('Save')).toBeEnabled();
});

test('a new run and clearError() each remove the error', async () => {
  const { calls, write } = heldWrite();
  await renderWithQueries(<Form write={write} />);
  await press('Save');
  await act(async () => calls[0].reject(new Error('Disk full')));
  await tick();
  expect(screen.getByRole('alert')).toBeOnTheScreen();
  await press('Save');
  await tick();
  expect(screen.queryByRole('alert')).not.toBeOnTheScreen();

  await act(async () => calls[1].reject(new Error('Disk full')));
  await tick();
  expect(screen.getByRole('alert')).toBeOnTheScreen();
  await press('Clear error');
  await tick();
  expect(screen.queryByRole('alert')).not.toBeOnTheScreen();
});

test('clearError() does not stop a write that runs', async () => {
  const { calls, write } = heldWrite();
  await renderWithQueries(<Form write={write} />);
  await press('Save');
  await press('Clear error');
  await tick();
  expect(button('Save')).toBeBusy();

  await act(async () => calls[0].resolve('Rent'));
  await tick();
  expect(screen.getByText('Rent')).toBeOnTheScreen();
});

test('a write runs without a network connection', async () => {
  onlineManager.setOnline(false);
  await renderWithQueries(<Form write={async () => 'Rent'} />);
  await press('Save');
  await tick();
  expect(screen.getByText('Rent')).toBeOnTheScreen();
});

test('a write that ends after its screen closes does not call onDone', async () => {
  const { calls, write } = heldWrite();
  const onDone = jest.fn();
  const view = await renderWithQueries(<Form write={write} onDone={onDone} />);
  await press('Save');
  await view.unmount();
  await act(async () => calls[0].resolve('Rent'));
  await tick();
  expect(onDone).not.toHaveBeenCalled();
});
