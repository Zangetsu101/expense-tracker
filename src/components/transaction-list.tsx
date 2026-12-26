import type { ComponentProps, ReactNode, Ref } from 'react';
import {
  ActivityIndicator,
  Pressable,
  SectionList,
  Text,
  View,
  type SectionListProps,
} from 'react-native';
import Animated, {
  FadeIn,
  LinearTransition,
  ReduceMotion,
  SlideInRight,
  useReducedMotion,
} from 'react-native-reanimated';
// React Native does not export this component from its root.
import ScrollViewStickyHeader from 'react-native/Libraries/Components/ScrollView/ScrollViewStickyHeader';
import { Skeleton } from '@/components/loading';
import {
  DayHeader,
  Hairline,
  PeriodDivider,
  TransactionRow,
  listGutter,
  rowFrame,
  type SlidePhase,
} from '@/components/transaction-row';
import { rowIndex, type ListItem, type ListSection, type RowScope } from '@/lib/transaction-list';
import { theme } from '@/theme';

const colors = theme.colors;
const dimDelayMs = 50;
const dimDurationMs = 1000;
/** A row counts as in view when half of it shows, so that a slide does not start at its edge. */
const viewabilityConfig = { itemVisiblePercentThreshold: 50 };
const rowMove = LinearTransition.duration(200).reduceMotion(ReduceMotion.System);
const headerSlideIn = SlideInRight.duration(250);
const headerFadeIn = FadeIn.duration(250);

function MovingCell({
  onLayout,
  style,
  children,
}: ComponentProps<NonNullable<SectionListProps<ListItem>['CellRendererComponent']>>) {
  return (
    <Animated.View layout={rowMove} onLayout={onLayout} style={style}>
      {children}
    </Animated.View>
  );
}

const AnimatedStickyHeader = Animated.createAnimatedComponent(ScrollViewStickyHeader);

/**
 * The list puts each day header in a wrapper that sticks. The wrapper changes its place, not
 * the cell in it, so the wrapper must move in step with the rows.
 */
function MovingStickyHeader(props: ComponentProps<typeof ScrollViewStickyHeader>) {
  return <AnimatedStickyHeader layout={rowMove} {...props} />;
}

/** Dims a list that is not the requested list, and hides it from touch and accessibility. */
function StaleContent({
  stale,
  reduceMotion,
  children,
}: {
  stale: boolean;
  reduceMotion: boolean;
  children: ReactNode;
}) {
  return (
    <Animated.View
      style={{
        opacity: stale ? 0.4 : 1,
        transitionProperty: 'opacity',
        transitionDelay: stale ? dimDelayMs : 0,
        transitionDuration: stale && !reduceMotion ? dimDurationMs : 0,
      }}
      pointerEvents={stale ? 'none' : 'auto'}
      accessibilityElementsHidden={stale}
      importantForAccessibility={stale ? 'no-hide-descendants' : 'auto'}
    >
      {children}
    </Animated.View>
  );
}

const isTransfer = (item: ListItem | undefined) =>
  item?.kind === 'row' && item.row.type === 'TRANSFER';

type TransactionListProps = Omit<
  SectionListProps<ListItem, ListSection>,
  'renderItem' | 'renderSectionHeader' | 'keyExtractor' | 'ListHeaderComponent'
> & {
  ref?: Ref<SectionList<ListItem, ListSection>>;
  /** Stays usable while the list is stale. */
  header: ReactNode;
  footer: ReactNode;
  scope: RowScope;
  now: Date;
  /** The search text to mark in the rows. */
  query: string;
  /** The name of the tag that filters the list. */
  filterTag?: string;
  /** The list on screen is not the requested list. */
  stale: boolean;
  /** The row that slides in. Its day header slides in with it when it starts a new day. */
  slide?: {
    id: number;
    phase: SlidePhase;
    onReady: () => void;
  };
  onOpen: (id: number) => void;
};

/** A list of Transactions under sticky day headers. Home and the Transactions screen share it. */
export function TransactionList({
  ref,
  header,
  footer,
  scope,
  now,
  query,
  filterTag,
  stale,
  slide,
  onOpen,
  ...props
}: TransactionListProps) {
  const reduceMotion = useReducedMotion();
  const headerEntering = reduceMotion ? headerFadeIn : headerSlideIn;
  return (
    <SectionList
      stickySectionHeadersEnabled
      contentInsetAdjustmentBehavior="automatic"
      contentContainerStyle={{ paddingBottom: 100 }}
      CellRendererComponent={MovingCell}
      StickyHeaderComponent={MovingStickyHeader}
      viewabilityConfig={viewabilityConfig}
      {...props}
      ref={ref}
      keyExtractor={(item, index) =>
        item.kind === 'row' ? String(item.row.id) : `${item.kind}${index}`
      }
      ListHeaderComponent={<View style={{ gap: 8 }}>{header}</View>}
      ListFooterComponent={
        <StaleContent stale={stale} reduceMotion={reduceMotion}>
          {footer}
        </StaleContent>
      }
      renderSectionHeader={({ section }) =>
        section.date === null ? null : (
          <StaleContent stale={stale} reduceMotion={reduceMotion}>
            <DayHeader
              date={section.date}
              totals={section.totals}
              now={now}
              entering={slide && rowIndex(section, slide.id) !== -1 ? headerEntering : undefined}
            />
          </StaleContent>
        )
      }
      renderItem={({ item, index, section }) => {
        let content: ReactNode;
        if (item.kind === 'row')
          content = (
            <TransactionRow
              row={item.row}
              scope={scope}
              query={query}
              filterTag={filterTag}
              disabled={stale}
              slide={item.row.id === slide?.id ? slide.phase : undefined}
              onLayout={item.row.id === slide?.id ? slide.onReady : undefined}
              hairline={!isTransfer(item) && !isTransfer(section.data[index + 1])}
              onPress={() => onOpen(item.row.id)}
            />
          );
        else if (item.kind === 'divider')
          content = <PeriodDivider label={item.label} totals={item.totals} />;
        else content = <ListMessage text={item.text} />;
        return (
          <StaleContent stale={stale} reduceMotion={reduceMotion}>
            {content}
          </StaleContent>
        );
      }}
    />
  );
}

export function ListMessage({ text }: { text: string }) {
  return (
    <Text style={{ color: colors.muted, paddingVertical: 16, paddingHorizontal: listGutter }}>
      {text}
    </Text>
  );
}

function PillButton({
  label,
  primary = false,
  onPress,
}: {
  label: string;
  primary?: boolean;
  onPress: () => void;
}) {
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={label}
      onPress={onPress}
      style={({ pressed }) => ({
        minHeight: 44,
        paddingHorizontal: 18,
        borderRadius: 22,
        borderWidth: primary ? 0 : 1,
        borderColor: colors.line,
        backgroundColor: primary ? colors.accent : undefined,
        justifyContent: 'center',
        opacity: pressed ? 0.6 : 1,
      })}
    >
      <Text style={{ color: primary ? colors.background : colors.accent, fontWeight: '700' }}>
        {label}
      </Text>
    </Pressable>
  );
}

/**
 * The end of the list or of the search results. While the next part loads, the
 * button becomes a spinner in its place. A failed load offers Retry.
 */
export function ListEnd({
  text,
  action,
  loading,
  failed,
  onAction,
}: {
  text: string;
  /** The label of the button, or `null` when there is nothing more to load. */
  action: string | null;
  loading: boolean;
  /** The text of the error after a failed load. */
  failed: string | null;
  onAction: () => void;
}) {
  let control: ReactNode = action && <PillButton label={action} onPress={onAction} />;
  if (loading)
    control = (
      <ActivityIndicator
        accessibilityLabel="Loading"
        color={colors.accent}
        style={{ minHeight: 44 }}
      />
    );
  else if (failed)
    control = (
      <>
        <Text accessibilityRole="alert" style={{ color: colors.warning }}>
          {failed}
        </Text>
        <PillButton label="Retry" onPress={onAction} />
      </>
    );
  return (
    <View style={{ alignItems: 'center', gap: 10, paddingVertical: 24, paddingHorizontal: 20 }}>
      <Text style={{ color: colors.muted, textAlign: 'center' }}>{text}</Text>
      {control}
    </View>
  );
}

/** Shows when a list has no rows, with one action that helps. */
export function EmptyState({
  title,
  body,
  action,
}: {
  title: string;
  body: string | null;
  action: { label: string; primary: boolean; onPress: () => void } | null;
}) {
  return (
    <View style={{ alignItems: 'center', gap: 8, paddingTop: 28, paddingHorizontal: 32 }}>
      <Text style={{ color: colors.text, fontSize: 16, fontWeight: '700', textAlign: 'center' }}>
        {title}
      </Text>
      {body && (
        <Text style={{ color: colors.muted, textAlign: 'center', lineHeight: 20 }}>{body}</Text>
      )}
      {action && (
        <View style={{ marginTop: 6 }}>
          <PillButton label={action.label} primary={action.primary} onPress={action.onPress} />
        </View>
      )}
    </View>
  );
}

/** The first read of a list failed. */
export function ListError({ message, retry }: { message: string; retry: () => void }) {
  return (
    <View
      style={{
        minHeight: 160,
        alignItems: 'center',
        justifyContent: 'center',
        gap: 12,
        paddingHorizontal: listGutter,
      }}
    >
      <Text accessibilityRole="alert" style={{ color: colors.muted, textAlign: 'center' }}>
        {message}
      </Text>
      <PillButton label="Retry" onPress={retry} />
    </View>
  );
}

/** The shape of a day of rows, while the first read runs. */
export function TransactionListSkeleton({ label }: { label: string }) {
  return (
    <View accessible accessibilityRole="progressbar" accessibilityLabel={label}>
      <View style={{ paddingTop: 16, paddingBottom: 6, paddingHorizontal: listGutter }}>
        <Skeleton width={96} height={14} />
      </View>
      {[0, 1, 2, 3].map((key) => (
        <View key={key} style={rowFrame}>
          <Skeleton width={40} height={40} borderRadius={12} />
          <View style={{ flex: 1, gap: 8 }}>
            <Skeleton width="62%" height={16} />
            <Skeleton width="44%" height={12} />
          </View>
          <Skeleton width={68} height={16} />
          <Hairline />
        </View>
      ))}
    </View>
  );
}
