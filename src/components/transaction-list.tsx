import type { ComponentProps, ReactNode, Ref } from 'react';
import {
  ActivityIndicator,
  Pressable,
  SectionList,
  Text,
  TextInput,
  View,
  type SectionListProps,
} from 'react-native';
import Animated, {
  FadeIn,
  FadeInDown,
  FadeOutUp,
  LinearTransition,
  ReduceMotion,
  SlideInRight,
  useReducedMotion,
} from 'react-native-reanimated';
import { SymbolView } from 'expo-symbols';
import { Skeleton } from '@/components/loading';
import {
  DayHeader,
  PeriodDivider,
  TransactionRow,
  listGutter,
  type SlidePhase,
} from '@/components/transaction-row';
import type { ListItem, ListSection, RowScope } from '@/lib/transaction-list';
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
  /** The list on screen is not the requested list. */
  stale: boolean;
  /** The row that slides in. Its day header slides in with it when it starts a new day. */
  slidingId?: number | null;
  phase?: (id: number) => SlidePhase | undefined;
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
  stale,
  slidingId = null,
  phase,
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
              entering={
                slidingId !== null &&
                section.data.some((item) => item.kind === 'row' && item.row.id === slidingId)
                  ? headerEntering
                  : undefined
              }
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
              disabled={stale}
              slide={phase?.(item.row.id)}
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
        marginHorizontal: listGutter,
        marginVertical: 8,
        paddingLeft: 14,
        paddingRight: 6,
        borderRadius: 12,
        backgroundColor: 'rgba(244,201,152,0.12)',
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

/** The shape of a day of rows, while the first read runs. */
export function TransactionListSkeleton({ label }: { label: string }) {
  return (
    <View accessibilityRole="progressbar" accessibilityLabel={label}>
      <View style={{ paddingTop: 16, paddingBottom: 6, paddingHorizontal: listGutter }}>
        <Skeleton width={96} height={14} />
      </View>
      {[0, 1, 2, 3].map((key) => (
        <View
          key={key}
          style={{
            flexDirection: 'row',
            alignItems: 'center',
            gap: 12,
            minHeight: 68,
            paddingVertical: 10,
            paddingHorizontal: listGutter,
          }}
        >
          <Skeleton width={40} height={40} borderRadius={12} />
          <View style={{ flex: 1, gap: 8 }}>
            <Skeleton width="62%" height={16} />
            <Skeleton width="44%" height={12} />
          </View>
          <Skeleton width={68} height={16} />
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
        </View>
      ))}
    </View>
  );
}

/**
 * A rounded search field. Clear empties it. The icon at the end opens more filters, with a
 * badge that counts the filters in use.
 */
export function SearchField({
  value,
  placeholder,
  label = placeholder,
  filterLabel = 'More filters',
  filterCount = 0,
  onChange,
  onOpenFilters,
}: {
  value: string;
  placeholder: string;
  label?: string;
  filterLabel?: string;
  filterCount?: number;
  onChange: (text: string) => void;
  onOpenFilters: () => void;
}) {
  const filtered = filterCount > 0;
  return (
    <View
      style={{
        minHeight: 48,
        borderRadius: 24,
        backgroundColor: colors.surface,
        paddingLeft: 16,
        flexDirection: 'row',
        alignItems: 'center',
        gap: 10,
      }}
    >
      <SymbolView
        name={{ ios: 'magnifyingglass', android: 'search' }}
        size={20}
        tintColor={colors.muted}
      />
      <TextInput
        accessibilityRole="search"
        accessibilityLabel={label}
        placeholder={placeholder}
        placeholderTextColor={colors.muted}
        value={value}
        onChangeText={onChange}
        returnKeyType="search"
        autoCorrect={false}
        style={{ flex: 1, minWidth: 0, color: colors.text, fontSize: 15, paddingVertical: 12 }}
      />
      {value !== '' && (
        <Pressable
          accessibilityRole="button"
          accessibilityLabel="Clear search"
          onPress={() => onChange('')}
          style={{ width: 40, minHeight: 48, alignItems: 'center', justifyContent: 'center' }}
        >
          <SymbolView
            name={{ ios: 'xmark.circle.fill', android: 'close' }}
            size={18}
            tintColor={colors.muted}
          />
        </Pressable>
      )}
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={filtered ? `${filterLabel}, ${filterCount} in use` : filterLabel}
        onPress={onOpenFilters}
        style={{ width: 48, minHeight: 48, alignItems: 'center', justifyContent: 'center' }}
      >
        <View
          style={{
            width: 36,
            height: 36,
            borderRadius: 18,
            alignItems: 'center',
            justifyContent: 'center',
            backgroundColor: filtered ? 'rgba(82,118,108,0.35)' : undefined,
          }}
        >
          <SymbolView
            name={{ ios: 'line.3.horizontal.decrease', android: 'filter_list' }}
            size={20}
            tintColor={filtered ? colors.accent : colors.muted}
          />
          {filtered && (
            <View
              style={{
                position: 'absolute',
                top: -2,
                right: -2,
                minWidth: 17,
                height: 17,
                borderRadius: 9,
                paddingHorizontal: 4,
                backgroundColor: colors.accent,
                alignItems: 'center',
                justifyContent: 'center',
              }}
            >
              <Text style={{ color: colors.background, fontSize: 11, fontWeight: '800' }}>
                {filterCount}
              </Text>
            </View>
          )}
        </View>
      </Pressable>
    </View>
  );
}
