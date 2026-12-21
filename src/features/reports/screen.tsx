import { useDeferredValue, useState, type ReactNode } from 'react';
import { useToday } from './today.ts';
import { QueryErrorResetBoundary, usePrefetchQuery, useSuspenseQuery } from '@tanstack/react-query';
import { View } from 'react-native';
import { DisplayRateLink } from '@/components/display-rate-link';
import { DisplayRateSheet } from '@/components/display-rate-sheet';
import { QueryBoundary } from '@/components/query-error-boundary';
import { isInvestmentAccount } from '@/lib/account-kind';
import { mainCurrencyOf } from '@/lib/currency';
import { monthCycle } from '@/lib/periods';
import { useScreenFocused } from '@/lib/screen-focus';
import { scopeCurrencies } from '@/lib/report-presentation';
import { theme } from '@/theme';
import {
  CardSkeleton,
  InvestmentsCard,
  MoversCard,
  NetWorthCard,
  PaceCard,
  cardRegularQuery,
  cardSpendingQuery,
  RegularCard,
  SummaryCard,
  cardInvestmentQuery,
  cardSummaryQuery,
  cardWorthQuery,
  type MonthScope,
} from './overview-cards.tsx';
import {
  displayRateQuery,
  firstTransactionQuery,
  managedAccountsQuery,
  reportSettingsQuery,
} from './queries.ts';
import { monthTitle } from './report-text.ts';
import { ExcludedNote, LoadError, ReportPage, SectionLabel } from './view.tsx';
import { PeriodSpinner, PeriodTitle, RangeHeaderSkeleton, Stepper } from './stepper.tsx';

const cards = {
  Pace: PaceCard,
  Movers: MoversCard,
  'Month summary': SummaryCard,
  'Regular payments': RegularCard,
  Investments: InvestmentsCard,
  'Net worth': NetWorthCard,
} satisfies Record<string, (props: { scope: MonthScope }) => ReactNode>;
type CardName = keyof typeof cards;
const cardNames = Object.keys(cards) as CardName[];

/** The number of months from the month that has `first` to the month that has `today`. */
function monthsSince(first: number | null, today: number, monthStart: number) {
  if (first === null) return 0;
  let back = 0;
  while (monthCycle(today, monthStart, back).start > first) back++;
  return back;
}

/**
 * Starts the reads of all cards together. A deferred render where siblings suspend one after
 * the other can retry without end in React 19.3: https://github.com/react/react/issues/37556
 */
function usePrefetchCards(scope: MonthScope) {
  usePrefetchQuery(cardSpendingQuery(scope));
  usePrefetchQuery(cardSummaryQuery(scope));
  usePrefetchQuery(cardWorthQuery(scope));
  usePrefetchQuery(cardRegularQuery(scope));
}

/** Starts the read of the Investments card with the other card reads. */
function PrefetchInvestments({ scope }: { scope: MonthScope }) {
  usePrefetchQuery(cardInvestmentQuery(scope));
  return null;
}

/** The card of one report, with its own skeleton, error and Retry. */
function CardSlot({
  name,
  scope,
  resetKey,
}: {
  name: CardName;
  scope: MonthScope;
  resetKey: string;
}) {
  const Card = cards[name];
  return (
    <QueryBoundary
      resetKey={resetKey}
      pending={<CardSkeleton title={name} />}
      error={(retry) => <LoadError message={`Could not load ${name}.`} retry={retry} />}
    >
      <Card key={resetKey} scope={scope} />
    </QueryBoundary>
  );
}

/** A group of cards under its label. */
function CardSection({
  label,
  names,
  scope,
  resetKey,
}: {
  label: string;
  names: CardName[];
  scope: MonthScope;
  resetKey: string;
}) {
  return (
    <View style={{ gap: theme.spacing.md }}>
      <SectionLabel>{label}</SectionLabel>
      {names.map((name) => (
        <CardSlot key={name} name={name} scope={scope} resetKey={resetKey} />
      ))}
    </View>
  );
}

function Overview({ today }: { today: number }) {
  const focused = useScreenFocused();
  // useSuspenseQueries ignores `subscribed`. So each read has its own hook, and the prefetches
  // start the later reads while the first one suspends.
  const settingsRead = reportSettingsQuery();
  const rateRead = displayRateQuery();
  const firstRead = firstTransactionQuery();
  usePrefetchQuery(settingsRead);
  usePrefetchQuery(rateRead);
  usePrefetchQuery(firstRead);
  const accounts = useSuspenseQuery({ ...managedAccountsQuery(), subscribed: focused });
  const settings = useSuspenseQuery({ ...settingsRead, subscribed: focused });
  const rate = useSuspenseQuery({ ...rateRead, subscribed: focused });
  const first = useSuspenseQuery({ ...firstRead, subscribed: focused });
  const { monthStart } = settings.data;
  const [monthsBack, setMonthsBack] = useState(0);
  // Not a transition: the stepper shows the new month at once, and the cards keep the old
  // month until all of them are ready.
  const cardMonthsBack = useDeferredValue(monthsBack);
  const [rateSheet, setRateSheet] = useState(false);
  const mainCurrency = mainCurrencyOf(accounts.data);
  const oldest = monthsSince(first.data, today, monthStart);
  const scopeOf = (months: number): MonthScope => {
    const period = monthCycle(today, monthStart, months);
    return {
      period,
      anchor: months === 0 ? today : period.end - 1,
      current: months === 0,
      monthStart,
      mainCurrency,
      rate: rate.data,
      hasInvestments: accounts.data.some(isInvestmentAccount),
    };
  };
  const scope = scopeOf(cardMonthsBack);
  usePrefetchCards(scope);
  const title = monthTitle(scopeOf(monthsBack).period, today, monthStart);
  const muted = monthsBack !== cardMonthsBack;
  const currencies = scopeCurrencies(accounts.data, undefined, mainCurrency);
  const groups: [string, CardName[]][] = [
    [cardMonthsBack === 0 ? 'This month' : 'Against usual', ['Pace', 'Movers']],
    ['Spending', ['Month summary', 'Regular payments']],
    ...(scope.hasInvestments ? [['Investments', ['Investments']] as [string, CardName[]]] : []),
    ['Wealth', ['Net worth']],
  ];
  return (
    <>
      <Stepper
        unit="month"
        previousDisabled={monthsBack >= oldest}
        nextDisabled={monthsBack === 0}
        onPrevious={() => setMonthsBack(monthsBack + 1)}
        onNext={() => setMonthsBack(monthsBack - 1)}
      >
        <PeriodTitle name={title.name} dates={title.dates}>
          {muted && <PeriodSpinner />}
        </PeriodTitle>
      </Stepper>
      <DisplayRateLink
        currencies={currencies}
        mainCurrency={mainCurrency}
        rate={rate.data}
        onPress={() => setRateSheet(true)}
      />
      {scope.hasInvestments && <PrefetchInvestments scope={scope} />}
      <View
        accessibilityElementsHidden={muted}
        importantForAccessibility={muted ? 'no-hide-descendants' : 'auto'}
        style={{ gap: theme.spacing.lg, opacity: muted ? 0.4 : 1 }}
      >
        {groups.map(([label, names]) => (
          <CardSection
            key={names[0]}
            label={label}
            names={names}
            scope={scope}
            resetKey={String(cardMonthsBack)}
          />
        ))}
      </View>
      <ExcludedNote />
      {rateSheet && (
        <DisplayRateSheet
          currencies={currencies}
          mainCurrency={mainCurrency}
          rate={rate.data}
          onClose={() => setRateSheet(false)}
        />
      )}
    </>
  );
}

function OverviewSkeleton() {
  return (
    <View style={{ gap: theme.spacing.lg }}>
      <RangeHeaderSkeleton />
      {cardNames.map((name) => (
        <CardSkeleton key={name} title={name} />
      ))}
    </View>
  );
}

export default function ReportsScreen() {
  const today = useToday();
  return (
    <ReportPage title="Reports">
      <QueryErrorResetBoundary>
        {({ reset }) => (
          <QueryBoundary
            reset={reset}
            pending={<OverviewSkeleton />}
            error={(retry) => <LoadError message="Could not load Reports." retry={retry} />}
          >
            <Overview today={today} />
          </QueryBoundary>
        )}
      </QueryErrorResetBoundary>
    </ReportPage>
  );
}
