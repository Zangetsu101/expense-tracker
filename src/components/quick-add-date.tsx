import { epochDay } from '@/lib/database';
import { theme } from '@/theme';
import { useState } from 'react';
import NativeDatePicker from '@expo/ui/community/datetime-picker';
import { Pressable, Text, View } from 'react-native';

const ink = '#f2f4f0';
const muted = '#aab9b7';
const panel = '#1d2a30';
const accent = '#b8e2bd';

function day(days = 0) {
  const date = new Date();
  date.setHours(12, 0, 0, 0);
  date.setDate(date.getDate() + days);
  return date;
}
function sameDate(a: Date, b: Date) {
  return (
    a.getFullYear() === b.getFullYear() &&
    a.getMonth() === b.getMonth() &&
    a.getDate() === b.getDate()
  );
}
function Choice({
  title,
  selected,
  disabled = false,
  onPress,
}: {
  title: string;
  selected: boolean;
  disabled?: boolean;
  onPress: () => void;
}) {
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={title}
      accessibilityState={{ selected, disabled }}
      disabled={disabled}
      onPress={onPress}
      style={{
        minHeight: 48,
        paddingHorizontal: 14,
        justifyContent: 'center',
        backgroundColor: selected ? theme.colors.selected : panel,
        borderRadius: 14,
        opacity: disabled ? 0.45 : 1,
      }}
    >
      <Text style={{ color: selected ? theme.colors.onSelected : ink }}>{title}</Text>
    </Pressable>
  );
}

export function QuickAddDate({
  value: selected,
  onChange,
  disabled = false,
  minimumDate,
  maximumDate,
}: {
  value: Date;
  onChange: (date: Date) => void;
  minimumDate?: Date;
  maximumDate?: Date;
  disabled?: boolean;
}) {
  const [open, setOpen] = useState(false);
  const today = day();
  const latest = maximumDate && epochDay(maximumDate) < epochDay(today) ? maximumDate : today;
  const allowed = (date: Date) =>
    epochDay(date) <= epochDay(latest) && (!minimumDate || epochDay(date) >= epochDay(minimumDate));
  const isToday = sameDate(selected, today);
  const isYesterday = sameDate(selected, day(-1));
  const isCustomDate = !isToday && !isYesterday;
  const select = (date: Date) => {
    const local = new Date(date.getFullYear(), date.getMonth(), date.getDate(), 12);
    if (!allowed(local)) return;
    onChange(local);
    setOpen(false);
  };
  return (
    <View style={{ gap: 12 }}>
      <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}>
        <Choice
          title="Today"
          selected={isToday}
          disabled={disabled || !allowed(today)}
          onPress={() => select(today)}
        />
        <Choice
          title="Yesterday"
          selected={isYesterday}
          disabled={disabled || !allowed(day(-1))}
          onPress={() => select(day(-1))}
        />
        <Choice
          title={
            isCustomDate
              ? selected.toLocaleDateString(undefined, { dateStyle: 'medium' })
              : 'Choose date…'
          }
          selected={isCustomDate}
          disabled={disabled}
          onPress={() => {
            setOpen(true);
          }}
        />
      </View>
      {open && !disabled && (
        <View style={{ backgroundColor: panel, borderRadius: 18, padding: 12 }}>
          <Text style={{ color: muted, paddingBottom: 8 }}>Pick a past date</Text>
          <NativeDatePicker
            value={allowed(selected) ? selected : latest}
            mode="date"
            minimumDate={minimumDate}
            maximumDate={latest}
            display={process.env.EXPO_OS === 'ios' ? 'inline' : 'default'}
            presentation={process.env.EXPO_OS === 'android' ? 'dialog' : 'inline'}
            accentColor={accent}
            {...(process.env.EXPO_OS === 'ios' ? { themeVariant: 'dark' as const } : {})}
            onValueChange={(_, date) => select(date)}
            onDismiss={() => setOpen(false)}
          />
          {process.env.EXPO_OS !== 'android' && (
            <Choice title="Close date picker" selected={false} onPress={() => setOpen(false)} />
          )}
        </View>
      )}
    </View>
  );
}
