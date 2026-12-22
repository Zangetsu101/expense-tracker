import { useWindowDimensions, View } from 'react-native';
import Svg, { Circle, G, Line, Path, Rect, Text as SvgText } from 'react-native-svg';
import { theme } from '@/theme';

const c = theme.colors;
export type ChartLine = { values: number[]; color: string; dashed?: boolean; thin?: boolean };

const path = (points: { x: number; y: number }[]) =>
  points.map(({ x, y }, i) => `${i ? 'L' : 'M'}${x.toFixed(1)},${y.toFixed(1)}`).join('');

/**
 * Lines on one scale. Each line has one value for each slot from the left, so a line can stop
 * before the right end. `band` is a shaded area between two lines.
 */
export function LineChart({
  width,
  height,
  slots,
  lines,
  band,
  zeroBased = false,
  axis,
  labels,
  mark,
  accessibilityLabel,
}: {
  width: number;
  height: number;
  slots: number;
  lines: ChartLine[];
  /**
   * The slot to mark with a line and a dot on the last line. With `before`, the marked point is
   * before the first slot: a dashed line marks the left edge.
   */
  mark?: number | 'before';
  band?: { low: number[]; high: number[] };
  zeroBased?: boolean;
  /** Text for the lowest, middle and highest grid lines. */
  axis?: (value: number) => string;
  /** Text under the left end and the right end. */
  labels?: [string, string];
  accessibilityLabel: string;
}) {
  const left = axis ? 40 : 0;
  const bottom = labels ? 18 : 0;
  const all = [
    ...lines.flatMap((line) => line.values),
    ...(band ? [...band.low, ...band.high] : []),
    ...(zeroBased ? [0] : []),
  ];
  const low = Math.min(...all);
  const high = Math.max(...all, low + 1);
  const x = (index: number) => left + (index / Math.max(1, slots - 1)) * (width - left - 2);
  const y = (value: number) => 4 + (1 - (value - low) / (high - low)) * (height - bottom - 8);
  const at = (values: number[]) => values.map((value, index) => ({ x: x(index), y: y(value) }));
  const area =
    band &&
    `${path(at(band.high))}${at(band.low)
      .reverse()
      .map(({ x: px, y: py }) => `L${px.toFixed(1)},${py.toFixed(1)}`)
      .join('')}Z`;
  return (
    <View accessible accessibilityRole="image" accessibilityLabel={accessibilityLabel}>
      <Svg width={width} height={height}>
        {axis &&
          [low, (low + high) / 2, high].map((value) => (
            <G key={value}>
              <Line x1={left} x2={width} y1={y(value)} y2={y(value)} stroke={c.line} />
              <SvgText x={0} y={y(value) + 4} fill={c.muted} fontSize={11}>
                {axis(value)}
              </SvgText>
            </G>
          ))}
        {area && <Path d={area} fill={c.muted} opacity={0.22} />}
        {lines.map((line, index) => (
          <Path
            key={index}
            d={path(at(line.values))}
            fill="none"
            stroke={line.color}
            strokeWidth={line.thin ? 1.5 : 2.5}
            strokeDasharray={line.dashed ? '4 4' : undefined}
            strokeLinejoin="round"
          />
        ))}
        {mark === 'before' && (
          <Line
            x1={x(0)}
            x2={x(0)}
            y1={0}
            y2={height - bottom}
            stroke={c.warning}
            strokeWidth={2}
            strokeDasharray="3 3"
          />
        )}
        {typeof mark === 'number' && lines.length > 0 && (
          <G>
            <Line x1={x(mark)} x2={x(mark)} y1={0} y2={height - bottom} stroke={c.line} />
            <Circle
              cx={x(mark)}
              cy={y(lines.at(-1)!.values[mark])}
              r={4}
              fill={lines.at(-1)!.color}
            />
          </G>
        )}
        {labels && (
          <>
            <SvgText x={left} y={height - 2} fill={c.muted} fontSize={11}>
              {labels[0]}
            </SvgText>
            <SvgText x={width - 2} y={height - 2} fill={c.muted} fontSize={11} textAnchor="end">
              {labels[1]}
            </SvgText>
          </>
        )}
      </Svg>
    </View>
  );
}

/** Horizontal bars that grow right for an increase and left for a decrease, from a center line. */
export function ChangeBars({
  changes,
  width,
  height,
}: {
  changes: number[];
  width: number;
  height: number;
}) {
  const largest = Math.max(1, ...changes.map(Math.abs));
  const middle = width / 2;
  const row = height / Math.max(1, changes.length);
  return (
    <Svg width={width} height={height}>
      <Line x1={middle} x2={middle} y1={0} y2={height} stroke={c.muted} />
      {changes.map((change, index) => {
        const size = (Math.abs(change) / largest) * (middle - 4);
        return (
          <Rect
            key={index}
            x={change >= 0 ? middle : middle - size}
            y={index * row + row * 0.2}
            width={size}
            height={row * 0.6}
            rx={3}
            fill={change >= 0 ? c.warning : c.accent}
          />
        );
      })}
    </Svg>
  );
}

/** Marks for the full periods that usual still needs. */
export function ProgressMarks({ done, total }: { done: number; total: number }) {
  return (
    <View style={{ flexDirection: 'row', gap: 5 }}>
      {Array.from({ length: total }, (_, index) => (
        <View
          key={index}
          style={{
            width: 14,
            height: 14,
            borderRadius: 7,
            borderWidth: 1.5,
            borderColor: index < done ? c.accent : c.line,
            backgroundColor: index < done ? c.accent : 'transparent',
          }}
        />
      ))}
    </View>
  );
}

/** The money put in and the market change of one month, and the Dividends in it. */
type MonthBar = { putInMinor: number; marketMinor: number; dividendsMinor: number };

/** The top of the money bar and of the market bar, when both start at the line `base`. */
function stackedY(month: MonthBar, putIn: number, market: number, base: number) {
  const putInUp = month.putInMinor > 0;
  const putInDown = month.putInMinor < 0;
  return {
    putInY: putInUp ? base - putIn : base + 1,
    marketY:
      month.marketMinor > 0
        ? base - (putInUp ? putIn + 1 : 0) - market
        : base + 1 + (putInDown ? putIn + 1 : 0),
  };
}

/**
 * One bar for each month. Money put in and a market gain go up from the line. Money taken out
 * and a market loss go down from it. A circle under the line marks a month with Dividends.
 */
export function MonthBars({
  months,
  labels,
  width,
  accessibilityLabel,
}: {
  months: MonthBar[];
  labels: string[];
  width: number;
  accessibilityLabel: string;
}) {
  const height = 122;
  const base = 64;
  const up = (month: MonthBar) => Math.max(0, month.putInMinor) + Math.max(0, month.marketMinor);
  const down = (month: MonthBar) =>
    Math.max(0, -month.putInMinor) + Math.max(0, -month.marketMinor);
  const scale = 48 / Math.max(1, ...months.map(up), ...months.map(down));
  const slot = width / Math.max(1, months.length);
  const bar = slot * 0.7;
  return (
    <View accessible accessibilityRole="image" accessibilityLabel={accessibilityLabel}>
      <Svg width={width} height={height}>
        <Line x1={0} x2={width} y1={base} y2={base} stroke={c.line} />
        {months.map((month, index) => {
          const x = index * slot + (slot - bar) / 2;
          const putIn = Math.abs(month.putInMinor) * scale;
          const market = Math.abs(month.marketMinor) * scale;
          const last = index === months.length - 1;
          const gain = month.marketMinor > 0;
          const { putInY, marketY } = stackedY(month, putIn, market, base);
          return (
            <G key={index} opacity={last ? 1 : 0.55}>
              {putIn > 0 && (
                <Rect x={x} y={putInY} width={bar} height={putIn} rx={2} fill={c.liquid} />
              )}
              {market > 0 && (
                <Rect
                  x={x}
                  y={marketY}
                  width={bar}
                  height={market}
                  rx={2}
                  fill={gain ? c.accent : c.warning}
                />
              )}
              {month.dividendsMinor > 0 && (
                <Circle
                  cx={x + bar / 2}
                  cy={height - 22}
                  r={4}
                  fill="none"
                  stroke={c.accent}
                  strokeWidth={1.5}
                />
              )}
              <SvgText
                x={x + bar / 2}
                y={height - 4}
                fontSize={9}
                fill={last ? c.text : c.muted}
                textAnchor="middle"
              >
                {labels[index]}
              </SvgText>
            </G>
          );
        })}
      </Svg>
    </View>
  );
}

/** The color of a change: green when it goes up, amber when it goes down, grey when it is zero. */
export function changeColor(minor: number) {
  if (minor === 0) return c.muted;
  return minor > 0 ? c.accent : c.warning;
}

/** The width of a chart in a card on a page. */
export function useCardChartWidth() {
  const { width } = useWindowDimensions();
  return width - 2 * theme.spacing.xl - 2 * theme.spacing.lg;
}

/**
 * A step of a waterfall. The `start` and the `end` are levels at `toMinor`. A `change` is a bar
 * from one amount to the next.
 */
type WaterfallBar = {
  label: string;
  /** The short amount over the step. */
  amount: string;
  fromMinor: number;
  toMinor: number;
  role: 'start' | 'change' | 'end';
};

const levelColor = { start: c.muted, end: c.text };

/**
 * The changes from the start to the end, on a scale that fits the changes. Zero is not on the
 * scale, because a large total would make the changes too small to see.
 */
export function WaterfallBars({
  bars,
  width,
  accessibilityLabel,
}: {
  bars: WaterfallBar[];
  width: number;
  accessibilityLabel: string;
}) {
  const height = 120;
  const top = 20;
  const bottom = height - 26;
  const amounts = bars.map((bar) => bar.toMinor);
  const low = Math.min(...amounts);
  const high = Math.max(...amounts);
  const y = (value: number) =>
    high === low ? (top + bottom) / 2 : bottom - ((value - low) / (high - low)) * (bottom - top);
  const slot = width / bars.length;
  const center = (index: number) => (index + 0.5) * slot;
  const text = { fontSize: 10, textAnchor: 'middle' } as const;
  return (
    <View accessible accessibilityRole="image" accessibilityLabel={accessibilityLabel}>
      <Svg width={width} height={height}>
        {bars.slice(1).map((_, index) => (
          <Line
            key={index}
            x1={center(index)}
            x2={center(index + 1)}
            y1={y(amounts[index])}
            y2={y(amounts[index])}
            stroke={c.muted}
            strokeDasharray="2 3"
            opacity={0.6}
          />
        ))}
        {bars.map(({ label, amount, fromMinor, toMinor, role }, index) => {
          const change = role === 'change';
          const color = change ? changeColor(toMinor - fromMinor) : levelColor[role];
          const barWidth = slot * (change ? 0.6 : 0.76);
          const barTop = change ? y(Math.max(fromMinor, toMinor)) : y(toMinor) - 1.5;
          const size = change ? Math.max(2, y(Math.min(fromMinor, toMinor)) - barTop) : 3;
          return (
            <G key={index}>
              <Rect
                x={center(index) - barWidth / 2}
                y={barTop}
                width={barWidth}
                height={size}
                rx={Math.min(3, size / 2)}
                fill={color}
              />
              <SvgText {...text} x={center(index)} y={barTop - 6} fill={change ? color : c.text}>
                {amount}
              </SvgText>
              <SvgText {...text} x={center(index)} y={height - 4} fill={c.muted}>
                {label}
              </SvgText>
            </G>
          );
        })}
      </Svg>
    </View>
  );
}
