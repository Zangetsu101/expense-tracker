import { useEffect, useMemo } from 'react';
import { Pressable, ScrollView, Text, useWindowDimensions } from 'react-native';
import Animated, {
  Easing,
  ReduceMotion,
  useAnimatedStyle,
  useSharedValue,
  withTiming,
} from 'react-native-reanimated';
import { useQuery } from '@tanstack/react-query';
import type { Account } from '@/lib/database';
import type { ManagedCategory } from '@/lib/categories';
import { suggestAmounts, type AmountSuggestion } from '@/lib/amount-suggestions';
import { formatBalance } from '@/lib/transaction-format';
import { keypadFeedback } from '@/components/amount-calculator';
import { theme } from '@/theme';
import { categoryEvidenceQuery } from './queries.ts';

const c = theme.colors;
/** A completion card uses the raised surface. A match uses a muted tint of the selected color. */
const cardColors = {
  completion: [c.raised, c.line],
  match: ['rgba(82, 118, 108, 0.3)', 'rgba(82, 118, 108, 0.48)'],
} as const;

/** Past Transactions that the typed amount starts, equals or is near. */
export function useAmountSuggestions(
  type: 'EXPENSE' | 'INCOME' | undefined,
  account: Account | undefined,
  categories: ManagedCategory[] | undefined,
  typed: string,
  day: number,
) {
  const evidence = useQuery({
    ...categoryEvidenceQuery(type ?? 'EXPENSE', account?.currencyCode ?? ''),
    enabled: !!type && !!account,
  });
  return useMemo(() => {
    if (!type || !account || !categories || !evidence.data) return [];
    const byId = new Map(categories.map((category) => [category.id, category]));
    const history = evidence.data.filter((row) => byId.has(row.categoryId));
    return suggestAmounts(history, typed, account.id, day).map((suggestion) => ({
      ...suggestion,
      category: byId.get(suggestion.categoryId)!,
    }));
  }, [type, account, categories, evidence.data, typed, day]);
}

/** A row of suggestion cards that opens above the amount keypad keys. */
export function AmountSuggestions({
  suggestions,
  currency,
  open,
  onSelect,
}: {
  suggestions: ReturnType<typeof useAmountSuggestions>;
  currency: string;
  open: boolean;
  onSelect: (suggestion: AmountSuggestion) => void;
}) {
  const { fontScale } = useWindowDimensions();
  const cardHeight = Math.round(14 + 30 * fontScale);
  const shown = open && suggestions.length > 0;
  const height = useSharedValue(0);
  useEffect(() => {
    height.value = withTiming(shown ? cardHeight + 14 : 0, {
      duration: 220,
      easing: Easing.out(Easing.cubic),
      reduceMotion: ReduceMotion.System,
    });
  }, [shown, cardHeight, height]);
  const stripStyle = useAnimatedStyle(() => ({ height: height.value }));
  return (
    <Animated.View
      style={[{ overflow: 'hidden', backgroundColor: c.root }, stripStyle]}
      pointerEvents={shown ? 'auto' : 'none'}
      accessibilityElementsHidden={!shown}
      importantForAccessibility={shown ? 'auto' : 'no-hide-descendants'}
    >
      <ScrollView
        horizontal
        accessibilityLabel="Amount suggestions"
        showsHorizontalScrollIndicator={false}
        keyboardShouldPersistTaps="handled"
        contentContainerStyle={{ alignItems: 'center', gap: 7, padding: 7 }}
      >
        {shown &&
          suggestions.map((suggestion) => {
            const { category } = suggestion;
            const name = [category.emoji, category.name].filter(Boolean).join(' ');
            const amount = formatBalance(suggestion.amountMinor, currency);
            const completion = suggestion.kind === 'completion';
            const top = completion ? amount : name;
            const bottom = completion
              ? [name, suggestion.note].filter(Boolean).join(' · ')
              : suggestion.note || 'No note';
            const label = completion
              ? `Fill ${[amount, category.name, suggestion.note].filter(Boolean).join(', ')}`
              : `Fill ${category.name}, ${suggestion.note || 'no note'}`;
            return (
              <Pressable
                key={`${suggestion.kind}:${suggestion.amountMinor}:${category.id}:${suggestion.note}`}
                accessibilityRole="button"
                accessibilityLabel={label}
                onPressIn={keypadFeedback}
                onPress={() => onSelect(suggestion)}
                style={({ pressed }) => ({
                  height: cardHeight,
                  minWidth: 114,
                  maxWidth: 192,
                  paddingHorizontal: 10,
                  justifyContent: 'center',
                  gap: 2,
                  borderRadius: 11,
                  borderWidth: 1,
                  borderColor: completion ? c.line : c.selected,
                  backgroundColor: cardColors[suggestion.kind][pressed ? 1 : 0],
                })}
              >
                <Text
                  numberOfLines={1}
                  style={{
                    color: completion ? c.accent : c.text,
                    fontSize: 13,
                    lineHeight: 17,
                    fontWeight: completion ? '700' : '600',
                    fontVariant: ['tabular-nums'],
                  }}
                >
                  {top}
                </Text>
                <Text
                  numberOfLines={1}
                  style={{
                    color: c.muted,
                    fontSize: 12,
                    lineHeight: 15,
                    fontStyle: completion || suggestion.note ? 'normal' : 'italic',
                  }}
                >
                  {bottom}
                </Text>
              </Pressable>
            );
          })}
      </ScrollView>
    </Animated.View>
  );
}
