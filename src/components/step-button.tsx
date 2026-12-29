import { Pressable, Text, type ViewStyle } from 'react-native';
import { pressableOpacity, theme } from '@/theme';

const c = theme.colors;

export function StepButton({
  label,
  text,
  disabled = false,
  onPress,
  style,
}: {
  label: string;
  text: string;
  disabled?: boolean;
  onPress: () => void;
  style?: ViewStyle;
}) {
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={label}
      accessibilityState={{ disabled }}
      disabled={disabled}
      onPress={onPress}
      style={({ pressed }) => [
        {
          width: theme.controlHeight,
          height: theme.controlHeight,
          borderRadius: 24,
          backgroundColor: c.raised,
          alignItems: 'center',
          justifyContent: 'center',
          opacity: pressableOpacity({ disabled, pressed }, { disabled: 0.3, pressed: 0.65 }),
        },
        style,
      ]}
    >
      <Text style={{ color: c.text, fontSize: 20 }}>{text}</Text>
    </Pressable>
  );
}
