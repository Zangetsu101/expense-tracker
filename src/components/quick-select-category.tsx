import { theme } from '@/theme';
import { useState } from 'react';
import { Pressable, StyleSheet, Text, TextInput, View, useWindowDimensions } from 'react-native';
import Animated, { LayoutAnimationConfig } from 'react-native-reanimated';
import { fitChips } from '@/lib/chip-order';
import type { ManagedCategory } from '@/lib/categories';
import { Skeleton } from './loading';
import { chipEntering, chipExiting, chipLayoutTransition } from './motion';
import { TextWidthProbe, textWidthKey, useCachedTextWidths, useContainerWidth } from './text-width';

const ink = '#f2f4f0';
const muted = '#aab9b7';
const panel = '#1d2a30';
const chipGap = 8;
const chipRadius = 12;
const chipRows = 3;
const chipHorizontalPadding = 26;
const probeBatchSize = 16;

const styles = StyleSheet.create({
  section: { gap: 10 },
  selection: { color: ink },
  chips: { overflow: 'hidden', flexDirection: 'row', flexWrap: 'wrap', gap: chipGap },
  chipItem: { maxWidth: '100%' },
  chipText: { color: ink, lineHeight: 20 },
});

function chipRowHeight(fontScale: number) {
  return 20 + 20 * fontScale;
}

function maxChipsHeight(fontScale: number) {
  const rowHeight = chipRowHeight(fontScale);
  return chipRows * rowHeight + (chipRows - 1) * chipGap;
}

export function CategoryChoicesSkeleton() {
  const { fontScale } = useWindowDimensions();
  const chipHeight = chipRowHeight(fontScale);
  const maxHeight = maxChipsHeight(fontScale);
  return (
    <View style={styles.section}>
      <Text style={styles.selection}>Selected: None</Text>
      <CategorySearchInput disabled />
      <View style={[styles.chips, { height: maxHeight }]}>
        {(['26%', '31%', '27%', '38%', '22%', '25%', '23%', '32%', '28%'] as const).map(
          (width, index) => (
            <Skeleton key={index} width={width} height={chipHeight} borderRadius={chipRadius} />
          ),
        )}
      </View>
    </View>
  );
}

type Props = {
  categories: ManagedCategory[];
  orderedIds?: number[];
  selectedId?: number;
  onSelect: (id: number) => void;
  disabled?: boolean;
  emptyMessage?: string;
};

function CategorySearchInput({
  value = '',
  onChangeText,
  disabled = false,
}: {
  value?: string;
  onChangeText?: (value: string) => void;
  disabled?: boolean;
}) {
  return (
    <TextInput
      accessibilityLabel="Search categories"
      accessibilityState={{ disabled }}
      editable={!disabled}
      placeholder="Search categories or parent"
      placeholderTextColor={muted}
      value={value}
      onChangeText={onChangeText}
      style={{ backgroundColor: panel, color: ink, padding: 12, borderRadius: 12 }}
    />
  );
}

function CategoryChip({
  id,
  label,
  selected,
  disabled,
  onSelect,
}: {
  id: number;
  label: string;
  selected: boolean;
  disabled: boolean;
  onSelect: (id: number) => void;
}) {
  return (
    <Animated.View
      entering={chipEntering}
      exiting={chipExiting}
      layout={chipLayoutTransition}
      style={styles.chipItem}
    >
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={label}
        accessibilityState={{ selected, disabled }}
        disabled={disabled}
        onPress={() => onSelect(id)}
        style={{
          paddingHorizontal: chipHorizontalPadding / 2,
          paddingVertical: 10,
          borderRadius: chipRadius,
          maxWidth: '100%',
          backgroundColor: selected ? theme.colors.selected : '#29343a',
        }}
      >
        <Text numberOfLines={1} style={styles.chipText}>
          {label}
        </Text>
      </Pressable>
    </Animated.View>
  );
}

function collectProbeLabels(
  candidateIds: readonly number[],
  activeId: number | undefined,
  labelsById: ReadonlyMap<number, string>,
  measuredWidths: ReadonlyMap<number, number>,
): string[] {
  if (candidateIds.length === 0) return [];
  const seen = new Set<string>();
  const labels: string[] = [];
  for (const id of candidateIds.slice(0, probeBatchSize)) {
    if (measuredWidths.has(id)) continue;
    const label = labelsById.get(id);
    if (label !== undefined && !seen.has(label)) {
      seen.add(label);
      labels.push(label);
    }
  }
  if (activeId !== undefined && !measuredWidths.has(activeId) && candidateIds.includes(activeId)) {
    const activeLabel = labelsById.get(activeId);
    if (activeLabel !== undefined && !seen.has(activeLabel)) {
      labels.push(activeLabel);
    }
  }
  return labels;
}

export function QuickSelectCategory({
  categories,
  orderedIds,
  selectedId,
  onSelect,
  disabled = false,
  emptyMessage,
}: Props) {
  const [query, setQuery] = useState('');
  const { fontScale } = useWindowDimensions();
  const cachedTextWidths = useCachedTextWidths();
  const { containerRef, onLayout, width: containerWidth } = useContainerWidth();

  const search = query.trim().toLocaleLowerCase();
  const byId = new Map(categories.map((category) => [category.id, category]));
  const path = (category: ManagedCategory) => {
    const names = [category.name];
    const seen = new Set([category.id]);
    let parent = category.parentId == null ? undefined : byId.get(category.parentId);
    while (parent && !seen.has(parent.id)) {
      names.unshift(parent.name);
      seen.add(parent.id);
      parent = parent.parentId == null ? undefined : byId.get(parent.parentId);
    }
    return names.join(' › ');
  };

  const activeId = selectedId;
  const active = activeId == null ? undefined : byId.get(activeId);
  const matches = (orderedIds ?? categories.map((category) => category.id))
    .map((id) => byId.get(id))
    .filter(
      (item): item is ManagedCategory => !!item && path(item).toLocaleLowerCase().includes(search),
    );

  const matchIds: number[] = [];
  const labelsById = new Map<number, string>();
  const chipWidths = new Map<number, number>();
  for (const category of matches) {
    const label = path(category);
    matchIds.push(category.id);
    labelsById.set(category.id, label);
    const textWidth = cachedTextWidths.get(textWidthKey(fontScale, label));
    if (textWidth !== undefined) {
      chipWidths.set(category.id, textWidth + chipHorizontalPadding);
    }
  }

  let visibleIds: number[] = [];
  let probeCandidates: readonly number[] = matchIds;
  if (containerWidth !== undefined) {
    const fit = fitChips(matchIds, activeId, chipWidths, {
      rowWidth: containerWidth,
      gap: chipGap,
      rows: chipRows,
    });
    visibleIds = fit.visible;
    probeCandidates = fit.missing;
  }

  const probeLabels = collectProbeLabels(probeCandidates, activeId, labelsById, chipWidths);
  const maxHeight = maxChipsHeight(fontScale);
  const chipsReady =
    containerWidth !== undefined && (visibleIds.length > 0 || matches.length === 0);

  return (
    <View style={styles.section}>
      <Text selectable accessibilityLiveRegion="polite" style={styles.selection}>
        Selected: {active ? path(active) : 'None'}
      </Text>
      <CategorySearchInput value={query} onChangeText={setQuery} disabled={disabled} />
      <View style={!search ? { minHeight: maxHeight } : undefined}>
        <View
          ref={containerRef}
          testID="category-chips"
          onLayout={onLayout}
          style={[styles.chips, { maxHeight }]}
        >
          <TextWidthProbe labels={probeLabels} fontScale={fontScale} textStyle={styles.chipText} />
          {chipsReady && (
            <LayoutAnimationConfig skipEntering>
              {visibleIds.map((id) => (
                <CategoryChip
                  key={id}
                  id={id}
                  label={labelsById.get(id)!}
                  selected={activeId === id}
                  disabled={disabled}
                  onSelect={onSelect}
                />
              ))}
            </LayoutAnimationConfig>
          )}
        </View>
        {matches.length === 0 && (
          <Text style={{ color: muted, padding: 12 }}>
            {(categories.length === 0 ? emptyMessage : undefined) ?? 'No matching categories'}
          </Text>
        )}
      </View>
    </View>
  );
}
