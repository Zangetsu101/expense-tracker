import type { ReactNode } from 'react';
import { SymbolView } from 'expo-symbols';
import { ActivityIndicator, Pressable, Text, View } from 'react-native';
import { Skeleton } from '@/components/loading';
import { pressableOpacity, theme } from '@/theme';
import { c, Note } from './view.tsx';

function ArrowButton({
  label,
  text,
  disabled,
  onPress,
}: {
  label: string;
  text: string;
  disabled: boolean;
  onPress: () => void;
}) {
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={label}
      accessibilityState={{ disabled }}
      disabled={disabled}
      onPress={onPress}
      style={({ pressed }) => ({
        width: theme.controlHeight,
        height: theme.controlHeight,
        alignItems: 'center',
        justifyContent: 'center',
        opacity: pressableOpacity({ disabled, pressed }, { disabled: 0.3, pressed: 0.65 }),
      })}
    >
      <Text style={{ color: c.accent, fontSize: 26 }}>{text}</Text>
    </Pressable>
  );
}

/** Arrows at the ends that move a period, such as a month. The middle part is the child. */
export function Stepper({
  unit,
  previousDisabled = false,
  nextDisabled,
  onPrevious,
  onNext,
  children,
}: {
  /** The word in the labels of the arrows, such as "month" in "Previous month". */
  unit: string;
  previousDisabled?: boolean;
  nextDisabled: boolean;
  onPrevious: () => void;
  onNext: () => void;
  children: ReactNode;
}) {
  return (
    <View style={{ flexDirection: 'row', alignItems: 'center' }}>
      <ArrowButton
        label={`Previous ${unit}`}
        text="‹"
        disabled={previousDisabled}
        onPress={onPrevious}
      />
      {children}
      <ArrowButton label={`Next ${unit}`} text="›" disabled={nextDisabled} onPress={onNext} />
    </View>
  );
}

const stepperMiddle = {
  flex: 1,
  minHeight: theme.controlHeight,
  alignItems: 'center',
  justifyContent: 'center',
} as const;

function PeriodName({ name, children }: { name: string; children?: ReactNode }) {
  return (
    <View style={{ flexDirection: 'row', alignItems: 'center', gap: 4 }}>
      <Text
        accessibilityLiveRegion="polite"
        style={{ color: c.accent, fontSize: theme.type.heading, fontWeight: '700', flexShrink: 1 }}
      >
        {name}
      </Text>
      {children}
    </View>
  );
}

/** The spinner next to a period name while the content of the period loads. */
export function PeriodSpinner() {
  return <ActivityIndicator size="small" color={c.accent} accessibilityLabel="Loading" />;
}

/** The name and the dates of a period in the middle of a Stepper. Children show after the name. */
export function PeriodTitle({
  name,
  dates,
  children,
}: {
  name: string;
  dates: string;
  children?: ReactNode;
}) {
  return (
    <View
      accessible
      accessibilityRole="header"
      accessibilityLabel={`${name}, ${dates}`}
      style={stepperMiddle}
    >
      <PeriodName name={name}>{children}</PeriodName>
      <Note>{dates}</Note>
    </View>
  );
}

/** The range name in the middle opens the range sheet. The arrows at the ends move the range. */
export function RangeHeader({
  name,
  dates,
  nextDisabled,
  onPrevious,
  onNext,
  onOpen,
}: {
  name: string;
  dates: string;
  nextDisabled: boolean;
  onPrevious: () => void;
  onNext: () => void;
  onOpen: () => void;
}) {
  return (
    <Stepper unit="range" nextDisabled={nextDisabled} onPrevious={onPrevious} onNext={onNext}>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={`Choose range, ${name}`}
        accessibilityHint={dates}
        onPress={onOpen}
        style={({ pressed }) => ({ ...stepperMiddle, opacity: pressed ? 0.65 : 1 })}
      >
        <PeriodName name={name}>
          <SymbolView
            name={{ ios: 'chevron.down', android: 'expand_more' }}
            size={20}
            tintColor={c.accent}
          />
        </PeriodName>
        <Note>{dates}</Note>
      </Pressable>
    </Stepper>
  );
}

export function RangeHeaderSkeleton() {
  return (
    <View style={{ minHeight: theme.controlHeight, alignItems: 'center', gap: theme.spacing.xs }}>
      <Skeleton width="45%" height={20} />
      <Skeleton width="35%" height={12} />
    </View>
  );
}
