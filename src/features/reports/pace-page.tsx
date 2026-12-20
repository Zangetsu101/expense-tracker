import { Text, useWindowDimensions, View } from 'react-native';
import { shortDay } from '@/lib/periods';
import { paceResult, usualPeriods, type PeriodKind, type ReadyPace } from '@/lib/usual-spending';
import { formatBalance } from '@/lib/transaction-format';
import { theme } from '@/theme';
import { LineChart } from './charts.tsx';
import { Headline, Line, NotEnough, thousands } from './page-parts.tsx';
import { AccountTitle } from '@/components/account-sheet';
import { PeriodPage, usePeriodHistory, type PeriodContent } from './period-page.tsx';
import { byDayText, pastPaceText } from './report-text.ts';
import { c, Card, Note } from './view.tsx';

/** The headline of a period with a usual amount. */
function headlineOf(pace: ReadyPace, kind: PeriodKind, current: boolean, currency: string) {
  const money = (minor: number) => formatBalance(minor, currency);
  if (!current)
    return {
      ...pastPaceText(pace, kind, currency),
      color: pace.spentMinor > pace.usualFullMinor ? c.warning : c.accent,
    };
  const byToday = byDayText(pace, currency);
  const usual = `usual ${kind} (${money(pace.usualFullMinor)})`;
  return pace.allowanceMinor >= 0
    ? {
        head: `${money(pace.allowanceMinor)} left`,
        color: c.accent,
        note: `to stay at a ${usual} · ${byToday}`,
      }
    : {
        head: `${money(-pace.allowanceMinor)} over`,
        color: c.warning,
        note: `the ${usual} · ${byToday}`,
      };
}

/** The note when no amount is left for each day. */
function endNote(pace: ReadyPace, kind: PeriodKind) {
  if (pace.length === pace.dayOfPeriod) return `Today is the last day of the ${kind}.`;
  return pace.allowanceMinor < 0
    ? `You already spent more than the usual ${kind}.`
    : `You already spent the usual ${kind}.`;
}

function PaceView(props: PeriodContent) {
  const { kind, request } = props;
  const { range: period, currency } = request;
  const { width } = useWindowDimensions();
  const { current, anchor, read, texts, scopeLine, refreshAlert } = usePeriodHistory(props);
  const pace = paceResult(read.data.rows, read.data.periods, anchor, currency);
  const money = (minor: number) => formatBalance(minor, currency);
  if (pace.status === 'notEnough')
    return (
      <>
        {refreshAlert}
        <Headline
          label={scopeLine}
          head={`${money(pace.spentMinor)} ${current ? 'so far' : 'spent'}`}
          color={c.text}
        />
        <NotEnough what="Pace" kind={kind} needed={pace.needed} />
      </>
    );
  const { head, color, note } = headlineOf(pace, kind, current, currency);
  const lastDay = shortDay(period.end - 1);
  const lineColor = pace.spentMinor > pace.usualMinor ? c.warning : c.accent;
  const projection = Array.from({ length: pace.length }, (_, index) =>
    index < pace.dayOfPeriod - 1
      ? pace.spent[index]
      : pace.spentMinor +
        ((index - pace.dayOfPeriod + 1) * (pace.projectedMinor - pace.spentMinor)) /
          Math.max(1, pace.length - pace.dayOfPeriod),
  );
  return (
    <>
      {refreshAlert}
      <Headline label={scopeLine} head={head} color={color} note={note} />
      <Card>
        <LineChart
          width={width - 2 * theme.spacing.xl - 2 * theme.spacing.lg}
          height={180}
          slots={pace.length}
          zeroBased
          axis={thousands}
          band={{ low: pace.low, high: pace.high }}
          labels={[shortDay(period.start), lastDay]}
          lines={[
            { values: pace.usual, color: c.muted, dashed: true, thin: true },
            ...(current
              ? [{ values: projection, color: lineColor, dashed: true, thin: true }]
              : []),
            { values: pace.spent, color: lineColor },
          ]}
          accessibilityLabel={`Spending by day. ${money(pace.spentMinor)} by day ${pace.dayOfPeriod}, usually ${money(pace.usualMinor)}.`}
        />
        <View style={{ flexDirection: 'row', gap: theme.spacing.md }}>
          <Text style={{ color: lineColor, fontSize: theme.type.caption }}>
            ━ {current ? `This ${kind}` : texts.inLabel}
          </Text>
          <Text style={{ color: c.muted, fontSize: theme.type.caption }}>
            ┄ Usual, with its range
          </Text>
        </View>
      </Card>
      <Card>
        {current ? (
          <>
            <Line
              label={`At this pace by ${lastDay}`}
              value={`about ${money(pace.projectedMinor)}`}
              strong
              color={lineColor}
            />
            <Line label={`Usual for a ${kind}`} value={money(pace.usualFullMinor)} />
            <View style={{ borderTopWidth: 1, borderColor: c.line, paddingTop: theme.spacing.md }}>
              {pace.leftPerDayMinor > 0 ? (
                <Line
                  label="Left per day to end at usual"
                  value={money(pace.leftPerDayMinor)}
                  strong
                />
              ) : (
                <Note>{endNote(pace, kind)}</Note>
              )}
            </View>
          </>
        ) : (
          <>
            <Line label={`Spent in ${texts.spentIn}`} value={money(pace.spentMinor)} strong />
            <Line label={`Usual for a ${kind}`} value={money(pace.usualFullMinor)} />
          </>
        )}
      </Card>
      <Note>
        Usual is the median of the last {usualPeriods} {kind}s at the same day. It uses{' '}
        {pace.periods} {pace.periods === 1 ? kind : `${kind}s`} now.
      </Note>
    </>
  );
}

export function PaceScreen() {
  return <PeriodPage title="Pace" Content={PaceView} Picker={AccountTitle} />;
}
