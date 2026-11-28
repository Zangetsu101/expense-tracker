import { useEffect, useMemo } from 'react';
import { Pressable, ScrollView, Text, useWindowDimensions } from 'react-native';
import Animated, { useAnimatedStyle, useSharedValue, withTiming } from 'react-native-reanimated';
import { useSuspenseQuery } from '@tanstack/react-query';
import { categoryDisplayEmoji, type ManagedCategory } from '@/lib/categories';
import { suggestAmounts, type AmountSuggestion } from '@/lib/amount-suggestions';
import { formatBalance } from '@/lib/transaction-format';
import { keypadFeedback, keypadTiming } from '@/components/amount-calculator';
import { QueryBoundary } from '@/components/query-error-boundary';
import { theme } from '@/theme';
import { categoryEvidenceQuery, type CategoryScope } from '@/features/transaction-form/queries.ts';

const c = theme.colors;

/** A `#rrggbb` color with the given opacity, as `#rrggbbaa`. */
function withOpacity(color: string, opacity: number) {
  if (!/^#[\da-f]{6}$/i.test(color)) throw new Error(`Use a #rrggbb color, not ${color}.`);
  const alpha = Math.round(opacity * 255);
  return color + alpha.toString(16).padStart(2, '0');
}

const cardStyles = {
  completion: {
    rest: c.raised,
    pressed: c.line,
    border: c.line,
    titleColor: c.accent,
    titleWeight: '700',
  },
  match: {
    rest: withOpacity(c.selected, 0.3),
    pressed: withOpacity(c.selected, 0.48),
    border: c.selected,
    titleColor: c.text,
    titleWeight: '600',
  },
} as const;

/** A suggestion with the Category and the emoji that its card shows. */
type ShownSuggestion = AmountSuggestion & {
  category: ManagedCategory;
  emoji: string | null;
};

type Props = {
  scope: CategoryScope;
  /** The loaded Categories of the scope. The row shows a card only for one of them. */
  categories: ManagedCategory[];
  keypadText: string;
  open: boolean;
  onSelect: (suggestion: AmountSuggestion) => void;
};

/**
 * A row of cards above the keys of the amount keypad. While the history loads, or if it fails
 * to load, the screen does not show the row, and the keypad works as usual.
 */
export function AmountSuggestions(props: Props) {
  return (
    <QueryBoundary pending={null} error={() => null}>
      <SuggestionRow {...props} />
    </QueryBoundary>
  );
}

function SuggestionRow({ scope, categories, keypadText, open, onSelect }: Props) {
  const { data: history } = useSuspenseQuery(categoryEvidenceQuery(scope));
  const { account, day } = scope;
  const suggestions = useMemo((): ShownSuggestion[] => {
    const byId = new Map(categories.map((category) => [category.id, category]));
    const known = history.filter((row) => byId.has(row.categoryId));
    return suggestAmounts(known, keypadText, account.id, day).map((suggestion) => {
      const category = byId.get(suggestion.categoryId)!;
      const parent = category.parentId == null ? undefined : byId.get(category.parentId);
      return { ...suggestion, category, emoji: categoryDisplayEmoji(category, parent) };
    });
  }, [categories, history, keypadText, account.id, day]);
  const { fontScale } = useWindowDimensions();
  const cardHeight = Math.round(14 + 30 * fontScale);
  const shown = open && suggestions.length > 0;
  const height = useSharedValue(0);
  useEffect(() => {
    height.value = withTiming(shown ? cardHeight + 14 : 0, keypadTiming);
  }, [shown, cardHeight, height]);
  const rowStyle = useAnimatedStyle(() => ({ height: height.value }));
  return (
    <Animated.View
      style={[{ overflow: 'hidden', backgroundColor: c.root }, rowStyle]}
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
          suggestions.map((suggestion) => (
            <SuggestionCard
              key={`${suggestion.kind}:${suggestion.amountMinor}:${suggestion.categoryId}:${suggestion.note}`}
              suggestion={suggestion}
              currency={account.currencyCode}
              height={cardHeight}
              onSelect={onSelect}
            />
          ))}
      </ScrollView>
    </Animated.View>
  );
}

/**
 * A completion card shows the past amount over the Category and note.
 * A match card shows the Category over the note.
 */
function cardText({ kind, amountMinor, category, emoji, note }: ShownSuggestion, currency: string) {
  const name = [emoji, category.name].filter(Boolean).join(' ');
  if (kind === 'match')
    return {
      title: name,
      detail: note || 'No note',
      noteMissing: !note,
      label: `Fill ${category.name}, ${note || 'no note'}`,
    };
  const amount = formatBalance(amountMinor, currency);
  return {
    title: amount,
    detail: [name, note].filter(Boolean).join(' · '),
    noteMissing: false,
    label: `Fill ${[amount, category.name, note].filter(Boolean).join(', ')}`,
  };
}

function SuggestionCard({
  suggestion,
  currency,
  height,
  onSelect,
}: {
  suggestion: ShownSuggestion;
  currency: string;
  height: number;
  onSelect: (suggestion: AmountSuggestion) => void;
}) {
  const { title, detail, noteMissing, label } = cardText(suggestion, currency);
  const style = cardStyles[suggestion.kind];
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={label}
      onPressIn={keypadFeedback}
      onPress={() => onSelect(suggestion)}
      style={({ pressed }) => ({
        height,
        minWidth: 114,
        maxWidth: 192,
        paddingHorizontal: 10,
        justifyContent: 'center',
        gap: 2,
        borderRadius: 11,
        borderWidth: 1,
        borderColor: style.border,
        backgroundColor: pressed ? style.pressed : style.rest,
      })}
    >
      <Text
        numberOfLines={1}
        style={{
          color: style.titleColor,
          fontSize: 13,
          lineHeight: 17,
          fontWeight: style.titleWeight,
          fontVariant: ['tabular-nums'],
        }}
      >
        {title}
      </Text>
      <Text
        numberOfLines={1}
        style={{
          color: c.muted,
          fontSize: 12,
          lineHeight: 15,
          fontStyle: noteMissing ? 'italic' : 'normal',
        }}
      >
        {detail}
      </Text>
    </Pressable>
  );
}
