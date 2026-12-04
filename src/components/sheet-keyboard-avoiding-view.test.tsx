import { act, render } from '@testing-library/react-native';
import { Keyboard, Platform, StyleSheet, Text } from 'react-native';
import { SheetKeyboardAvoidingView } from './sheet-keyboard-avoiding-view';

type KeyboardEventListener = Parameters<typeof Keyboard.addListener>[1];

const mockInsets = { top: 32, bottom: 16, left: 0, right: 0 };

jest.mock('react-native-safe-area-context', () => ({
  useSafeAreaInsets: () => mockInsets,
}));

const originalPlatformOS = Platform.OS;

type KeyboardListeners = {
  keyboardDidShow?: KeyboardEventListener;
  keyboardDidHide?: KeyboardEventListener;
};

function spyOnKeyboard() {
  const listeners: KeyboardListeners = {};
  const removeShow = jest.fn();
  const removeHide = jest.fn();

  const spy = jest.spyOn(Keyboard, 'addListener').mockImplementation((eventName, listener) => {
    if (eventName === 'keyboardDidShow') {
      listeners.keyboardDidShow = listener;
      return { remove: removeShow } as ReturnType<typeof Keyboard.addListener>;
    }
    if (eventName === 'keyboardDidHide') {
      listeners.keyboardDidHide = listener;
      return { remove: removeHide } as ReturnType<typeof Keyboard.addListener>;
    }
    return { remove: jest.fn() } as ReturnType<typeof Keyboard.addListener>;
  });

  const showKeyboard = async (screenY: number) => {
    await act(() => {
      listeners.keyboardDidShow?.({
        endCoordinates: { screenY, height: 300, width: 400, screenX: 0 },
      } as Parameters<KeyboardEventListener>[0]);
    });
  };

  const hideKeyboard = async () => {
    await act(() => {
      listeners.keyboardDidHide?.({
        endCoordinates: { screenY: 900, height: 0, width: 400, screenX: 0 },
      } as Parameters<KeyboardEventListener>[0]);
    });
  };

  return { spy, removeShow, removeHide, showKeyboard, hideKeyboard };
}

function rootStyle(tree: ReturnType<Awaited<ReturnType<typeof render>>['toJSON']>) {
  if (!tree || Array.isArray(tree)) {
    throw new Error('Expected a single root host element');
  }
  return StyleSheet.flatten(tree.props.style);
}

describe('SheetKeyboardAvoidingView on Android', () => {
  beforeEach(() => {
    Object.defineProperty(Platform, 'OS', { value: 'android', configurable: true });
    mockInsets.top = 32;
  });

  afterEach(() => {
    Object.defineProperty(Platform, 'OS', { value: originalPlatformOS, configurable: true });
    jest.restoreAllMocks();
  });

  it('clamps maxHeight to available space above the keyboard and restores resting limit on hide', async () => {
    const { showKeyboard, hideKeyboard } = spyOnKeyboard();

    const { toJSON } = await render(
      <SheetKeyboardAvoidingView style={{ width: 400, maxHeight: 700 }}>
        <Text>Sheet content</Text>
      </SheetKeyboardAvoidingView>,
    );

    expect(rootStyle(toJSON()).maxHeight).toBe(700);

    // 520 - 32 (insets.top) - 48 (drag handle) = 440, which is tighter than 700.
    await showKeyboard(520);
    expect(rootStyle(toJSON()).maxHeight).toBe(440);

    await hideKeyboard();
    expect(rootStyle(toJSON()).maxHeight).toBe(700);
  });

  it('respects a tighter numeric style.maxHeight when the keyboard opens', async () => {
    const { showKeyboard } = spyOnKeyboard();

    const { toJSON } = await render(
      <SheetKeyboardAvoidingView style={{ width: 400, maxHeight: 300 }}>
        <Text>Sheet content</Text>
      </SheetKeyboardAvoidingView>,
    );

    // Available space above keyboard is 520 - 32 - 48 = 440, so resting 300 wins.
    await showKeyboard(520);
    expect(rootStyle(toJSON()).maxHeight).toBe(300);
  });

  it('clamps maxHeight to 0 when keyboardTop is above the status bar and drag handle', async () => {
    const { showKeyboard } = spyOnKeyboard();

    const { toJSON } = await render(
      <SheetKeyboardAvoidingView style={{ width: 400, maxHeight: 700 }}>
        <Text>Sheet content</Text>
      </SheetKeyboardAvoidingView>,
    );

    // 60 - 32 - 48 = -20 -> clamped to 0.
    await showKeyboard(60);
    expect(rootStyle(toJSON()).maxHeight).toBe(0);
  });

  it('applies keyboard limit when style has no maxHeight and clears it on hide', async () => {
    const { showKeyboard, hideKeyboard } = spyOnKeyboard();

    const { toJSON } = await render(
      <SheetKeyboardAvoidingView style={{ width: 400 }}>
        <Text>Sheet content</Text>
      </SheetKeyboardAvoidingView>,
    );

    expect(rootStyle(toJSON()).maxHeight).toBeUndefined();

    await showKeyboard(500);
    expect(rootStyle(toJSON()).maxHeight).toBe(420);

    await hideKeyboard();
    expect(rootStyle(toJSON()).maxHeight).toBeUndefined();
  });

  it('removes keyboard listeners on unmount', async () => {
    const { removeShow, removeHide } = spyOnKeyboard();

    const { unmount } = await render(
      <SheetKeyboardAvoidingView style={{ width: 400 }}>
        <Text>Sheet content</Text>
      </SheetKeyboardAvoidingView>,
    );

    await unmount();

    expect(removeShow).toHaveBeenCalledTimes(1);
    expect(removeHide).toHaveBeenCalledTimes(1);
  });
});
