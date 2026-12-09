import { Pressable, Text } from 'react-native';
import Animated, { FadeInDown, FadeOutUp } from 'react-native-reanimated';
import { theme } from '@/theme';

const colors = theme.colors;

/** A refresh failed. The rows on screen stay, and Retry reads again. */
export function RefreshNotice({
  failed,
  onRetry,
  message,
}: {
  failed: boolean;
  onRetry: () => void;
  message: string;
}) {
  if (!failed) return null;
  return (
    <Animated.View
      entering={FadeInDown}
      exiting={FadeOutUp}
      style={{
        marginHorizontal: theme.spacing.xl,
        marginVertical: 8,
        paddingLeft: 14,
        paddingRight: 6,
        borderRadius: 12,
        backgroundColor: colors.warningTint,
        flexDirection: 'row',
        alignItems: 'center',
        justifyContent: 'space-between',
      }}
    >
      <Text accessibilityRole="alert" style={{ color: colors.warning, flex: 1 }}>
        {message}
      </Text>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel="Retry refresh"
        onPress={onRetry}
        style={{ minHeight: 48, paddingHorizontal: 12, justifyContent: 'center' }}
      >
        <Text style={{ color: colors.accent, fontWeight: '700' }}>Retry</Text>
      </Pressable>
    </Animated.View>
  );
}
