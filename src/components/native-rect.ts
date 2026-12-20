import type { ComponentRef } from 'react';
import type { Text, View } from 'react-native';

export type HostElement = ComponentRef<typeof View> | ComponentRef<typeof Text>;

export function readElementWidth(node: HostElement | null): number | undefined {
  return node?.getBoundingClientRect?.().width;
}
