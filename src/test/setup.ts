import {
  ActivityIndicator,
  Alert,
  Animated,
  FlatList,
  Image,
  Keyboard,
  KeyboardAvoidingView,
  Modal,
  Pressable,
  ScrollView,
  SectionList,
  StatusBar,
  Text,
  TextInput,
} from 'react-native';
import type * as TestRenderer from 'test-renderer';

// Reanimated 4.7's mock imports native CSS initialization, which requires a UI runtime.
jest.mock('react-native-reanimated/src/initializers', () => ({
  initializeReanimatedModule: jest.fn(),
}));
jest.mock('react-native-worklets', () => jest.requireActual('react-native-worklets/src/mock'));
jest.mock('react-native-reanimated', () => jest.requireActual('react-native-reanimated/mock'));

// For when to add a shim here, see docs/testing.md.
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

// The test renderer does not implement Fabric's getBoundingClientRect().
jest.mock('@/components/native-rect', () => {
  const { Dimensions } = jest.requireActual<typeof import('react-native')>('react-native');
  return {
    readElementWidth: (node: { props?: { children?: unknown } } | null) => {
      if (!node) return undefined;
      if (typeof node.props?.children === 'string') {
        return node.props.children.length * 8 * Dimensions.get('window').fontScale;
      }
      return 360;
    },
  };
});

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

// React Native loads each of these at its first use. Without this line, the first use is in the
// first test of a file. With an empty Jest cache, as in CI, that test also waits for the transforms
// of up to 236 modules, and can go over the time limit. No time limit applies to this file.
void [
  ActivityIndicator,
  Alert,
  Animated,
  FlatList,
  Image,
  Keyboard,
  KeyboardAvoidingView,
  Modal,
  Pressable,
  ScrollView,
  SectionList,
  StatusBar,
  Text,
  TextInput,
];
