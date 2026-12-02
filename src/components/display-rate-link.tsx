import { Pressable, Text } from 'react-native';
import { displayRateSetting, needsDisplayRate, type DisplayRate } from '@/lib/display-rate';
import { theme } from '@/theme';

/** A link to the Display Rate sheet. It shows only when a new rate would combine two Currencies. */
export function DisplayRateLink({
  currencies,
  mainCurrency,
  rate,
  onPress,
}: {
  currencies: string[];
  mainCurrency: string;
  rate: DisplayRate | null;
  onPress: () => void;
}) {
  if (!needsDisplayRate(currencies, rate)) return null;
  const setting = displayRateSetting(currencies, mainCurrency, rate);
  if (setting.kind !== 'active') return null;
  return (
    <Pressable
      accessibilityRole="button"
      onPress={onPress}
      style={({ pressed }) => ({
        minHeight: 44,
        justifyContent: 'center',
        opacity: pressed ? 0.65 : 1,
      })}
    >
      <Text style={{ color: theme.colors.accent, fontSize: theme.type.caption, fontWeight: '600' }}>
        Set a Display Rate to combine {setting.start.base} ›
      </Text>
    </Pressable>
  );
}
