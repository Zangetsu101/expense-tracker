import type { ReactNode } from 'react';
import { StyleSheet, Text, View, type StyleProp, type ViewStyle } from 'react-native';
import { theme } from '@/theme';

const colors = theme.colors;

const styles = StyleSheet.create({
  section: { gap: 6 },
  header: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'baseline',
    paddingHorizontal: 4,
    gap: 8,
  },
  title: { color: colors.text, fontSize: 15, fontWeight: '700' },
  meta: {
    color: colors.muted,
    fontSize: 12,
    fontWeight: '600',
    fontVariant: ['tabular-nums'],
  },
  container: {
    backgroundColor: colors.surface,
    borderRadius: 14,
    borderWidth: 1,
    borderColor: colors.line,
    overflow: 'hidden',
  },
});

export function SectionFrame({
  title,
  meta,
  metaTone = 'muted',
  contentStyle,
  children,
}: {
  title: string;
  meta?: string;
  metaTone?: 'muted' | 'warning';
  contentStyle?: StyleProp<ViewStyle>;
  children: ReactNode;
}) {
  return (
    <View style={styles.section}>
      <View style={styles.header}>
        <Text style={styles.title}>{title}</Text>
        {!!meta && (
          <Text style={[styles.meta, metaTone === 'warning' && { color: colors.warning }]}>
            {meta}
          </Text>
        )}
      </View>
      <View style={[styles.container, contentStyle]}>{children}</View>
    </View>
  );
}
