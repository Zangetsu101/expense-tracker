import { useLayoutEffect, useRef, useState, useSyncExternalStore, type ComponentRef } from 'react';
import {
  StyleSheet,
  Text,
  View,
  type LayoutChangeEvent,
  type StyleProp,
  type TextStyle,
} from 'react-native';
import { readElementWidth } from './native-rect';

type ViewInstance = ComponentRef<typeof View>;
type TextInstance = ComponentRef<typeof Text>;

let cachedTextWidths: ReadonlyMap<string, number> = new Map();
const listeners = new Set<() => void>();

function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

function getSnapshot(): ReadonlyMap<string, number> {
  return cachedTextWidths;
}

const styles = StyleSheet.create({
  probeContainer: {
    position: 'absolute',
    left: 0,
    top: 0,
    width: 10000,
    opacity: 0,
    alignItems: 'flex-start',
  },
});

export function textWidthKey(fontScale: number, label: string) {
  return `${fontScale}|${label}`;
}

export function useCachedTextWidths(): ReadonlyMap<string, number> {
  return useSyncExternalStore(subscribe, getSnapshot, getSnapshot);
}

export function useContainerWidth() {
  const containerRef = useRef<ViewInstance | null>(null);
  const [width, setWidth] = useState<number>();

  useLayoutEffect(() => {
    const measured = readElementWidth(containerRef.current);
    if (measured !== undefined && measured > 0) {
      setWidth((current) => (current === measured ? current : measured));
    }
  }, []);

  const onLayout = (event: LayoutChangeEvent) => {
    const measured = event.nativeEvent.layout.width;
    if (measured > 0) {
      setWidth((current) => (current === measured ? current : measured));
    }
  };

  return { containerRef, onLayout, width };
}

export function TextWidthProbe({
  labels,
  fontScale,
  textStyle,
}: {
  labels: readonly string[];
  fontScale: number;
  textStyle: StyleProp<TextStyle>;
}) {
  const nodesRef = useRef<Map<string, TextInstance>>(new Map());

  useLayoutEffect(() => {
    if (labels.length === 0) return;
    let next: Map<string, number> | null = null;
    for (const label of labels) {
      const measured = readElementWidth(nodesRef.current.get(label) ?? null);
      if (measured !== undefined && measured > 0) {
        const key = textWidthKey(fontScale, label);
        const rounded = Math.ceil(measured);
        if (cachedTextWidths.get(key) !== rounded) {
          next ??= new Map(cachedTextWidths);
          next.set(key, rounded);
        }
      }
    }
    if (next) {
      cachedTextWidths = next;
      for (const listener of listeners) {
        listener();
      }
    }
  }, [labels, fontScale]);

  if (labels.length === 0) return null;

  return (
    <View
      pointerEvents="none"
      accessibilityElementsHidden
      importantForAccessibility="no-hide-descendants"
      style={styles.probeContainer}
    >
      {labels.map((label) => (
        <Text
          key={label}
          ref={(node) => {
            if (node) nodesRef.current.set(label, node);
            else nodesRef.current.delete(label);
          }}
          numberOfLines={1}
          style={textStyle}
        >
          {label}
        </Text>
      ))}
    </View>
  );
}
