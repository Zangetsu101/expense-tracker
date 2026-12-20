import type { ReactNode } from 'react';
import { Text, View } from 'react-native';
import { Skeleton } from '@/components/loading';
import { needsText, type PeriodKind } from '@/lib/usual-spending';
import { theme } from '@/theme';
import { c, Card, Heading, Note } from './view.tsx';

/** An axis label in thousands, such as "14k". */
export const thousands = (minor: number) => `${Math.round(minor / 100000)}k`;

export function Headline({
  label,
  head,
  color,
  note,
}: {
  label: string;
  head: ReactNode;
  color: string;
  note?: string;
}) {
  return (
    <View style={{ gap: theme.spacing.xs }}>
      <Text style={{ color: c.muted, fontSize: theme.type.detail }}>{label}</Text>
      <Text style={{ color, fontSize: 26, fontWeight: '700', fontVariant: ['tabular-nums'] }}>
        {head}
      </Text>
      {note && <Note>{note}</Note>}
    </View>
  );
}

export function NotEnough({
  what,
  kind,
  needed,
}: {
  what: string;
  kind: PeriodKind;
  needed: number;
}) {
  return (
    <Card>
      <Heading>Not enough history</Heading>
      <Note>
        {what} compares with your usual amount. It needs 3 full {kind}s with Expenses in this
        Currency. {needsText(kind, needed)}.
      </Note>
    </Card>
  );
}

export function Line({
  label,
  value,
  strong = false,
  color = c.text,
}: {
  label: string;
  value: string;
  strong?: boolean;
  color?: string;
}) {
  return (
    <View
      accessible
      accessibilityLabel={`${label}, ${value}`}
      style={{ flexDirection: 'row', justifyContent: 'space-between', gap: theme.spacing.sm }}
    >
      <Text style={{ color: c.text, flex: 1, fontWeight: strong ? '700' : '400' }}>{label}</Text>
      <Text style={{ color, fontVariant: ['tabular-nums'], fontWeight: strong ? '700' : '400' }}>
        {value}
      </Text>
    </View>
  );
}

export function PageSkeleton() {
  return (
    <View
      accessible
      accessibilityRole="progressbar"
      accessibilityLabel="Loading"
      style={{ gap: theme.spacing.md }}
    >
      <Skeleton width="45%" height={14} />
      <Skeleton width="70%" height={28} />
      <Skeleton width="100%" height={160} />
    </View>
  );
}
