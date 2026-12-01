import type { ReactNode } from 'react';
import { KeyboardAvoidingView, Platform, type StyleProp, type ViewStyle } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

// Height of the Material 3 drag handle that the Android AppSheet shows above its content.
const androidDragHandleHeight = 48;

/**
 * Keeps the content of an AppSheet above the on-screen keyboard.
 *
 * With the keyboard open, the Android sheet grows to the status bar, and its
 * drag handle sits above the content. KeyboardAvoidingView measures from the
 * top of the content, so the offset adds the status bar and the drag handle.
 */
export function SheetKeyboardAvoidingView({
  style,
  children,
}: {
  style?: StyleProp<ViewStyle>;
  children: ReactNode;
}) {
  const insets = useSafeAreaInsets();
  return (
    <KeyboardAvoidingView
      behavior={Platform.OS === 'ios' ? 'padding' : 'height'}
      keyboardVerticalOffset={Platform.OS === 'android' ? insets.top + androidDragHandleHeight : 0}
      style={style}
    >
      {children}
    </KeyboardAvoidingView>
  );
}
