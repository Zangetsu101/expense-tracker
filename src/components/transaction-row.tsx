import { useEffect, useRef, type ComponentProps, type ReactNode } from 'react';
import { Pressable, Text, View, useWindowDimensions } from 'react-native';
import Animated, {
  Easing,
  useAnimatedStyle,
  useReducedMotion,
  useSharedValue,
  withDelay,
  withTiming,
} from 'react-native-reanimated';
import Svg, { Path } from 'react-native-svg';
import {
  dayLabel,
  markMatches,
  rowTags,
  rowView,
  searchText,
  type ListRow,
  type RowIcon,
  type RowScope,
  type RowView,
  type TotalPart,
} from '@/lib/transaction-list';
import { theme } from '@/theme';

const colors = theme.colors;
/** The space between the edge of the screen and the content of a row or a header. */
export const listGutter = 20;
const toneColor = { normal: colors.text, income: colors.accent, muted: colors.muted } as const;
type Entering = ComponentProps<typeof Animated.View>['entering'];
/**
 * How a saved row moves. It is `hidden` until it is in view and its screen has focus. `enter`
 * slides it in, also when it mounts in this phase. After that it is `done`.
 */
export type SlidePhase = 'hidden' | 'enter' | 'done';

/** Text with each match of `query` tinted. */
function Marked({
  text,
  query,
  lines,
  style,
}: {
  text: string;
  query: string;
  lines: number;
  style: ComponentProps<typeof Text>['style'];
}) {
  return (
    <Text numberOfLines={lines} style={style}>
      <MatchParts text={text} query={query} />
    </Text>
  );
}

/** The text with the parts that match `query` in the match tint. Put it inside a `Text`. */
function MatchParts({ text, query }: { text: string; query: string }) {
  return markMatches(text, query).map((part, index) =>
    part.match ? (
      <Text key={index} style={{ color: colors.text, backgroundColor: colors.matchTint }}>
        {part.text}
      </Text>
    ) : (
      part.text
    ),
  );
}

const iconSize = 40;
/** A tag pill in a row is at most this wide. A longer name ends with "…". */
const tagPillWidth = 150;

/**
 * The line of tag pills under the second line of a row. The pills are labels, not buttons: a
 * tap on them opens the Transaction, as a tap on the rest of the row does.
 */
function TagLine({
  tags,
  query,
  filterTag,
}: {
  tags: string[];
  query: string;
  filterTag?: string;
}) {
  const { shown, more } = rowTags(tags, query, filterTag);
  const pill = { fontSize: 12.5, color: colors.muted } as const;
  return (
    <View style={{ flexDirection: 'row', gap: 6, overflow: 'hidden', marginTop: 2 }}>
      {shown.map((tag) => (
        <View
          key={tag}
          style={{
            maxWidth: tagPillWidth,
            flexShrink: 1,
            backgroundColor: colors.raised,
            borderRadius: 8,
            paddingHorizontal: 7,
            paddingVertical: 1,
          }}
        >
          <Text numberOfLines={1} style={pill}>
            <Text style={{ fontWeight: '600' }}>#</Text>
            <MatchParts text={tag} query={searchText(query)} />
          </Text>
        </View>
      ))}
      {more > 0 && (
        <Text style={[pill, { paddingHorizontal: 2, paddingVertical: 1 }]}>+{more}</Text>
      )}
    </View>
  );
}

/** A dashed outline marks a row that reports leave out. */
function Icon({ icon, excluded }: { icon: RowIcon; excluded: boolean }) {
  if (icon.kind === 'transfer')
    return (
      <View
        style={{
          width: iconSize,
          height: iconSize,
          borderRadius: iconSize / 2,
          borderWidth: 1.5,
          borderColor: colors.line,
          alignItems: 'center',
          justifyContent: 'center',
        }}
      >
        <Svg width={18} height={18} viewBox="0 0 18 18" accessible={false}>
          <Path
            d="M3 6h12 M12 3l3 3-3 3 M15 12H3 M6 9l-3 3 3 3"
            fill="none"
            stroke={colors.muted}
            strokeWidth={1.5}
            strokeLinecap="round"
            strokeLinejoin="round"
          />
        </Svg>
      </View>
    );
  return (
    <View
      style={{
        width: iconSize,
        height: iconSize,
        borderRadius: 12,
        backgroundColor: excluded ? 'transparent' : colors.raised,
        borderWidth: excluded ? 1.5 : 0,
        borderStyle: 'dashed',
        borderColor: colors.excludedBorder,
        alignItems: 'center',
        justifyContent: 'center',
      }}
    >
      <Text
        style={{
          color: colors.text,
          fontSize: 18,
          fontWeight: '700',
          opacity: excluded ? 0.78 : 1,
        }}
      >
        {icon.text}
      </Text>
    </View>
  );
}

/** The frame that adds the row is slow. The delay lets it finish, and lets the other rows make space. */
const slideDelay = 120;
const slideIn = { duration: 250, easing: Easing.out(Easing.cubic) };

/**
 * A hidden row keeps its place but sits beyond the right edge. After that it
 * slides in. With reduce motion on, it fades in instead.
 */
export function useSlide(phase: SlidePhase | undefined) {
  const { width } = useWindowDimensions();
  const reduceMotion = useReducedMotion();
  const away = useSharedValue(phase === 'hidden' || phase === 'enter' ? 1 : 0);
  const before = useRef<SlidePhase>(undefined);
  useEffect(() => {
    const from = before.current;
    before.current = phase;
    // The phase is `hidden` again when Home loses focus. A row that is shown stays shown.
    if (phase === 'hidden' && !from) away.set(1);
    if ((from === 'hidden' && phase !== 'hidden') || (!from && phase === 'enter'))
      away.set(withDelay(slideDelay, withTiming(0, slideIn)));
  }, [phase, away]);
  return useAnimatedStyle(() =>
    reduceMotion
      ? { opacity: 1 - away.get() }
      : { transform: [{ translateX: away.get() * width }] },
  );
}

/** The size and the inner space of a row. The skeleton of a row has the same frame. */
export const rowFrame = {
  flexDirection: 'row',
  alignItems: 'center',
  gap: 12,
  minHeight: 68,
  paddingVertical: 10,
  paddingHorizontal: listGutter,
} as const;

/** The line under a row, inset to the gutter. */
export function Hairline() {
  return (
    <View
      style={{
        position: 'absolute',
        left: listGutter,
        right: listGutter,
        bottom: 0,
        height: 1,
        backgroundColor: colors.line,
      }}
    />
  );
}

type RowInteraction = {
  query: string;
  disabled: boolean;
  /** The line under the row. A list leaves it out above and on a Transfer band. */
  hairline?: boolean;
  /** The name of the tag that filters the list. Its pill comes first. */
  filterTag?: string;
  onPress: () => void;
};

export function TransactionRow({
  row,
  scope,
  ...interaction
}: RowInteraction & {
  row: ListRow;
  scope: RowScope;
}) {
  return <TransactionRowLayout view={rowView(row, scope)} {...interaction} />;
}

/**
 * A row spans the full width so that its icon lines up with the icons of the other rows.
 * A Transfer is a band with a bar at its left edge.
 */
function TransactionRowLayout({
  view,
  query,
  disabled,
  hairline = true,
  filterTag,
  onPress,
  children,
}: RowInteraction & { view: RowView; children?: ReactNode }) {
  const { title, detail, owed, excluded, tags } = view;
  const transfer = view.icon.kind === 'transfer';
  return (
    <Pressable
      disabled={disabled}
      accessibilityState={{ disabled }}
      onPress={onPress}
      accessibilityRole="button"
      accessibilityLabel={[
        title,
        detail,
        view.amount,
        view.otherAmount,
        owed,
        excluded && 'Excluded',
        tags.length > 0 && `Tags: ${tags.join(', ')}`,
      ]
        .filter(Boolean)
        .join(', ')}
      style={({ pressed }) => ({
        ...rowFrame,
        backgroundColor: transfer ? colors.transferBg : undefined,
        opacity: pressed ? 0.6 : 1,
      })}
    >
      {transfer && (
        <View
          style={{
            position: 'absolute',
            left: 0,
            top: 0,
            bottom: 0,
            width: 3,
            backgroundColor: colors.transferBar,
          }}
        />
      )}
      <Icon icon={view.icon} excluded={excluded} />
      <View style={{ flex: 1, minWidth: 0, gap: 3 }}>
        <Marked
          text={title}
          query={query}
          lines={2}
          style={{ color: colors.text, fontSize: 16, fontWeight: '600' }}
        />
        {detail && <Marked text={detail} query={query} lines={1} style={{ color: colors.muted }} />}
        {tags.length > 0 && <TagLine tags={tags} query={query} filterTag={filterTag} />}
      </View>
      <View style={{ alignItems: 'flex-end', gap: 3 }}>
        <Text
          selectable={false}
          style={{
            color: toneColor[view.tone],
            fontWeight: view.tone === 'muted' ? '600' : '700',
            fontVariant: ['tabular-nums'],
          }}
        >
          {view.amount}
        </Text>
        {owed && (
          <Text style={{ color: colors.warning, fontSize: 12, fontVariant: ['tabular-nums'] }}>
            {owed}
          </Text>
        )}
        {excluded && (
          <Text style={{ color: colors.muted, fontSize: 11, fontWeight: '600' }}>Excluded</Text>
        )}
        {view.otherAmount && (
          <Text style={{ color: colors.muted, fontSize: 12.5, fontVariant: ['tabular-nums'] }}>
            {view.otherAmount}
          </Text>
        )}
      </View>
      {children}
      {hairline && <Hairline />}
    </Pressable>
  );
}

TransactionRow.Layout = TransactionRowLayout;
TransactionRow.Chevron = function TransactionRowChevron() {
  return <Text style={{ color: colors.accent }}>›</Text>;
};

function Totals({ totals }: { totals: TotalPart[] }) {
  return (
    <View
      style={{
        flexShrink: 1,
        flexDirection: 'row',
        flexWrap: 'wrap',
        justifyContent: 'flex-end',
        columnGap: 10,
      }}
    >
      {totals.map((part) => (
        <Text
          key={part.text}
          style={{ color: toneColor[part.tone], fontSize: 12, fontVariant: ['tabular-nums'] }}
        >
          {part.text}
        </Text>
      ))}
    </View>
  );
}

/**
 * The header of a day. It spans the full width and has a background, so that it covers
 * the rows while it sticks to the top.
 */
export function DayHeader({
  date,
  totals = [],
  now,
  entering,
}: {
  date: number;
  totals?: TotalPart[];
  now: Date;
  entering?: Entering;
}) {
  return (
    <Animated.View
      entering={entering}
      style={{
        flexDirection: 'row',
        justifyContent: 'space-between',
        alignItems: 'baseline',
        gap: 8,
        paddingTop: 16,
        paddingBottom: 6,
        paddingHorizontal: listGutter,
        backgroundColor: colors.background,
      }}
    >
      <Text accessibilityRole="header" style={{ color: colors.warning, fontWeight: '700' }}>
        {dayLabel(date, now)}
      </Text>
      <Totals totals={totals} />
    </Animated.View>
  );
}

/** Marks where an older period starts, with its totals. */
export function PeriodDivider({ label, totals }: { label: string; totals: TotalPart[] }) {
  return (
    <View
      style={{
        flexDirection: 'row',
        justifyContent: 'space-between',
        alignItems: 'baseline',
        gap: 8,
        marginTop: 24,
        marginHorizontal: listGutter,
        paddingTop: 12,
        borderTopWidth: 2,
        borderTopColor: colors.line,
      }}
    >
      <Text style={{ color: colors.text, fontWeight: '700' }}>{label}</Text>
      <Totals totals={totals} />
    </View>
  );
}
