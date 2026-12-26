import { useEffect, useMemo } from 'react';
import { Pressable, ScrollView, Text, useWindowDimensions, View } from 'react-native';
import Animated, { useAnimatedStyle, useSharedValue, withTiming } from 'react-native-reanimated';
import { useSuspenseQuery } from '@tanstack/react-query';
import { categoryDisplayEmoji, type ManagedCategory } from '@/lib/categories';
import { suggestAmounts, type AmountSuggestion } from '@/lib/amount-suggestions';
import { formatBalance } from '@/lib/transaction-format';
import { keypadFeedback, keypadTiming, useKeypadDeferred } from '@/components/amount-calculator';
import { QueryBoundary } from '@/components/query-error-boundary';
import type { ActiveAccount } from '@/lib/account-archive';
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

const cardLine = { flexDirection: 'row', alignItems: 'center', gap: 5 } as const;

/** A suggestion with the Category, the emoji and the Account change that its card shows. */
type ShownSuggestion = AmountSuggestion & {
  category: ManagedCategory;
  emoji: string | null;
  /** The Account that a tap selects, when it is not the open Account. */
  switchTo?: ActiveAccount;
};

type Props = {
  scope: CategoryScope;
  /** The loaded Categories of the scope. The row shows a card only for one of them. */
  categories: ManagedCategory[];
  /** The Accounts that a card may select. */
  accounts: ActiveAccount[];
  /** The user chose the Account, so the cards keep it. */
  accountChosen: boolean;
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

function SuggestionRow({
  scope,
  categories,
  accounts,
  accountChosen,
  keypadText,
  open,
  onSelect,
}: Props) {
  const { data: history } = useSuspenseQuery(categoryEvidenceQuery(scope));
  const { account, day } = scope;
  const suggestions = useMemo((): ShownSuggestion[] => {
    const byId = new Map(categories.map((category) => [category.id, category]));
    const known = history.filter((row) => byId.has(row.categoryId));
    return suggestAmounts(known, keypadText, account.id, day).map((suggestion) => {
      const category = byId.get(suggestion.categoryId)!;
      const parent = category.parentId == null ? undefined : byId.get(category.parentId);
      const usual = accountChosen
        ? undefined
        : accounts.find((item) => item.id === suggestion.accountId);
      const switchTo = usual && usual.id !== account.id ? usual : undefined;
      return {
        ...suggestion,
        accountId: switchTo?.id ?? account.id,
        category,
        emoji: categoryDisplayEmoji(category, parent),
        switchTo,
      };
    });
  }, [categories, accounts, accountChosen, history, keypadText, account.id, day]);
  const deferred = useKeypadDeferred();
  const { fontScale } = useWindowDimensions();
  const cardHeight = Math.round(14 + 30 * fontScale);
  const shown = open && !deferred && suggestions.length > 0;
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
              incoming={scope.type === 'INCOME'}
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
 * A card that selects another Account names it on the line with the amount, or before the note.
 */
function cardText(
  { kind, amountMinor, category, emoji, note, switchTo }: ShownSuggestion,
  currency: string,
  incoming: boolean,
) {
  const name = [emoji, category.name].filter(Boolean).join(' ');
  const accountLabel = switchTo ? [`${incoming ? 'into' : 'from'} ${switchTo.name}`] : [];
  if (kind === 'match')
    return {
      title: name,
      detail: note,
      label: `Fill ${[category.name, note || 'no note', ...accountLabel].join(', ')}`,
      pillLine: 'detail',
    } as const;
  const amount = formatBalance(amountMinor, currency);
  return {
    title: amount,
    detail: [name, note].filter(Boolean).join(' · '),
    label: `Fill ${[amount, category.name, note, ...accountLabel].filter(Boolean).join(', ')}`,
    pillLine: 'title',
  } as const;
}

/** The Account that a tap selects. */
function AccountPill({ account, cutFirst }: { account: ActiveAccount; cutFirst: boolean }) {
  return (
    <View
      style={{
        flexShrink: cutFirst ? 1 : 0,
        maxWidth: '100%',
        borderRadius: 5,
        paddingHorizontal: 5,
        backgroundColor: c.selected,
      }}
    >
      <Text
        numberOfLines={1}
        style={{ color: c.onSelected, fontSize: 11, lineHeight: 15, fontWeight: '600' }}
      >
        {account.name}
      </Text>
    </View>
  );
}

function SuggestionCard({
  suggestion,
  currency,
  incoming,
  height,
  onSelect,
}: {
  suggestion: ShownSuggestion;
  currency: string;
  incoming: boolean;
  height: number;
  onSelect: (suggestion: AmountSuggestion) => void;
}) {
  const { title, detail, label, pillLine } = cardText(suggestion, currency, incoming);
  const { switchTo } = suggestion;
  const pill = (line: typeof pillLine) =>
    switchTo && pillLine === line && <AccountPill account={switchTo} cutFirst={line === 'title'} />;
  const detailPill = pill('detail');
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
      <View style={cardLine}>
        <Text
          numberOfLines={1}
          style={{
            flexShrink: pillLine === 'title' ? 0 : 1,
            color: style.titleColor,
            fontSize: 13,
            lineHeight: 17,
            fontWeight: style.titleWeight,
            fontVariant: ['tabular-nums'],
          }}
        >
          {title}
        </Text>
        {pill('title')}
      </View>
      {(detailPill || !!detail) && (
        <View style={cardLine}>
          {detailPill}
          {!!detail && (
            <Text
              numberOfLines={1}
              style={{
                flexShrink: 1,
                color: c.muted,
                fontSize: 12,
                lineHeight: 15,
              }}
            >
              {detail}
            </Text>
          )}
        </View>
      )}
    </Pressable>
  );
}
