import { useSuspenseQueries } from '@tanstack/react-query';
import { Text, useWindowDimensions, View } from 'react-native';
import { isInvestmentAccount } from '@/lib/account-kind';
import { investmentSplit, type InvestmentSplit, type ValueSplit } from '@/lib/investment-split';
import { dayParts, monthNames, shortDay, shortMonthName } from '@/lib/periods';
import { formatBalance } from '@/lib/transaction-format';
import { theme } from '@/theme';
import { MonthBars } from './charts.tsx';
import { Headline, Line } from './page-parts.tsx';
import { periodAnchor, PeriodPage, type PeriodContent } from './period-page.tsx';
import {
  investmentMonthCount,
  investmentMonths,
  investmentQuery,
  managedAccountsQuery,
  savingsQuery,
} from './queries.ts';
import { returnText, signed } from './report-text.ts';
import { c, Card, Heading, Note, ReadsRefreshAlert } from './view.tsx';

const lastMonths = `the last ${investmentMonthCount} months`;

/** One bar that splits a value into the money put in and the market gain. */
function SplitBar({ split, height }: { split: ValueSplit; height: number }) {
  return (
    <View style={{ flexDirection: 'row', height, gap: 2, borderRadius: 4, overflow: 'hidden' }}>
      <View style={{ flex: Math.max(0, split.putInMinor), backgroundColor: c.liquid }} />
      <View style={{ flex: Math.max(0, split.marketMinor), backgroundColor: c.accent }} />
    </View>
  );
}

function putInText(putInMinor: number, currency: string) {
  if (putInMinor < 0) return `you took out ${formatBalance(-putInMinor, currency)}`;
  return `you put in ${formatBalance(putInMinor, currency)}`;
}

function marketText(marketMinor: number, currency: string) {
  if (marketMinor > 0) return `The market added ${formatBalance(marketMinor, currency)}.`;
  if (marketMinor < 0) return `The market took away ${formatBalance(-marketMinor, currency)}.`;
  return 'The market did not change the value.';
}

const shareText = (part: number, whole: number) => `${Math.round((part / whole) * 100)}%`;

function WhereFrom({ split }: { split: InvestmentSplit }) {
  const { currencyCode } = split;
  const other = split.otherDividends.map((row) => formatBalance(row.amountMinor, row.currencyCode));
  return (
    <Card>
      <Heading>Where the value came from</Heading>
      <SplitBar split={split} height={18} />
      <Line
        label="You put in"
        value={formatBalance(split.putInMinor, currencyCode)}
        color={c.liquid}
      />
      <Line
        label="Market"
        value={signed(split.marketMinor, currencyCode)}
        color={split.marketMinor < 0 ? c.warning : c.accent}
      />
      {split.dividendsMinor !== 0 && (
        <Note>
          {`Dividends ${signed(split.dividendsMinor, currencyCode)} went to your Liquid Accounts, so they are not in the value.`}
        </Note>
      )}
      {other.length > 0 && (
        <Note>{`This value does not count Dividends in other Currencies: ${other.join(' · ')}.`}</Note>
      )}
    </Card>
  );
}

function LegendItem({
  color,
  round = false,
  label,
}: {
  color: string;
  round?: boolean;
  label: string;
}) {
  return (
    <View style={{ flexDirection: 'row', alignItems: 'center', gap: theme.spacing.xs }}>
      <View
        style={
          round
            ? { width: 10, height: 10, borderRadius: 5, borderWidth: 1.5, borderColor: color }
            : { width: 10, height: 10, borderRadius: 2, backgroundColor: color }
        }
      />
      <Text style={{ color: c.muted, fontSize: 11 }}>{label}</Text>
    </View>
  );
}

function EachMonth({
  split,
  monthName,
  incomeMinor,
  passive,
}: {
  split: InvestmentSplit;
  monthName: string;
  /** The Income of the selected month. */
  incomeMinor: number;
  /** All Dividends and all Expense in the Currency in the months of the chart. */
  passive: { dividendsMinor: number; expenseMinor: number };
}) {
  const { width } = useWindowDimensions();
  const { currencyCode } = split;
  const month = split.months.at(-1)!;
  const share =
    incomeMinor > 0 && month.putInMinor > 0
      ? ` (${shareText(month.putInMinor, incomeMinor)} of Income)`
      : '';
  return (
    <Card>
      <Heading>Each month</Heading>
      <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: theme.spacing.md }}>
        <LegendItem color={c.liquid} label="Put in or taken out" />
        <LegendItem color={c.accent} label="Market gain" />
        <LegendItem color={c.warning} label="Market loss" />
        <LegendItem color={c.accent} round label="Dividend" />
      </View>
      <MonthBars
        months={split.months}
        labels={split.months.map(({ start }) => monthNames[dayParts(start).month][0])}
        width={width - 4 * theme.spacing.lg}
        accessibilityLabel={`Money put in or taken out, market gain or loss, and Dividends in each of ${lastMonths}`}
      />
      <Note>
        {`${monthName}: ${putInText(month.putInMinor, currencyCode)}${share}. ${marketText(month.marketMinor, currencyCode)}`}
      </Note>
      <Line
        label="Passive income"
        value={
          passive.expenseMinor > 0
            ? `${shareText(passive.dividendsMinor, passive.expenseMinor)} of spending`
            : 'No Expense'
        }
        strong
        color={c.accent}
      />
      <Note>{`Dividends in ${lastMonths} against Expense in the same months.`}</Note>
    </Card>
  );
}

function InvestmentRow({
  investment,
  name,
  currency,
}: {
  investment: ValueSplit;
  name: string | undefined;
  currency: string;
}) {
  const value = formatBalance(investment.valueMinor, currency);
  const putIn = `Put in ${formatBalance(investment.putInMinor, currency)}`;
  const gain = returnText(investment.returnMinor, investment.putInMinor, currency);
  return (
    <View
      accessible
      accessibilityLabel={`${name}, ${value}, ${putIn}, return ${gain}`}
      style={{ gap: theme.spacing.xs }}
    >
      <View style={{ flexDirection: 'row', justifyContent: 'space-between' }}>
        <Text style={{ color: c.text }}>{name}</Text>
        <Text style={{ color: c.text, fontVariant: ['tabular-nums'] }}>{value}</Text>
      </View>
      <View style={{ flexDirection: 'row', justifyContent: 'space-between' }}>
        <Note>{putIn}</Note>
        <Note>{gain}</Note>
      </View>
      <SplitBar split={investment} height={10} />
    </View>
  );
}

function InvestmentsView({ title, request, monthStart, today }: PeriodContent) {
  const { range: period, currency } = request;
  const { current, anchor } = periodAnchor(period, today);
  const months = investmentMonths(anchor, monthStart);
  const [read, savings, accounts] = useSuspenseQueries({
    queries: [
      investmentQuery(anchor, monthStart),
      savingsQuery(months, undefined),
      managedAccountsQuery(),
    ],
  });
  const split = investmentSplit(read.data, currency);
  const names = new Map(accounts.data.map((account) => [account.id, account.name]));
  const inCurrency = savings.data.filter((row) => row.currencyCode === currency);
  const incomeMinor = inCurrency.find((row) => row.start === period.start)?.incomeMinor ?? 0;
  // Passive income counts every Dividend in the Currency, from an Investment in any Currency.
  const passive = {
    dividendsMinor: read.data.dividends
      .filter((row) => row.currencyCode === currency)
      .reduce((sum, row) => sum + row.amountMinor, 0),
    expenseMinor: inCurrency.reduce((sum, row) => sum + row.expenseMinor, 0),
  };
  const refresh = <ReadsRefreshAlert title={title} reads={[read, savings]} />;
  if (split.accounts.length === 0)
    return (
      <>
        {refresh}
        <Note>{`No money in Investments on ${shortDay(anchor)}.`}</Note>
      </>
    );
  const putIn =
    split.putInMinor > 0 ? ` on ${formatBalance(split.putInMinor, currency)} put in` : '';
  return (
    <>
      {refresh}
      <Headline
        label={`Value of all Investments in ${currency}${current ? '' : ` at the end of ${shortMonthName(period)}`}`}
        head={formatBalance(split.valueMinor, currency)}
        color={c.accent}
        note={`Total return ${returnText(split.returnMinor, split.putInMinor, currency)}${putIn}`}
      />
      <WhereFrom split={split} />
      <EachMonth
        split={split}
        monthName={shortMonthName(period)}
        incomeMinor={incomeMinor}
        passive={passive}
      />
      <Card>
        <Heading>Investments</Heading>
        {split.accounts.map((investment) => (
          <InvestmentRow
            key={investment.id}
            investment={investment}
            name={names.get(investment.id)}
            currency={currency}
          />
        ))}
      </Card>
    </>
  );
}

export function InvestmentsScreen() {
  return (
    <PeriodPage
      title="Investments"
      Content={InvestmentsView}
      accountsOf={(accounts) => accounts.filter(isInvestmentAccount)}
    />
  );
}
