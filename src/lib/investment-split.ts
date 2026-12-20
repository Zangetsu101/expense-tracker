import type { CurrencyTotal, InvestmentReport } from './investments.ts';

/** The value of one Investment or of a group, split into the money put in and the market. */
export type ValueSplit = {
  valueMinor: number;
  putInMinor: number;
  /** The gain or loss from Valuations. */
  marketMinor: number;
  /** The Dividends in the Currency of the split. */
  dividendsMinor: number;
  /** The market and the Dividends. */
  returnMinor: number;
};

export type MonthSplit = {
  start: number;
  putInMinor: number;
  marketMinor: number;
  dividendsMinor: number;
  /** The value at the end of the month. */
  valueMinor: number;
  /** All the money put in up to the end of the month. */
  putInTotalMinor: number;
};

export type InvestmentSplit = ValueSplit & {
  currencyCode: string;
  /** The Dividends of these Investments in other Currencies. */
  otherDividends: CurrencyTotal[];
  /** Each Investment, the largest value first. */
  accounts: (ValueSplit & { id: number })[];
  months: MonthSplit[];
};

const sum = (values: number[]) => values.reduce((total, value) => total + value, 0);

function valueSplit(putInMinor: number, marketMinor: number, dividendsMinor: number): ValueSplit {
  return {
    valueMinor: putInMinor + marketMinor,
    putInMinor,
    marketMinor,
    dividendsMinor,
    returnMinor: marketMinor + dividendsMinor,
  };
}

const hasMoneyOrReturn = (split: ValueSplit) =>
  split.putInMinor !== 0 || split.marketMinor !== 0 || split.dividendsMinor !== 0;

/**
 * The Investments in `currencyCode`, at the end of the report and in each month of the report.
 * Each month adds its put-in and its market to the value at its start.
 */
export function investmentSplit(report: InvestmentReport, currencyCode: string): InvestmentSplit {
  const balances = report.balances.filter((balance) => balance.currencyCode === currencyCode);
  const ids = new Set(balances.map(({ id }) => id));
  const dividendIn = (dividends: CurrencyTotal[]) =>
    sum(dividends.filter((row) => row.currencyCode === currencyCode).map((row) => row.amountMinor));
  const accounts = balances
    .map(({ id, investedMinor, growthMinor, dividends }) => ({
      id,
      ...valueSplit(investedMinor, growthMinor, dividendIn(dividends)),
    }))
    .filter(hasMoneyOrReturn)
    .sort((a, b) => b.valueMinor - a.valueMinor);
  const total = valueSplit(
    sum(accounts.map((account) => account.putInMinor)),
    sum(accounts.map((account) => account.marketMinor)),
    sum(accounts.map((account) => account.dividendsMinor)),
  );
  const others = new Map<string, number>();
  for (const row of balances.flatMap(({ dividends }) => dividends))
    if (row.currencyCode !== currencyCode)
      others.set(row.currencyCode, (others.get(row.currencyCode) ?? 0) + row.amountMinor);

  const inMonth = <T extends { start: number; accountId: number }>(rows: T[], start: number) =>
    rows.filter((row) => row.start === start && ids.has(row.accountId));
  let valueMinor = total.valueMinor;
  let putInTotalMinor = total.putInMinor;
  const months: MonthSplit[] = [];
  for (const { start } of [...report.periods].reverse()) {
    const rows = inMonth(report.months, start);
    const putInMinor = sum(rows.map((row) => row.putInMinor));
    const marketMinor = sum(rows.map((row) => row.marketMinor));
    months.unshift({
      start,
      putInMinor,
      marketMinor,
      dividendsMinor: dividendIn(inMonth(report.dividends, start)),
      valueMinor,
      putInTotalMinor,
    });
    valueMinor -= putInMinor + marketMinor;
    putInTotalMinor -= putInMinor;
  }
  return {
    currencyCode,
    ...total,
    otherDividends: [...others].map(([code, amountMinor]) => ({ currencyCode: code, amountMinor })),
    accounts,
    months,
  };
}
