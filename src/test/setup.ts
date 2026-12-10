import type * as TestRenderer from 'test-renderer';

// Reanimated 4.7's mock imports native CSS initialization, which requires a UI runtime.
jest.mock('react-native-reanimated/src/initializers', () => ({
  initializeReanimatedModule: jest.fn(),
}));
jest.mock('react-native-worklets', () => jest.requireActual('react-native-worklets/src/mock'));
jest.mock('react-native-reanimated', () => jest.requireActual('react-native-reanimated/mock'));

// Shared shims for native modules. A test can override a shim with its own
// jest.mock(). See docs/testing.md.
// Jest cannot render SF Symbols or Material Symbols.
jest.mock('expo-symbols', () => ({ SymbolView: () => null }));
// The library mock gives zero insets unless a SafeAreaProvider supplies metrics.
jest.mock(
  'react-native-safe-area-context',
  () => jest.requireActual('react-native-safe-area-context/jest/mock').default,
);
// Jest resolves app-sheet.ios.tsx, which needs @expo/ui. The shared sheet is a
// React Native Modal, which the test renderer can render.
jest.mock('@/components/app-sheet', () => jest.requireActual('@/components/app-sheet.tsx'));

// Touchable dispatches native button events, which userEvent cannot synthesize.
jest.mock('react-native-gesture-handler', () => {
  const actual = jest.requireActual('react-native-gesture-handler');
  const { Pressable } = jest.requireActual('react-native');
  return new Proxy(actual, {
    get: (target, name) => (name === 'Touchable' ? Pressable : Reflect.get(target, name)),
  });
});

// The test renderer logs each error that an error boundary catches, with the full React
// fiber. A test for an error fallback asserts the fallback, so the log adds nothing.
// React still logs an error that no boundary catches.
jest.mock('test-renderer', () => {
  const actual = jest.requireActual<typeof TestRenderer>('test-renderer');
  return {
    ...actual,
    createRoot: (options?: TestRenderer.RootOptions) =>
      actual.createRoot({ onCaughtError: () => {}, ...options }),
  };
});
