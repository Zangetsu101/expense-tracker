import { Suspense, useState, type ReactNode, type Ref } from 'react';
import {
  ActivityIndicator,
  FlatList,
  Pressable,
  StyleSheet,
  Text,
  View,
  type TextStyle,
} from 'react-native';
import { useSuspenseQuery } from '@tanstack/react-query';
import { router } from 'expo-router';
import { SymbolView } from 'expo-symbols';
import { ErrorBoundary } from '@/components/query-error-boundary';
import { Skeleton } from '@/components/loading';
import { RollingNumber } from '@/components/motion';
import { currencySymbol } from '@/lib/currency';
import { billPhase, type CardBill } from '@/lib/credit-cards';
import { epochDay } from '@/lib/database';
import { formatActivityDay, formatBalance } from '@/lib/transaction-format';
import { convertTo, rowsInCurrency, validDisplayRate, type DisplayRate } from '@/lib/display-rate';
import { DisplayRateLink } from '@/components/display-rate-link';
import { theme } from '@/theme';
import { homeBalances } from './balances.ts';
import { isCreditCardAccount } from '@/lib/account-kind';
import {
  pageDots,
  type DeckCreditCard,
  type DeckAccount,
  type DeckCard,
  type PageDot,
} from './deck.ts';
import { paceSummary } from './pace.ts';
import { shortDay } from '@/lib/periods';
import { periodKey, type HomePeriod, type PeriodSetting } from './period.ts';
import { homePaceQuery, homeTrendQuery, homeUsualQuery } from './queries.ts';
import { TrendChart } from './trend-chart.tsx';
import { trendHref } from '@/lib/report-links';
import { needsText, paceResult } from '@/lib/usual-spending';

const c = theme.colors;
const cardHeight = 206;
const cardGap = 12;
const cardPadding = 18;
const chartHeight = 58;
const hues = [
  '#2f5d50',
  '#2c4a6b',
  '#6b2c4f',
  '#4d5a2a',
  '#6b4a2c',
  '#2c5a6b',
  '#3a2c6b',
  '#6b3a2c',
];
const dotSizes: Record<PageDot['size'], number> = { full: 6, medium: 4.5, small: 3 };

function comparisonColor(known: boolean, over: boolean) {
  if (!known) return c.muted;
  return over ? c.warning : c.accent;
}

/** A short amount for chart labels: ৳2.4L, $1.2k. */
function compactMoney(minor: number, currency: string) {
  const value = Math.abs(minor) / 100;
  const symbol = currencySymbol(currency);
  let text = String(Math.round(value));
  if (currency === 'BDT' && value >= 1e5) text = `${(value / 1e5).toFixed(1)}L`;
  else if (value >= 1000) text = `${(value / 1000).toFixed(1)}k`;
  return `${minor < 0 ? '−' : ''}${symbol}${text}`;
}

export type CardContext = {
  accounts: DeckAccount[];
  displayRate: DisplayRate | null;
  mainCurrency: string;
  now: Date;
  /** The period that the range pill shows. It changes at once. */
  period: HomePeriod;
  /** The period that the card bodies read. It lags behind `period` while new data loads. */
  shownSetting: PeriodSetting;
  selectedAccountId: number | null;
  stale: boolean;
  width: number;
  reset: () => void;
  onOpenPeriod: () => void;
  onSettle: (account: DeckAccount) => void;
  onEditDates: (card: DeckCreditCard) => void;
  onShowAccount: (accountId: number) => void;
  onCards: (cards: DeckCreditCard[]) => void;
  allCurrencies: string[];
  onSetDisplayRate: () => void;
};

/** The balance on the day that a touch on the chart selects. */
type Scrub = number | null;

function HomeCard({
  card,
  index,
  context,
}: {
  card: DeckCard;
  index: number;
  context: CardContext;
}) {
  const [scrub, setScrub] = useState<Scrub>(null);
  const { accounts, displayRate, mainCurrency, period, stale, width } = context;
  const account = card.account;
  const summary = paceSummary({
    balances: homeBalances(
      accounts.filter((a) => !isCreditCardAccount(a)),
      null,
    ),
    pace: [],
    rate: displayRate,
    mainCurrency,
  });
  const creditCard = account && isCreditCardAccount(account) ? account : null;
  let amount: ReactNode;
  if (card.face === 'trend' && scrub !== null)
    amount = <Amount minor={scrub} currency={card.account.currencyCode} still />;
  else if (creditCard)
    amount = (
      <Amount
        minor={creditCard.bill.creditMinor || creditCard.bill.owedMinor}
        currency={creditCard.currencyCode}
        credit={!!creditCard.bill.creditMinor}
      />
    );
  else if (account)
    amount = <Amount minor={account.balanceMinor} currency={account.currencyCode} />;
  else amount = <AllBalance summary={summary} />;
  return (
    <View
      accessibilityLabel={account?.name ?? 'All accounts'}
      style={{
        width,
        minHeight: cardHeight,
        borderRadius: 22,
        borderCurve: 'continuous',
        padding: cardPadding,
        gap: 8,
        overflow: 'hidden',
        experimental_backgroundImage: `linear-gradient(135deg, ${account ? hues[index % hues.length] : '#24443b'}, ${c.root} 120%)`,
      }}
    >
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8, minHeight: 32 }}>
        <View style={{ flex: 1 }}>
          <Text numberOfLines={1} style={{ color: c.text, fontSize: 16, fontWeight: '700' }}>
            {account ? `${account.name}${account.isFavorite ? ' ★' : ''}` : 'All accounts'}
          </Text>
          <Text style={{ color: c.text, opacity: 0.75, fontSize: 12 }}>
            {account ? account.currencyCode : `${accounts.length} accounts`}
          </Text>
        </View>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={`Period, ${period.label}`}
          accessibilityState={{ busy: stale }}
          onPress={context.onOpenPeriod}
          style={{
            minHeight: 32,
            paddingHorizontal: 10,
            borderRadius: 16,
            backgroundColor: 'rgba(0,0,0,0.28)',
            flexDirection: 'row',
            alignItems: 'center',
            gap: 4,
          }}
        >
          <Text style={{ color: c.text, fontSize: 12.5, fontWeight: '600' }}>{period.label}</Text>
          {stale ? (
            <ActivityIndicator size="small" color={c.text} />
          ) : (
            <SymbolView
              name={{ ios: 'chevron.down', android: 'expand_more' }}
              size={16}
              tintColor={c.text}
            />
          )}
        </Pressable>
      </View>
      {creditCard && (
        <Text style={{ color: creditCard.bill.creditMinor ? c.accent : c.muted, fontSize: 12 }}>
          {creditCard.bill.creditMinor ? 'Credit' : 'Owed now'}
        </Text>
      )}
      {amount}
      {creditCard ? (
        <CreditCardBody
          creditCard={creditCard}
          onSettle={() => context.onSettle(creditCard)}
          onEditDates={() => context.onEditDates(creditCard)}
        />
      ) : (
        <>
          <AfterCards
            balance={
              account
                ? { currencyCode: account.currencyCode, amountMinor: account.balanceMinor }
                : summary.total
            }
            creditCards={accounts
              .filter(isCreditCardAccount)
              .filter((a) => account === null || a.bill.parentAccountId === account.id)}
            context={context}
          />
          <CardBody card={card} context={context} onScrub={setScrub} />
          {!account && (
            <DisplayRateLink
              currencies={context.allCurrencies}
              mainCurrency={context.mainCurrency}
              rate={context.displayRate}
              onPress={context.onSetDisplayRate}
            />
          )}
        </>
      )}
    </View>
  );
}

/** The amount and the line under it for one row of a Credit Card: the Bill, or spending not billed yet. */
function BillRow({
  label,
  value,
  detail,
}: {
  label: string;
  value: ReactNode;
  detail?: ReactNode;
}) {
  return (
    <View style={{ gap: 2 }}>
      <View style={{ flexDirection: 'row', alignItems: 'baseline', gap: 8 }}>
        <Text style={{ color: c.text, flex: 1 }}>{label}</Text>
        {value}
      </View>
      {detail && <Text style={{ color: c.muted, fontSize: 12 }}>{detail}</Text>}
    </View>
  );
}

const rowAmount: TextStyle = { color: c.text, fontWeight: '600', fontVariant: ['tabular-nums'] };

/** When the Bill is due. Without a statement day, it also says why nothing waits to be billed. */
function BillDue({ bill }: { bill: CardBill }) {
  const noStatementDay = bill.statementDate === null;
  if (bill.dueDate === null)
    return noStatementDay ? 'All owed is billed · no statement day set' : 'No due day set';
  const after = noStatementDay ? ' · no statement day set' : '';
  if (!bill.overdue) return `Due ${shortDay(bill.dueDate)}${after}`;
  return (
    <>
      <Text style={{ color: c.warning, fontWeight: '700' }}>
        Overdue since {shortDay(bill.dueDate)}
      </Text>
      {after}
    </>
  );
}

function BillPhaseRow({ creditCard: { bill, currencyCode } }: { creditCard: DeckCreditCard }) {
  const money = (minor: number) => formatBalance(minor, currencyCode);
  const { statementDate } = bill;
  const phase = billPhase(bill);
  if (phase.phase === 'none-yet')
    return (
      <BillRow
        label="Bill"
        value={<Text style={{ color: c.muted }}>None yet</Text>}
        detail={`First statement ${shortDay(phase.firstStatementDate)}`}
      />
    );
  const label = statementDate === null ? 'Bill' : `Bill ${shortDay(statementDate)}`;
  if (phase.phase === 'settled')
    return (
      <BillRow
        label={label}
        value={<Text style={{ color: c.accent, fontWeight: '700' }}>Settled ✓</Text>}
      />
    );
  const paid = bill.statementMinor - bill.billMinor;
  return (
    <BillRow
      label={label}
      value={
        <Text style={[rowAmount, bill.overdue && { color: c.warning }]}>
          {money(bill.billMinor)}
        </Text>
      }
      detail={
        <>
          <BillDue bill={bill} />
          {paid > 0 && ` · ${money(paid)} paid of ${money(bill.statementMinor)}`}
        </>
      }
    />
  );
}

function CardAction({
  label,
  text,
  onPress,
}: {
  label: string;
  text: string;
  onPress: () => void;
}) {
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={label}
      onPress={onPress}
      style={{ minHeight: 40, justifyContent: 'center' }}
    >
      <Text style={{ color: c.accent, fontWeight: '700' }}>{text}</Text>
    </Pressable>
  );
}

function CreditCardBody({
  creditCard,
  onSettle,
  onEditDates,
}: {
  creditCard: DeckCreditCard;
  onSettle: () => void;
  onEditDates: () => void;
}) {
  const { bill } = creditCard;
  return (
    <View style={{ gap: 8 }}>
      <BillPhaseRow creditCard={creditCard} />
      {bill.nextStatementDate !== null && (
        <>
          <View
            style={{ height: StyleSheet.hairlineWidth, backgroundColor: 'rgba(255,255,255,0.12)' }}
          />
          <BillRow
            label="Not billed yet"
            value={
              <Text style={rowAmount}>
                {formatBalance(bill.unbilledMinor, creditCard.currencyCode)}
              </Text>
            }
            detail={`Statement ${shortDay(bill.nextStatementDate)}`}
          />
        </>
      )}
      <View style={{ flexDirection: 'row', gap: 24 }}>
        {bill.owedMinor > 0 && (
          <CardAction label={`Settle ${creditCard.name}`} text="Settle" onPress={onSettle} />
        )}
        {bill.statements && (
          <CardAction
            label={`Edit dates of ${creditCard.name}`}
            text="Edit dates"
            onPress={onEditDates}
          />
        )}
      </View>
    </View>
  );
}

/**
 * The money that is left after the user pays all that is owed on the Credit Cards.
 * Without one total for the balance, it shows what is owed on the cards instead.
 */
function AfterCards({
  balance,
  creditCards,
  context,
}: {
  balance: { currencyCode: string; amountMinor: number } | null;
  creditCards: DeckCreditCard[];
  context: CardContext;
}) {
  const owing = creditCards.filter((creditCard) => creditCard.bill.owedMinor > 0);
  if (!owing.length) return null;
  const rate =
    context.displayRate && validDisplayRate(context.displayRate) ? context.displayRate : null;
  const currency = balance?.currencyCode ?? context.mainCurrency;
  const total = (pick: (bill: CardBill) => number) =>
    convertTo(
      owing.map((creditCard) => ({
        currencyCode: creditCard.currencyCode,
        amountMinor: pick(creditCard.bill),
      })),
      rate,
      currency,
    );
  const owed = total((bill) => bill.owedMinor);
  const billed = total((bill) => bill.billMinor);
  const unbilled = total((bill) => bill.unbilledMinor);
  const approximate = owing.some((creditCard) => creditCard.currencyCode !== currency) ? '≈ ' : '';
  let title: string;
  if (balance && owed !== null)
    title = `${approximate}${formatBalance(balance.amountMinor - owed, currency)} after cards`;
  else if (owed !== null) title = `${approximate}${formatBalance(owed, currency)} on cards`;
  else
    title = `${homeBalances(
      owing.map((creditCard) => ({
        id: creditCard.id,
        currencyCode: creditCard.currencyCode,
        balanceMinor: creditCard.bill.owedMinor,
      })),
      null,
    )
      .map((part) => formatBalance(part.balanceMinor, part.currencyCode))
      .join(' · ')} on cards`;
  const overdue = owing.some((creditCard) => creditCard.bill.overdue);
  const due = owing
    .map((creditCard) => creditCard.bill)
    .filter((bill) => bill.billMinor > 0 && (!overdue || bill.overdue))
    .flatMap((bill) => (bill.dueDate === null ? [] : [bill.dueDate]))
    .sort((a, b) => a - b)[0];
  let dueText = 'billed';
  if (due !== undefined) dueText = `${overdue ? 'overdue since' : 'due'} ${shortDay(due)}`;
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={title}
      onPress={() =>
        owing.length === 1 ? context.onShowAccount(owing[0].id) : context.onCards(owing)
      }
      style={{ minHeight: 44, justifyContent: 'center', gap: 2 }}
    >
      <Text style={{ color: c.text, fontWeight: '700' }}>{title}</Text>
      {billed !== null && unbilled !== null && (
        <Text style={{ color: c.muted, fontSize: 12 }}>
          {billed > 0 && (
            <Text style={{ color: c.warning, fontWeight: overdue ? '700' : '400' }}>
              −{formatBalance(billed, currency)} {dueText}
            </Text>
          )}
          {billed > 0 && unbilled > 0 && ' · '}
          {unbilled > 0 && `−${formatBalance(unbilled, currency)} not billed`}
        </Text>
      )}
    </Pressable>
  );
}

const amountStyle: TextStyle = {
  color: c.text,
  fontSize: 28,
  fontWeight: '700',
  fontVariant: ['tabular-nums'],
};

/**
 * The digits roll to a new balance after a change. A scrubbed value is `still`,
 * because it changes faster than a roll can finish.
 */
function Amount({
  minor,
  currency,
  prefix = '',
  still = false,
  credit = false,
}: {
  minor: number;
  currency: string;
  prefix?: string;
  still?: boolean;
  credit?: boolean;
}) {
  const value = `${prefix}${formatBalance(minor, currency)}`;
  const style = credit ? { ...amountStyle, color: c.accent } : amountStyle;
  if (!still) return <RollingNumber value={value} style={style} />;
  return (
    <Text selectable numberOfLines={1} adjustsFontSizeToFit style={style}>
      {value}
    </Text>
  );
}

function AllBalance({ summary }: { summary: ReturnType<typeof paceSummary> }) {
  if (summary.total && !summary.rate)
    return <Amount minor={summary.total.amountMinor} currency={summary.total.currencyCode} />;
  if (summary.total && summary.rate)
    return (
      <View>
        <Amount
          minor={summary.total.amountMinor}
          currency={summary.total.currencyCode}
          prefix="≈ "
        />
        <Text
          numberOfLines={1}
          style={{ color: c.muted, fontSize: 12, fontVariant: ['tabular-nums'] }}
        >
          {summary.parts
            .map((part) => formatBalance(part.balanceMinor, part.currencyCode))
            .join(' + ')}
        </Text>
      </View>
    );
  const [main, ...rest] = summary.parts;
  if (!main) return <Amount minor={0} currency={summary.pace.currencyCode} />;
  return (
    <View style={{ flexDirection: 'row', alignItems: 'baseline', gap: 10 }}>
      <Amount minor={main.balanceMinor} currency={main.currencyCode} />
      <Text
        numberOfLines={1}
        style={{ color: c.muted, fontSize: 16, fontWeight: '700', flexShrink: 1 }}
      >
        {rest.map((part) => formatBalance(part.balanceMinor, part.currencyCode)).join(' · ')}
      </Text>
    </View>
  );
}

/** The chart or the Pace bar loads and fails on its own. The name, balance and pill stay. */
function CardBody({
  card,
  context,
  onScrub,
}: {
  card: DeckCard;
  context: CardContext;
  onScrub: (scrub: Scrub) => void;
}) {
  const { shownSetting, stale, reset } = context;
  let body: ReactNode;
  if (card.face === 'trend')
    body = (
      <TrendBody
        key={periodKey(shownSetting)}
        account={card.account}
        context={context}
        onScrub={onScrub}
      />
    );
  else if (shownSetting.range === 'week' || shownSetting.range === 'month')
    body = (
      <UsualPaceBody
        key={periodKey(shownSetting)}
        accountId={card.accountId}
        setting={{ ...shownSetting, range: shownSetting.range }}
        context={context}
      />
    );
  else
    body = <PaceBody key={periodKey(shownSetting)} accountId={card.accountId} context={context} />;
  return (
    <View
      pointerEvents={stale ? 'none' : 'auto'}
      accessibilityElementsHidden={stale}
      importantForAccessibility={stale ? 'no-hide-descendants' : 'auto'}
      style={{ flexGrow: 1, flexShrink: 0, justifyContent: 'flex-end', opacity: stale ? 0.4 : 1 }}
    >
      <ErrorBoundary
        resetKey={periodKey(shownSetting)}
        onReset={reset}
        fallback={(retry) => <CardBodyError retry={retry} />}
      >
        <Suspense fallback={<CardBodySkeleton face={card.face} />}>{body}</Suspense>
      </ErrorBoundary>
    </View>
  );
}

function TrendBody({
  account,
  context,
  onScrub,
}: {
  account: DeckAccount;
  context: CardContext;
  onScrub: (scrub: Scrub) => void;
}) {
  const { data } = useSuspenseQuery({
    ...homeTrendQuery(account.id, context.shownSetting, context.now),
    subscribed: account.id === context.selectedAccountId,
  });
  const [scrubbed, setScrubbed] = useState<number | null>(null);
  const { points, period } = data;
  const change = points[points.length - 1] - points[0];
  const low = Math.min(...points);
  const high = Math.max(...points);
  const currency = account.currencyCode;
  const chartWidth = context.width - cardPadding * 2;
  let changeColor: string = c.muted;
  if (scrubbed === null) changeColor = change >= 0 ? c.accent : c.warning;
  return (
    <View style={{ gap: 4 }}>
      <Text
        style={{
          color: changeColor,
          fontSize: 13,
          fontVariant: ['tabular-nums'],
        }}
      >
        {scrubbed === null
          ? `${change >= 0 ? '+' : '−'}${formatBalance(Math.abs(change), currency)} since ${shortDay(period.start)}`
          : `End of ${formatActivityDay(period.start - 1 + scrubbed, context.now)}`}
      </Text>
      <TrendChart
        values={points}
        width={chartWidth}
        height={chartHeight}
        rising={change >= 0}
        label={`Balance since ${shortDay(period.start)}. Low ${formatBalance(low, currency)}, high ${formatBalance(high, currency)}.`}
        onScrub={(index) => {
          setScrubbed(index);
          onScrub(index === null ? null : points[index]);
        }}
      />
      <View style={{ flexDirection: 'row', justifyContent: 'space-between' }}>
        <Text style={{ color: c.muted, fontSize: 11 }}>
          {shortDay(period.start)} · low {compactMoney(low, currency)}
        </Text>
        <Text style={{ color: c.muted, fontSize: 11 }}>high {compactMoney(high, currency)}</Text>
      </View>
    </View>
  );
}

/** Spending so far against the usual amount by this day. A tap opens the Pace page. */
function UsualPaceBody({
  accountId,
  setting,
  context,
}: {
  accountId: number | null;
  setting: PeriodSetting & { range: 'week' | 'month' };
  context: CardContext;
}) {
  const { data } = useSuspenseQuery({
    ...homeUsualQuery(accountId, setting, context.now),
    subscribed: accountId === context.selectedAccountId,
  });
  const scoped =
    accountId === null ? context.accounts : context.accounts.filter((a) => a.id === accountId);
  const currency = scoped.length === 1 ? scoped[0].currencyCode : context.mainCurrency;
  const converted = rowsInCurrency(data.rows, context.displayRate, currency);
  const pace = paceResult(converted.rows, data.periods, epochDay(context.now), currency);
  const ready = pace.status === 'ready';
  const usualMinor = ready ? pace.usualMinor : 0;
  const over = ready && pace.spentMinor > usualMinor;
  const max = Math.max(ready ? pace.usualFullMinor : 0, pace.spentMinor, 1);
  const difference = formatBalance(Math.abs(pace.spentMinor - usualMinor), currency);
  let comparison: string;
  if (!ready) comparison = needsText(setting.range, pace.needed);
  else if (pace.spentMinor === usualMinor) comparison = 'Same as usual by this point';
  else comparison = `${difference} ${over ? 'more' : 'less'} than usual by this point`;
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={`Spent ${formatBalance(pace.spentMinor, currency)}. ${comparison}`}
      accessibilityHint="Opens Pace in Reports"
      onPress={() => router.push(trendHref('pace', accountId, currency, { kind: setting.range }))}
      style={({ pressed }) => ({ gap: 6, opacity: pressed ? 0.65 : 1 })}
    >
      <Text style={{ color: c.text, fontSize: 13 }}>
        Spent{' '}
        <Text style={{ fontWeight: '700', fontVariant: ['tabular-nums'] }}>
          {formatBalance(pace.spentMinor, currency)}
        </Text>
      </Text>
      <View style={{ height: 8, borderRadius: 4, backgroundColor: 'rgba(0,0,0,0.3)' }}>
        <View
          style={{
            position: 'absolute',
            left: 0,
            top: 0,
            bottom: 0,
            width: `${(Math.max(0, pace.spentMinor) / max) * 100}%`,
            borderRadius: 4,
            backgroundColor: over ? c.warning : c.accent,
          }}
        />
        {ready && (
          <View
            style={{
              position: 'absolute',
              top: -4,
              bottom: -4,
              width: 2,
              left: `${(Math.max(0, usualMinor) / max) * 100}%`,
              backgroundColor: c.text,
            }}
          />
        )}
      </View>
      <Text numberOfLines={1} style={{ color: comparisonColor(ready, over), fontSize: 12.5 }}>
        {comparison} ›
      </Text>
      {converted.leftOutOthers && new Set(scoped.map((a) => a.currencyCode)).size > 1 && (
        <Text style={{ color: c.muted, fontSize: 11.5 }}>
          Spending counts {currency} accounts only
        </Text>
      )}
    </Pressable>
  );
}

function PaceBody({ accountId, context }: { accountId: number | null; context: CardContext }) {
  const { data } = useSuspenseQuery({
    ...homePaceQuery(accountId, context.shownSetting, context.now),
    subscribed: accountId === context.selectedAccountId,
  });
  const { period, rows } = data;
  const scoped =
    accountId === null ? context.accounts : context.accounts.filter((a) => a.id === accountId);
  const { pace, paceOnly } = paceSummary({
    balances: homeBalances(scoped, null),
    pace: rows,
    rate: context.displayRate,
    mainCurrency: scoped.length === 1 ? scoped[0].currencyCode : context.mainCurrency,
  });
  const { spentMinor, sameMinor, previousMinor, currencyCode } = pace;
  const over = spentMinor > sameMinor;
  const max = Math.max(previousMinor, spentMinor, 1);
  const difference = formatBalance(Math.abs(spentMinor - sameMinor), currencyCode);
  const comparison =
    previousMinor === 0
      ? `No spending in ${period.previousLabel}`
      : `${difference} ${over ? 'more' : 'less'} than ${period.previousLabel}${period.rolling ? '' : ' by this point'}`;
  return (
    <View style={{ gap: 6 }}>
      <Text style={{ color: c.text, fontSize: 13 }}>
        Spent{' '}
        <Text style={{ fontWeight: '700', fontVariant: ['tabular-nums'] }}>
          {formatBalance(spentMinor, currencyCode)}
        </Text>
      </Text>
      <View
        accessible
        accessibilityRole="progressbar"
        accessibilityLabel={comparison}
        style={{ height: 8, borderRadius: 4, backgroundColor: 'rgba(0,0,0,0.3)' }}
      >
        <View
          style={{
            position: 'absolute',
            left: 0,
            top: 0,
            bottom: 0,
            width: `${(Math.max(0, spentMinor) / max) * 100}%`,
            borderRadius: 4,
            backgroundColor: over ? c.warning : c.accent,
          }}
        />
        {previousMinor > 0 && (
          <View
            style={{
              position: 'absolute',
              top: -4,
              bottom: -4,
              width: 2,
              left: `${Math.min(1, Math.max(0, sameMinor) / max) * 100}%`,
              backgroundColor: c.text,
            }}
          />
        )}
      </View>
      <Text
        numberOfLines={1}
        style={{
          color: comparisonColor(previousMinor !== 0, over),
          fontSize: 12.5,
        }}
      >
        {comparison}
      </Text>
      {paceOnly && new Set(scoped.map((a) => a.currencyCode)).size > 1 && (
        <Text style={{ color: c.muted, fontSize: 11.5 }}>
          Spending counts {paceOnly} accounts only
        </Text>
      )}
    </View>
  );
}

function CardBodySkeleton({ face }: { face: DeckCard['face'] }) {
  return (
    <View
      accessibilityRole="progressbar"
      accessibilityLabel="Loading"
      style={{
        gap: 6,
        height: face === 'trend' ? chartHeight + 40 : 60,
        justifyContent: 'flex-end',
      }}
    >
      <Skeleton width="45%" height={14} />
      <Skeleton width="100%" height={face === 'trend' ? chartHeight : 8} />
      <Skeleton width="70%" height={12} />
    </View>
  );
}

function CardBodyError({ retry }: { retry: () => void }) {
  return (
    <View
      style={{
        flexDirection: 'row',
        alignItems: 'center',
        justifyContent: 'space-between',
        gap: 8,
      }}
    >
      <Text accessibilityRole="alert" style={{ color: c.warning, flex: 1 }}>
        Couldn’t load this card
      </Text>
      <RetryButton onPress={retry} />
    </View>
  );
}

export function RetryButton({ onPress }: { onPress: () => void }) {
  return (
    <Pressable
      accessibilityRole="button"
      onPress={onPress}
      style={{
        minHeight: 40,
        paddingHorizontal: 16,
        justifyContent: 'center',
        borderWidth: 1,
        borderColor: c.warning,
        borderRadius: 12,
      }}
    >
      <Text style={{ color: c.warning }}>Retry</Text>
    </Pressable>
  );
}

function AddAccountCard({ onPress }: { onPress: () => void }) {
  return (
    <Pressable
      accessibilityRole="button"
      onPress={onPress}
      style={{
        width: 160,
        height: cardHeight,
        borderRadius: 22,
        borderWidth: 2,
        borderStyle: 'dashed',
        borderColor: c.line,
        alignItems: 'center',
        justifyContent: 'center',
      }}
    >
      <Text style={{ color: c.muted, fontSize: 14 }}>+ Add an account</Text>
    </Pressable>
  );
}

export type DeckItem = { kind: 'card'; card: DeckCard } | { kind: 'add' };

export function Deck({
  initialIndex,
  cards,
  context,
  listRef,
  onScopeChange,
  onAddAccount,
}: {
  initialIndex: number;
  cards: DeckCard[];
  context: CardContext;
  listRef: Ref<FlatList<DeckItem>>;
  onScopeChange: (accountId: number | null) => void;
  onAddAccount: () => void;
}) {
  const items: DeckItem[] = [
    ...cards.map((card) => ({ kind: 'card' as const, card })),
    ...(context.accounts.length === 1 ? [{ kind: 'add' as const }] : []),
  ];
  const interval = context.width + cardGap;
  return (
    <FlatList
      testID="home-account-deck"
      ref={listRef}
      horizontal
      data={items}
      keyExtractor={(item) => (item.kind === 'add' ? 'add' : String(item.card.accountId))}
      showsHorizontalScrollIndicator={false}
      snapToInterval={interval}
      decelerationRate="fast"
      contentContainerStyle={{ paddingHorizontal: 20, gap: cardGap }}
      initialScrollIndex={initialIndex}
      getItemLayout={(_, index) => ({ length: interval, offset: interval * index, index })}
      onMomentumScrollEnd={(event) => {
        const settled = Math.min(
          cards.length - 1,
          Math.round(event.nativeEvent.contentOffset.x / interval),
        );
        onScopeChange(cards[settled].accountId);
      }}
      renderItem={({ item, index }) =>
        item.kind === 'add' ? (
          <AddAccountCard onPress={onAddAccount} />
        ) : (
          <HomeCard card={item.card} index={index} context={context} />
        )
      }
    />
  );
}

export function PageDots({ count, index }: { count: number; index: number }) {
  const dots = pageDots(count, index);
  if (!dots.length) return null;
  return (
    <View
      accessibilityLabel={`Card ${index + 1} of ${count}`}
      style={{
        flexDirection: 'row',
        justifyContent: 'center',
        alignItems: 'center',
        gap: 6,
        height: 14,
      }}
    >
      {dots.map((dot) => {
        const size = dotSizes[dot.size];
        return (
          <View
            key={dot.index}
            style={{
              width: dot.active ? 18 : size,
              height: dot.active ? 6 : size,
              borderRadius: 3,
              backgroundColor: dot.active ? c.accent : c.line,
            }}
          />
        );
      })}
    </View>
  );
}

export function DeckSkeleton({ width, children }: { width: number; children?: ReactNode }) {
  return (
    <View style={{ paddingHorizontal: 20 }}>
      <View
        style={{
          width,
          height: cardHeight,
          borderRadius: 22,
          padding: cardPadding,
          gap: 12,
          backgroundColor: c.surface,
          justifyContent: 'center',
        }}
      >
        {children ?? (
          <>
            <Skeleton width="40%" height={16} />
            <Skeleton width="65%" height={30} />
            <View style={{ flex: 1 }} />
            <Skeleton width="100%" height={8} />
            <Skeleton width="70%" height={12} />
          </>
        )}
      </View>
    </View>
  );
}
