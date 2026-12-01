import { useState } from 'react';
import type { LayoutChangeEvent } from 'react-native';
import { keepSelectedVisible, type ChipArea } from '@/lib/chip-order';

type ChipRows = Omit<ChipArea, 'rowWidth'> & { rowHeight: number };

export function clippedChipsHeight({ rows, rowHeight, gap }: ChipRows) {
  return rows * rowHeight + (rows - 1) * gap;
}

/**
 * Chips that wrap into `rows` rows and clip the rows after them. The hook measures the chips,
 * hides the clipped chips from accessibility, and orders the chips so that the selected chip
 * shows.
 */
export function useClippedChips({ rows, rowHeight, gap }: ChipRows) {
  const maxHeight = clippedChipsHeight({ rows, rowHeight, gap });
  const [clippedIds, setClippedIds] = useState<Set<number>>(() => new Set());
  const [widths, setWidths] = useState<ReadonlyMap<number, number>>(() => new Map());
  const [rowWidth, setRowWidth] = useState<number>();
  return {
    maxHeight,
    /** Give this to the view that wraps the chips. */
    onContainerLayout: (event: LayoutChangeEvent) => setRowWidth(event.nativeEvent.layout.width),
    onLayout: (id: number) => (event: LayoutChangeEvent) => {
      const { y, width } = event.nativeEvent.layout;
      const hidden = y >= maxHeight;
      setClippedIds((old) => {
        if (old.has(id) === hidden) return old;
        const next = new Set(old);
        if (hidden) next.add(id);
        else next.delete(id);
        return next;
      });
      setWidths((old) => (old.get(id) === width ? old : new Map(old).set(id, width)));
    },
    orderWithSelectedShown: <T extends { id: number }>(
      items: T[],
      selectedId: number | undefined,
    ) => {
      const byId = new Map(items.map((item) => [item.id, item]));
      const area = rowWidth === undefined ? undefined : { rowWidth, gap, rows };
      return keepSelectedVisible([...byId.keys()], selectedId, widths, area).map((id) =>
        byId.get(id)!,
      );
    },
    accessibilityProps: (id: number, disabled: boolean) => ({
      accessibilityElementsHidden: clippedIds.has(id),
      importantForAccessibility: clippedIds.has(id)
        ? ('no-hide-descendants' as const)
        : ('auto' as const),
      disabled: disabled || clippedIds.has(id),
    }),
  };
}
