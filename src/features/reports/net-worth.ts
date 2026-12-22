import type { AccountKind, AccountKindName } from '@/lib/account-kind';
import { investmentSplit } from '@/lib/investment-split';
import type { CurrencyTotal, InvestmentBalance, InvestmentReport } from '@/lib/investments';
import { byMainCurrency } from '@/lib/currency';
import {
  convertTo,
  convertToUnrounded,
  rowsInCurrency,
  usableRate,
  type DisplayRate,
} from '@/lib/display-rate';
import type { LendingEntry } from '@/lib/lending';
import { lendingTotals } from '@/lib/lending-totals';
import { monthEndDay, monthIndex, type MonthIndex } from '@/lib/periods';
import type { SpendHistory } from '@/lib/reports';
import { againstUsualUpTo } from '@/lib/usual-spending';
import type { RangeSavings } from './read-reports.ts';

export type NetWorthAccount = {
  id: number;
  name: string;
  currencyCode: string;
  openingBalanceMinor: number;
  investment?: InvestmentBalance;
  /** True for an archived Account. Its history stays in net worth. */
  archived: boolean;
} & AccountKind;
/** The change of one Account in one calendar month. */
export type MonthChange = { accountId: number; month: MonthIndex; changeMinor: number };
export type LendingMove = Pick<
  LendingEntry,
  'personId' | 'kind' | 'currencyCode' | 'amountMinor' | 'date'
>;
export type NetWorthInput = {
  accounts: NetWorthAccount[];
  /** Changes on or before today only (ADR 0005). */
  changes: MonthChange[];
  lending: LendingMove[];
  rate: DisplayRate | null;
  mainCurrency: string;
  today: number;
};
export type NetWorthSeries = {
  currencyCode: string;
  /** The total of the Accounts at each point. */
  accounts: number[];
  liquidNet: number[];
  composition: Composition;
  /** The total of the Accounts, plus what people owe you, less what you owe, at each point. */
  withLending: number[];
  totalMinor: number;
  lending: { oweYouMinor: number; youOweMinor: number };
};
export type NetWorth = {
  /** One point for each month end, and today last. */
  points: { day: number }[];
  /** One series in the main Currency when the Display Rate converts all amounts, or else one for each Currency. */
  series: NetWorthSeries[];
  accounts: (NetWorthAccount & { balanceMinor: number; mainMinor: number | null })[];
};
/** The spans that the Net worth screen offers. */
export type NetWorthSpan = 6 | 12 | 'all';
/** The balance of the Accounts of each kind. */
export type Composition = Record<AccountKindName, number>;
export type BalanceRow = NetWorth['accounts'][number];
export type WorthGroup = {
  kind: AccountKindName;
  /** The total in each Currency that has an Account in the group. */
  totals: { currencyCode: string; amountMinor: number }[];
  /** The part of net worth, or null when each Currency has its own total or net worth is zero or less. */
  share: number | null;
  accounts: BalanceRow[];
};

function owed(lending: LendingMove[], day: number) {
  const totals = new Map<string, { oweYouMinor: number; youOweMinor: number }>();
  for (const total of lendingTotals(lending.filter((entry) => entry.date <= day))) {
    const row = totals.get(total.currencyCode) ?? { oweYouMinor: 0, youOweMinor: 0 };
    if (total.direction === 'LENT') row.oweYouMinor += total.outstandingMinor;
    else row.youOweMinor += total.outstandingMinor;
    totals.set(total.currencyCode, row);
  }
  return totals;
}

/**
 * Net worth at each month end for the last `span` months, or from the first month with activity.
 * The screen offers only the `NetWorthSpan` values, but the function works for any month count.
 */
export function netWorth(input: NetWorthInput, span: number | 'all'): NetWorth {
  const { accounts, rate, mainCurrency, today } = input;
  const ids = new Set(accounts.map((account) => account.id));
  const changes = input.changes.filter((change) => ids.has(change.accountId));
  const lending = input.lending.filter((entry) => entry.date <= today);
  const current = monthIndex(today);
  const first =
    span === 'all'
      ? Math.min(
          current,
          ...changes.map((change) => change.month),
          ...lending.map((entry) => monthIndex(entry.date)),
        )
      : current - span;
  const points = Array.from({ length: current - first + 1 }, (_, k) => ({
    month: first + k,
    day: first + k === current ? today : monthEndDay(first + k),
  }));
  const balanceAt = (account: NetWorthAccount, month: MonthIndex) =>
    changes.reduce(
      (sum, change) =>
        change.accountId === account.id && change.month <= month ? sum + change.changeMinor : sum,
      account.openingBalanceMinor,
    );
  const currencies = [...new Set([...accounts, ...lending].map((row) => row.currencyCode))].sort(
    byMainCurrency(mainCurrency),
  );
  const perCurrency = points.map(({ month, day }) => {
    const debts = owed(lending, day);
    return currencies.map((currencyCode) => {
      const owedHere = debts.get(currencyCode) ?? { oweYouMinor: 0, youOweMinor: 0 };
      const composition: Composition = { LIQUID: 0, INVESTMENT: 0, CREDIT_CARD: 0 };
      for (const account of accounts) {
        if (account.currencyCode === currencyCode)
          composition[account.kind] += balanceAt(account, month);
      }
      return {
        currencyCode,
        balance: composition.LIQUID + composition.INVESTMENT + composition.CREDIT_CARD,
        composition,
        ...owedHere,
      };
    });
  });
  const usable = usableRate(rate);
  const inMain = (
    pick: (row: (typeof perCurrency)[number][number]) => number,
    convert = convertTo,
  ) =>
    perCurrency.map((rows) =>
      convert(
        rows.map((row) => ({ currencyCode: row.currencyCode, amountMinor: pick(row) })),
        usable,
        mainCurrency,
      ),
    );
  const combined = {
    accounts: inMain((row) => row.balance),
    liquid: inMain((row) => row.composition.LIQUID, convertToUnrounded),
    investment: inMain((row) => row.composition.INVESTMENT, convertToUnrounded),
    card: inMain((row) => row.composition.CREDIT_CARD, convertToUnrounded),
    oweYou: inMain((row) => row.oweYouMinor),
    youOwe: inMain((row) => row.youOweMinor),
  };
  type SeriesAmounts = Record<keyof typeof combined, number[]>;
  const ready = (values: typeof combined): values is SeriesAmounts =>
    Object.values(values).every((amounts) => amounts.every((value) => value !== null));
  const makeSeries = (
    currencyCode: string,
    { accounts: balances, liquid, investment, card, oweYou, youOwe }: SeriesAmounts,
  ): NetWorthSeries => ({
    currencyCode,
    accounts: balances,
    liquidNet: liquid.map((value, k) => Math.round(value + card[k])),
    composition: {
      LIQUID: liquid.at(-1)!,
      INVESTMENT: investment.at(-1)!,
      CREDIT_CARD: card.at(-1)!,
    },
    withLending: balances.map((value, k) => value + oweYou[k] - youOwe[k]),
    totalMinor: balances.at(-1)!,
    lending: { oweYouMinor: oweYou.at(-1)!, youOweMinor: youOwe.at(-1)! },
  });
  const series = ready(combined)
    ? [makeSeries(mainCurrency, combined)]
    : currencies.map((currencyCode, index) =>
        makeSeries(currencyCode, {
          accounts: perCurrency.map((rows) => rows[index].balance),
          liquid: perCurrency.map((rows) => rows[index].composition.LIQUID),
          investment: perCurrency.map((rows) => rows[index].composition.INVESTMENT),
          card: perCurrency.map((rows) => rows[index].composition.CREDIT_CARD),
          oweYou: perCurrency.map((rows) => rows[index].oweYouMinor),
          youOwe: perCurrency.map((rows) => rows[index].youOweMinor),
        }),
      );
  return {
    points: points.map(({ day }) => ({ day })),
    series,
    accounts: accounts.map((account) => {
      const balanceMinor = balanceAt(account, current);
      return {
        ...account,
        balanceMinor,
        mainMinor: convertTo(
          [{ currencyCode: account.currencyCode, amountMinor: balanceMinor }],
          usable,
          mainCurrency,
        ),
      };
    }),
  };
}

export const breakdownOrder: AccountKindName[] = ['LIQUID', 'CREDIT_CARD', 'INVESTMENT'];

/** How the groups sort and add up their Accounts, for one combined total or for each Currency. */
type GroupRules = {
  currencyOrder: (row: BalanceRow) => number;
  size: (row: BalanceRow) => number;
  totals: (accounts: BalanceRow[]) => NetWorthSeries[];
  share: (kind: AccountKindName) => number | null;
};

function groupRules(result: NetWorth): GroupRules {
  const { series } = result;
  if (combinedCurrency(result) === null)
    return {
      currencyOrder: (row) => series.findIndex((item) => item.currencyCode === row.currencyCode),
      size: (row) => Math.abs(row.balanceMinor),
      totals: (accounts) =>
        series.filter(({ currencyCode }) =>
          accounts.some((row) => row.currencyCode === currencyCode),
        ),
      share: () => null,
    };
  const [main] = series;
  return {
    currencyOrder: () => 0,
    size: (row) => Math.abs(row.mainMinor ?? row.balanceMinor),
    totals: () => series,
    share: (kind) => (main.totalMinor > 0 ? main.composition[kind] / main.totalMinor : null),
  };
}

/** An archived Account shows only when its balance is not zero, so the rows add up to the group total. */
export function worthGroups(result: NetWorth): WorthGroup[] {
  const rules = groupRules(result);
  const zeroLast = (row: BalanceRow) => Number(row.balanceMinor === 0);
  const shown = result.accounts
    .filter((row) => !row.archived || row.balanceMinor !== 0)
    .sort(
      (a, b) =>
        Number(a.archived) - Number(b.archived) ||
        zeroLast(a) - zeroLast(b) ||
        rules.currencyOrder(a) - rules.currencyOrder(b) ||
        rules.size(b) - rules.size(a) ||
        a.name.localeCompare(b.name),
    );
  return breakdownOrder.flatMap((kind) => {
    const accounts = shown.filter((row) => row.kind === kind);
    if (!accounts.length) return [];
    return [
      {
        kind,
        accounts,
        totals: rules.totals(accounts).map(({ currencyCode, composition }) => ({
          currencyCode,
          amountMinor: composition[kind],
        })),
        share: rules.share(kind),
      },
    ];
  });
}

/**
 * The sizes of the parts of the composition bar. The amount owed on Credit Cards takes its part
 * out of the Liquid part, so the two parts together show the money in Liquid Accounts.
 */
export function compositionBar({ LIQUID, CREDIT_CARD, INVESTMENT }: Composition): Composition {
  const owed = Math.max(0, -CREDIT_CARD);
  return {
    LIQUID: Math.max(0, LIQUID - owed),
    CREDIT_CARD: owed,
    INVESTMENT: Math.max(0, INVESTMENT),
  };
}

/** The Currency of the one combined total, or null when each Currency has its own total. */
export function combinedCurrency(result: NetWorth) {
  return result.series.length === 1 ? result.series[0].currencyCode : null;
}

type WaterfallTotal = { kind: 'start' | 'end'; atMinor: number };
type WaterfallChange = {
  kind: 'saved' | 'market' | 'other';
  fromMinor: number;
  toMinor: number;
};
export type WaterfallStep = WaterfallTotal | WaterfallChange;

export const isTotal = (step: WaterfallStep): step is WaterfallTotal => 'atMinor' in step;
export const stepChangeMinor = (step: WaterfallChange) => step.toMinor - step.fromMinor;

/**
 * How the total moved in a month: the start, the money saved (Income less spending), the market
 * (Valuations), the rest (Other), and the end. Other shows only when it is more than
 * `roundingMinor`. Amounts converted at a Display Rate can differ by that much after rounding.
 */
export function worthWaterfall({
  startMinor,
  endMinor,
  savedMinor,
  marketMinor,
  roundingMinor = 0,
}: {
  startMinor: number;
  endMinor: number;
  savedMinor: number;
  marketMinor: number;
  roundingMinor?: number;
}): WaterfallStep[] {
  const afterSaving = startMinor + savedMinor;
  const afterMarket = afterSaving + marketMinor;
  return [
    { kind: 'start', atMinor: startMinor },
    { kind: 'saved', fromMinor: startMinor, toMinor: afterSaving },
    { kind: 'market', fromMinor: afterSaving, toMinor: afterMarket },
    ...(Math.abs(endMinor - afterMarket) <= roundingMinor
      ? []
      : [{ kind: 'other' as const, fromMinor: afterMarket, toMinor: endMinor }]),
    { kind: 'end', atMinor: endMinor },
  ];
}

/** The amounts of a month in each Currency, before they become the totals of a series. */
export type MonthParts = {
  /** The total of the Accounts on the day before the month. */
  start: CurrencyTotal[];
  /** Income less spending in the month. */
  saved: CurrencyTotal[];
  /** The change of the Investments from Valuations in the month. */
  market: CurrencyTotal[];
  /** The usual month of spending, for each Currency that has enough history. */
  usual: CurrencyTotal[];
};

export function monthParts({
  dayBefore,
  savings,
  investments,
  spending,
  anchor,
}: {
  dayBefore: CurrencyTotal[];
  savings: RangeSavings[];
  investments: InvestmentReport;
  spending: SpendHistory;
  anchor: number;
}): MonthParts {
  const currencies = (rows: { currencyCode: string }[]) => [
    ...new Set(rows.map((row) => row.currencyCode)),
  ];
  return {
    start: dayBefore,
    saved: savings.map((row) => ({
      currencyCode: row.currencyCode,
      amountMinor: row.incomeMinor - row.expenseMinor,
    })),
    market: currencies(investments.balances).map((currencyCode) => ({
      currencyCode,
      amountMinor: investmentSplit(investments, currencyCode).months.at(-1)?.marketMinor ?? 0,
    })),
    usual: currencies(spending.rows).flatMap((currencyCode) => {
      const usual = againstUsualUpTo(spending.rows, spending.periods, anchor, currencyCode);
      return usual.status === 'ready'
        ? [{ currencyCode, amountMinor: usual.total.usualMinor }]
        : [];
    }),
  };
}

/**
 * The total of `rows` in `currencyCode`. With a `rate`, it converts the other Currencies when it
 * can. Otherwise only the rows in `currencyCode` count.
 */
export function totalInCurrency(
  rows: CurrencyTotal[],
  currencyCode: string,
  rate: DisplayRate | null,
) {
  return rowsInCurrency(rows, rate, currencyCode).rows.reduce(
    (sum, row) => sum + row.amountMinor,
    0,
  );
}

/**
 * The number of usual months of spending that the net Liquid money lasts, to one decimal place.
 * The net Liquid money is the balance of the Liquid Accounts less what the Credit Cards owe. With
 * no usual spending, null.
 */
export function runwayMonths(liquidNetMinor: number, usualMinor: number): number | null {
  if (usualMinor <= 0) return null;
  return Math.max(0, Math.round((liquidNetMinor / usualMinor) * 10) / 10);
}
