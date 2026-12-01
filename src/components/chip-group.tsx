import {
  Children,
  createContext,
  isValidElement,
  useCallback,
  useContext,
  useState,
  type ReactNode,
} from 'react';
import { StyleSheet, View, type LayoutChangeEvent, type PressableProps } from 'react-native';
import Animated, { LinearTransition, ReduceMotion } from 'react-native-reanimated';
import { keepSelectedVisible } from '@/lib/chip-order';

const layoutTransition = LinearTransition.duration(350).reduceMotion(ReduceMotion.System);

const styles = StyleSheet.create({
  chips: { flexDirection: 'row', flexWrap: 'wrap' },
  clipped: { overflow: 'hidden' },
  item: { maxWidth: '100%' },
});

export type ChipAccessibilityProps = Pick<
  PressableProps,
  'disabled' | 'accessibilityElementsHidden' | 'importantForAccessibility'
>;

type ChipKey = string | number;

type ClipConfig = {
  rows: number;
  defaultRowHeight: number;
  reserveHeight?: boolean;
  selectedId?: ChipKey;
};

type ChipGroupContextValue = {
  gap: number;
  clip: ClipConfig | undefined;
  maxHeight: number | undefined;
  containerWidth: number | undefined;
  columns: number | undefined;
  itemWidth: number | undefined;
  disabled: boolean;
  layout: typeof layoutTransition | undefined;
  widths: ReadonlyMap<ChipKey, number>;
  isClipped: (id: ChipKey) => boolean;
  onContainerLayout: (event: LayoutChangeEvent) => void;
  onItemLayout: (id: ChipKey, event: LayoutChangeEvent) => void;
  removeItem: (id: ChipKey) => void;
};

const ChipGroupContext = createContext<ChipGroupContextValue | null>(null);

function useChipGroupContext(): ChipGroupContextValue {
  const ctx = useContext(ChipGroupContext);
  if (!ctx) {
    throw new Error('ChipGroup subcomponents must be used inside <ChipGroup>.');
  }
  return ctx;
}

type RootProps = {
  clip?: ClipConfig;
  columns?: number;
  gap: number;
  disabled?: boolean;
  children: ReactNode;
};

function ChipGroupRoot({ clip, columns, gap, disabled = false, children }: RootProps) {
  const [hasLaidOut, setHasLaidOut] = useState(false);
  const [measuredRowHeight, setMeasuredRowHeight] = useState<number>();
  const [containerWidth, setContainerWidth] = useState<number>();
  const [positions, setPositions] = useState<Map<ChipKey, number>>(() => new Map());
  const [widths, setWidths] = useState<Map<ChipKey, number>>(() => new Map());

  const rowHeight = measuredRowHeight ?? clip?.defaultRowHeight;
  const maxHeight =
    clip !== undefined && rowHeight !== undefined
      ? clip.rows * rowHeight + (clip.rows - 1) * gap
      : undefined;
  const itemWidth =
    columns !== undefined && containerWidth !== undefined && containerWidth > 0
      ? (containerWidth - gap * (columns - 1)) / columns
      : undefined;
  const layout = hasLaidOut ? layoutTransition : undefined;

  const trackWidth = columns !== undefined || clip !== undefined;
  const onContainerLayout = useCallback(
    (event: LayoutChangeEvent) => {
      if (!hasLaidOut) setHasLaidOut(true);
      if (trackWidth) {
        const width = event.nativeEvent.layout.width;
        if (width > 0) {
          setContainerWidth((current) => (current === width ? current : width));
        }
      }
    },
    [hasLaidOut, trackWidth],
  );

  const clipEnabled = clip !== undefined;
  const onItemLayout = useCallback(
    (id: ChipKey, event: LayoutChangeEvent) => {
      if (!clipEnabled) return;
      const { y, width, height } = event.nativeEvent.layout;
      if (height > 0) {
        setMeasuredRowHeight((current) => (current === height ? current : height));
      }
      setPositions((current) => {
        if (current.get(id) === y) return current;
        const next = new Map(current);
        next.set(id, y);
        return next;
      });
      setWidths((current) => {
        if (current.get(id) === width) return current;
        const next = new Map(current);
        next.set(id, width);
        return next;
      });
    },
    [clipEnabled],
  );

  const removeItem = useCallback((id: ChipKey) => {
    setPositions((current) => {
      if (!current.has(id)) return current;
      const next = new Map(current);
      next.delete(id);
      return next;
    });
    setWidths((current) => {
      if (!current.has(id)) return current;
      const next = new Map(current);
      next.delete(id);
      return next;
    });
  }, []);

  const isClipped = useCallback(
    (id: ChipKey) => {
      if (maxHeight === undefined) return false;
      const y = positions.get(id);
      return y !== undefined && y >= maxHeight;
    },
    [maxHeight, positions],
  );

  const value: ChipGroupContextValue = {
    gap,
    clip,
    maxHeight,
    containerWidth,
    columns,
    itemWidth,
    disabled,
    layout,
    widths,
    isClipped,
    onContainerLayout,
    onItemLayout,
    removeItem,
  };

  return (
    <ChipGroupContext.Provider value={value}>
      <View
        style={
          clip?.reserveHeight && maxHeight !== undefined ? { minHeight: maxHeight } : undefined
        }
      >
        {children}
      </View>
    </ChipGroupContext.Provider>
  );
}

function orderChildrenWithSelectedShown(
  children: ReactNode,
  clip: ClipConfig | undefined,
  containerWidth: number | undefined,
  gap: number,
  widths: ReadonlyMap<ChipKey, number>,
): ReactNode {
  if (!clip || clip.selectedId === undefined || containerWidth === undefined) return children;
  const list = Children.toArray(children);
  const byId = new Map<ChipKey, ReactNode>();
  const ids: ChipKey[] = [];
  for (const child of list) {
    if (!isValidElement<{ id?: ChipKey }>(child) || child.props.id === undefined) return children;
    ids.push(child.props.id);
    byId.set(child.props.id, child);
  }
  const ordered = keepSelectedVisible(ids, clip.selectedId, widths, {
    rowWidth: containerWidth,
    gap,
    rows: clip.rows,
  });
  return ordered.map((id) => byId.get(id));
}

function ChipGroupList({ testID, children }: { testID?: string; children: ReactNode }) {
  const { gap, clip, maxHeight, containerWidth, layout, widths, onContainerLayout } =
    useChipGroupContext();
  const ordered = orderChildrenWithSelectedShown(children, clip, containerWidth, gap, widths);
  return (
    <Animated.View
      testID={testID}
      layout={layout}
      onLayout={onContainerLayout}
      style={[
        styles.chips,
        { gap },
        maxHeight !== undefined && styles.clipped,
        maxHeight !== undefined && { maxHeight },
      ]}
    >
      {ordered}
    </Animated.View>
  );
}

function ChipGroupItem({
  id,
  testID,
  children,
}: {
  id: ChipKey;
  testID?: string;
  children: ReactNode | ((accessibilityProps: ChipAccessibilityProps) => ReactNode);
}) {
  const { columns, itemWidth, disabled, layout, isClipped, onItemLayout, removeItem } =
    useChipGroupContext();

  const ref = useCallback(() => () => removeItem(id), [id, removeItem]);

  const clipped = isClipped(id);
  const accessibilityProps: ChipAccessibilityProps = {
    accessibilityElementsHidden: clipped,
    importantForAccessibility: clipped ? 'no-hide-descendants' : 'auto',
    disabled: disabled || clipped,
  };

  let itemStyle: { width: number } | { flexBasis: `${number}%` } | typeof styles.item = styles.item;
  if (itemWidth !== undefined) {
    itemStyle = { width: itemWidth };
  } else if (columns !== undefined) {
    itemStyle = { flexBasis: `${Math.floor(100 / columns) - 2}%` };
  }

  return (
    <Animated.View
      ref={ref}
      testID={testID}
      layout={layout}
      style={itemStyle}
      onLayout={(event) => onItemLayout(id, event)}
    >
      {typeof children === 'function' ? children(accessibilityProps) : children}
    </Animated.View>
  );
}

function ChipGroupFooter({ children }: { children: ReactNode }) {
  const { layout } = useChipGroupContext();
  return <Animated.View layout={layout}>{children}</Animated.View>;
}

export const ChipGroup = Object.assign(ChipGroupRoot, {
  List: ChipGroupList,
  Item: ChipGroupItem,
  Footer: ChipGroupFooter,
});
