import { useEffect, useState, type ReactNode } from 'react';
import {
  Keyboard,
  KeyboardAvoidingView,
  Platform,
  StyleSheet,
  View,
  type StyleProp,
  type ViewStyle,
} from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

// Height of the Material 3 drag handle that the Android AppSheet shows above its content.
const androidDragHandleHeight = 48;

type SheetKeyboardAvoidingViewProps = {
  style?: StyleProp<ViewStyle>;
  children: ReactNode;
};

function AndroidSheetKeyboardAvoidingView({ style, children }: SheetKeyboardAvoidingViewProps) {
  const insets = useSafeAreaInsets();
  const [keyboardTop, setKeyboardTop] = useState<number | null>(null);

  useEffect(() => {
    const showSub = Keyboard.addListener('keyboardDidShow', (event) => {
      setKeyboardTop(event.endCoordinates.screenY);
    });
    const hideSub = Keyboard.addListener('keyboardDidHide', () => {
      setKeyboardTop(null);
    });
    return () => {
      showSub.remove();
      hideSub.remove();
    };
  }, []);

  if (keyboardTop === null) {
    return <View style={style}>{children}</View>;
  }

  const flattened = StyleSheet.flatten(style);
  const restingLimit = typeof flattened?.maxHeight === 'number' ? flattened.maxHeight : undefined;
  const keyboardLimit = Math.max(0, keyboardTop - insets.top - androidDragHandleHeight);
  const maxHeight = Math.min(restingLimit ?? Infinity, keyboardLimit);

  return <View style={[style, { maxHeight }]}>{children}</View>;
}

/**
 * Keeps the content of an AppSheet above the on-screen keyboard.
 *
 * On Android, clamps the sheet content's maxHeight to the space between the
 * status bar + Material 3 drag handle and the top of the keyboard, letting
 * Compose's animateContentSize smoothly animate the resulting height change.
 */
export function SheetKeyboardAvoidingView({ style, children }: SheetKeyboardAvoidingViewProps) {
  if (Platform.OS === 'android') {
    return (
      <AndroidSheetKeyboardAvoidingView style={style}>{children}</AndroidSheetKeyboardAvoidingView>
    );
  }
  return (
    <KeyboardAvoidingView behavior="padding" style={style}>
      {children}
    </KeyboardAvoidingView>
  );
}
