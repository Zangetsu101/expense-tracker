import { useState } from 'react';
import { Pressable, Text, View } from 'react-native';
import { StepButton } from '@/components/step-button';
import {
  dayParts,
  inRange,
  monthEndDay,
  monthIndex,
  monthNames,
  weekdayName,
  weekStart,
  type DayRange,
} from '@/lib/periods';
import { theme } from '@/theme';

const c = theme.colors;
const cellHeight = 40;

const stepStyle = {
  height: 44,
  borderWidth: 1,
  borderColor: c.line,
  borderRadius: theme.radius.control,
  backgroundColor: 'transparent',
} as const;

function DayCell({
  day,
  selected,
  isToday,
  disabled,
  onPress,
}: {
  day: number;
  selected: boolean;
  isToday: boolean;
  disabled: boolean;
  onPress: () => void;
}) {
  const { date, month, year } = dayParts(day);
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={`${date} ${monthNames[month]} ${year}`}
      accessibilityState={{ selected, disabled }}
      disabled={disabled}
      onPress={onPress}
      style={{
        height: cellHeight,
        flex: 1,
        alignItems: 'center',
        justifyContent: 'center',
        borderRadius: cellHeight / 2,
        borderWidth: isToday ? 1 : 0,
        borderColor: c.accent,
        backgroundColor: selected ? c.selected : 'transparent',
        opacity: disabled && !selected ? 0.3 : 1,
      }}
    >
      <Text
        style={{
          color: selected ? c.onSelected : c.text,
          fontWeight: selected ? '700' : '400',
          fontVariant: ['tabular-nums'],
        }}
      >
        {date}
      </Text>
    </Pressable>
  );
}

export function MonthCalendar({
  selected,
  range,
  today,
  disabled,
  onSelect,
}: {
  selected: number;
  range: DayRange;
  today: number;
  disabled: boolean;
  onSelect: (day: number) => void;
}) {
  const [month, setMonth] = useState(() => monthIndex(selected));
  const first = monthEndDay(month - 1) + 1;
  const last = monthEndDay(month);
  const firstCell = weekStart(first);
  const weekCount = Math.ceil((last - firstCell + 1) / 7);
  const weeks = Array.from({ length: weekCount }, (_, week) =>
    Array.from({ length: 7 }, (_, index) => firstCell + week * 7 + index),
  );
  return (
    <View style={{ gap: 8 }}>
      <View style={{ flexDirection: 'row', alignItems: 'center' }}>
        <StepButton
          label="Previous month"
          text="‹"
          disabled={disabled || first <= range.start}
          onPress={() => setMonth(month - 1)}
          style={stepStyle}
        />
        <Text
          accessibilityLiveRegion="polite"
          style={{ flex: 1, color: c.text, fontWeight: '600', textAlign: 'center' }}
        >
          {monthNames[dayParts(first).month]} {dayParts(first).year}
        </Text>
        <StepButton
          label="Next month"
          text="›"
          disabled={disabled || last >= range.end - 1}
          onPress={() => setMonth(month + 1)}
          style={stepStyle}
        />
      </View>
      <View>
        <View style={{ flexDirection: 'row' }}>
          {weeks[0].map((day) => (
            <Text key={day} style={{ flex: 1, color: c.muted, fontSize: 12, textAlign: 'center' }}>
              {weekdayName(day)[0]}
            </Text>
          ))}
        </View>
        {weeks.map((days) => (
          <View key={days[0]} style={{ flexDirection: 'row' }}>
            {days.map((day) =>
              monthIndex(day) === month ? (
                <DayCell
                  key={day}
                  day={day}
                  selected={day === selected}
                  isToday={day === today}
                  disabled={disabled || !inRange(day, range)}
                  onPress={() => onSelect(day)}
                />
              ) : (
                <View key={day} style={{ flex: 1 }} />
              ),
            )}
          </View>
        ))}
      </View>
    </View>
  );
}
