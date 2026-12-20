import type { ReactNode } from 'react';
import { router } from 'expo-router';
import { Text, View } from 'react-native';
import type { DayRange } from '@/lib/periods';
import { aboveUsualFirst, isAboveUsual } from '@/lib/report-presentation';
import { transactionsHref } from '@/lib/report-links';
import { formatBalance } from '@/lib/transaction-format';
import {
  againstUsualUpTo,
  type AgainstUsual,
  type MoverRow,
  type PeriodKind,
  type UsualComparison,
} from '@/lib/usual-spending';
import { theme } from '@/theme';
import { Headline, NotEnough } from './page-parts.tsx';
import { AccountTitle } from '@/components/account-sheet';
import { PeriodPage, usePeriodHistory, type PeriodContent } from './period-page.tsx';
import { aboveText, signed } from './report-text.ts';
import { AboveUsualArrow, BarTrack, c, categoryName, CategoryTree, Meter, Note } from './view.tsx';

type MoverLine = Omit<MoverRow, 'children'> & { amountMinor: number };
type RowProps = {
  row: Omit<MoverRow, 'children'>;
  currency: string;
  toggle?: { open: boolean };
  small: boolean;
};

/** The Category name and the amount at the top of a Movers row. */
function MoverHeader({
  row,
  toggle,
  small,
  value,
  color,
  mark,
}: Omit<RowProps, 'currency'> & { value: string; color: string; mark?: ReactNode }) {
  const fontSize = small ? theme.type.detail : undefined;
  return (
    <View style={{ flexDirection: 'row', justifyContent: 'space-between', gap: theme.spacing.sm }}>
      <Text style={{ color: c.text, flex: 1, fontSize }}>
        {categoryName(row.name)}
        {mark}
        {toggle && <Text style={{ color: c.accent }}>{toggle.open ? ' ▾' : ' ▸'}</Text>}
      </Text>
      <Text style={{ color, fontVariant: ['tabular-nums'], fontSize }}>
        {value}
        {!toggle && row.id !== null && <Text style={{ color: c.accent }}> ›</Text>}
      </Text>
    </View>
  );
}

function MoverValue({ largest, ...props }: RowProps & { largest: number }) {
  const { row, currency } = props;
  const change = row.nowMinor - row.usualMinor;
  let color: string = c.text;
  if (change > 0) color = c.warning;
  else if (change < 0) color = c.accent;
  const size = `${(Math.abs(change) / Math.max(1, largest)) * 50}%` as const;
  return (
    <View style={{ gap: 6 }}>
      <MoverHeader {...props} value={signed(change, currency)} color={color} />
      <BarTrack>
        <View
          style={{
            position: 'absolute',
            left: '50%',
            top: -3,
            bottom: -3,
            width: 1,
            backgroundColor: c.muted,
          }}
        />
        <View
          style={{
            position: 'absolute',
            top: 0,
            bottom: 0,
            borderRadius: 6,
            width: size,
            backgroundColor: color,
            ...(change >= 0 ? { left: '50%' } : { right: '50%' }),
          }}
        />
      </BarTrack>
      <Note>
        {formatBalance(row.nowMinor, currency)} spent · usually{' '}
        {formatBalance(row.usualMinor, currency)}
      </Note>
    </View>
  );
}

/** "৳6,210 left" when spending is below usual, or "৳8,673 above". */
function gapText({ nowMinor, usualMinor }: AgainstUsual, currency: string) {
  const difference = nowMinor - usualMinor;
  return `${formatBalance(Math.abs(difference), currency)} ${difference > 0 ? 'above' : 'left'}`;
}

/** The note under a row of the period so far, for example "50% of usual month ৳12,428 · ৳6,210 left". */
function soFarNote(row: AgainstUsual, currency: string, kind: PeriodKind) {
  if (row.usualMinor <= 0) return `Usually nothing in a ${kind}`;
  const share = `${Math.round((row.nowMinor / row.usualMinor) * 100)}% of usual ${kind} ${formatBalance(row.usualMinor, currency)}`;
  return isAboveUsual(row) || row.nowMinor < row.usualMinor
    ? `${share} · ${gapText(row, currency)}`
    : share;
}

function SoFarValue({ kind, ...props }: RowProps & { kind: PeriodKind }) {
  const { row, currency } = props;
  const above = isAboveUsual(row);
  return (
    <View style={{ gap: 6 }}>
      <MoverHeader
        {...props}
        value={formatBalance(row.nowMinor, currency)}
        color={above ? c.warning : c.text}
        mark={above && <AboveUsualArrow />}
      />
      <Meter {...row} />
      <Note>{soFarNote(row, currency, kind)}</Note>
    </View>
  );
}

/** The rows for CategoryTree. The amount of each row is the spending in the period. */
function treeRows(rows: MoverRow[], order?: (a: MoverLine, b: MoverLine) => number) {
  const line = <R extends Omit<MoverRow, 'children'>>(row: R) => ({
    ...row,
    amountMinor: row.nowMinor,
  });
  const result = rows.map((row) => {
    const children = row.children.map(line);
    return { ...line(row), children: order ? children.sort(order) : children };
  });
  return order ? result.sort(order) : result;
}

type ViewProps = {
  movers: Extract<UsualComparison, { status: 'ready' }>;
  period: DayRange;
  kind: PeriodKind;
  currency: string;
  onOpenTransactions: (categoryId: number) => void;
};

/** The current period so far against the usual full period, with a meter for each Category. */
function SoFarView({
  movers,
  period,
  kind,
  currency,
  today,
  onOpenTransactions,
}: ViewProps & { today: number }) {
  const { total } = movers;
  const above = total.nowMinor > total.usualMinor;
  return (
    <>
      <View style={{ gap: theme.spacing.sm }}>
        <Headline
          label={`Spent so far, against your usual full ${kind}`}
          head={
            <>
              {formatBalance(total.nowMinor, currency)}
              <Text style={{ color: c.muted, fontSize: theme.type.body, fontWeight: '400' }}>
                {` of ${formatBalance(total.usualMinor, currency)}`}
              </Text>
            </>
          }
          color={c.text}
        />
        <Meter {...total} warning={above} />
        <Note>
          {`Day ${today - period.start + 1} of ${period.end - period.start} · `}
          {`${gapText(total, currency)} ${above ? '' : 'before '}your usual ${kind}`}
        </Note>
      </View>
      <CategoryTree<MoverLine>
        rows={treeRows(movers.rows, aboveUsualFirst)}
        currency={currency}
        renderRow={(row, options) => (
          <SoFarValue row={row} currency={currency} kind={kind} {...options} />
        )}
        onOpenTransactions={onOpenTransactions}
      />
    </>
  );
}

/** A past period in full against the usual full period, with the change of each Category. */
function PastView({ movers, kind, currency, onOpenTransactions }: ViewProps) {
  const largest = Math.max(
    1,
    ...movers.rows
      .flatMap((row) => [row, ...row.children])
      .map((row) => Math.abs(row.nowMinor - row.usualMinor)),
  );
  const changed = movers.rows.filter((row) => row.nowMinor !== row.usualMinor);
  const same = movers.rows.length - changed.length;
  const { nowMinor, usualMinor } = movers.total;
  return (
    <>
      <Headline
        label={`Against your usual for a full ${kind}`}
        head={aboveText(nowMinor, usualMinor, currency)}
        color={nowMinor > usualMinor ? c.warning : c.accent}
      />
      {changed.length === 0 ? (
        <Note>No Category changed against usual.</Note>
      ) : (
        <CategoryTree<MoverLine>
          rows={treeRows(changed)}
          currency={currency}
          renderRow={(row, options) => (
            <MoverValue row={row} currency={currency} largest={largest} {...options} />
          )}
          onOpenTransactions={onOpenTransactions}
        />
      )}
      {same > 0 && (
        <Note>
          {same} {same === 1 ? 'Category' : 'Categories'} with no change
        </Note>
      )}
    </>
  );
}

function MoversView(props: PeriodContent) {
  const { kind, today, request } = props;
  const { range: period, accountId, currency } = request;
  const { current, anchor, read, scopeLine, refreshAlert } = usePeriodHistory(props);
  const movers = againstUsualUpTo(read.data.rows, read.data.periods, anchor, currency);
  let view: ReactNode;
  if (movers.status === 'notEnough')
    view = <NotEnough what="Movers" kind={kind} needed={movers.needed} />;
  else {
    const viewProps: ViewProps = {
      movers,
      period,
      kind,
      currency,
      onOpenTransactions: (categoryId) =>
        router.push(transactionsHref(categoryId, period, accountId)),
    };
    view = current ? <SoFarView {...viewProps} today={today} /> : <PastView {...viewProps} />;
  }
  return (
    <>
      {refreshAlert}
      <Note>{scopeLine}</Note>
      {view}
    </>
  );
}

export function MoversScreen() {
  return <PeriodPage title="Movers" Content={MoversView} Picker={AccountTitle} />;
}
