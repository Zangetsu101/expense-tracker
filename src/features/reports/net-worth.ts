import type { AccountKind, AccountKindName } from '@/lib/account-kind';
import type { InvestmentBalance } from '@/lib/investments';
import { byMainCurrency } from '@/lib/currency';
import { convertTo, convertToUnrounded, usableRate, type DisplayRate } from '@/lib/display-rate';
import type { LendingEntry } from '@/lib/lending';
import { lendingTotals } from '@/lib/lending-totals';
import { monthEndDay, monthIndex, type MonthIndex } from '@/lib/periods';

export type NetWorthAccount = {
  id: number;
  name: string;
  currencyCode: string;
  openingBalanceMinor: number;
  investment?: InvestmentBalance;
  /** 1 for an archived Account. Its history stays in net worth. */
  archived?: number;
} & AccountKind;
export type WorthKind = 'liquid' | 'investment' | 'card';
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
export type NetWorthSpan = 6 | 12 | 'all';
export type Composition = Record<WorthKind, number>;
export type BalanceRow = NetWorth['accounts'][number];
export type WorthGroup = {
  kind: WorthKind;
  /** The total in each Currency that has an Account in the group. */
  totals: { currencyCode: string; amountMinor: number }[];
  /** The part of net worth, or null when each Currency has its own total or net worth is zero or less. */
  share: number | null;
  accounts: BalanceRow[];
};

/** The part of the net worth composition that each Account kind adds to. */
export const compositionPart = {
  LIQUID: 'liquid',
  INVESTMENT: 'investment',
  CREDIT_CARD: 'card',
} as const satisfies Record<AccountKindName, keyof NetWorthSeries['composition']>;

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

/** Net worth at each month end for the last `span` months, or from the first month with activity. */
export function netWorth(input: NetWorthInput, span: NetWorthSpan): NetWorth {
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
      const composition = { liquid: 0, investment: 0, card: 0 };
      for (const account of accounts) {
        if (account.currencyCode === currencyCode)
          composition[compositionPart[account.kind]] += balanceAt(account, month);
      }
      return {
        currencyCode,
        balance: composition.liquid + composition.investment + composition.card,
        ...composition,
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
    liquid: inMain((row) => row.liquid, convertToUnrounded),
    investment: inMain((row) => row.investment, convertToUnrounded),
    card: inMain((row) => row.card, convertToUnrounded),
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
    composition: { liquid: liquid.at(-1)!, investment: investment.at(-1)!, card: card.at(-1)! },
    withLending: balances.map((value, k) => value + oweYou[k] - youOwe[k]),
    totalMinor: balances.at(-1)!,
    lending: { oweYouMinor: oweYou.at(-1)!, youOweMinor: youOwe.at(-1)! },
  });
  const series = ready(combined)
    ? [makeSeries(mainCurrency, combined)]
    : currencies.map((currencyCode, index) =>
        makeSeries(currencyCode, {
          accounts: perCurrency.map((rows) => rows[index].balance),
          liquid: perCurrency.map((rows) => rows[index].liquid),
          investment: perCurrency.map((rows) => rows[index].investment),
          card: perCurrency.map((rows) => rows[index].card),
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

export const breakdownOrder: WorthKind[] = ['liquid', 'card', 'investment'];

/** How the groups sort and add up their Accounts, for one combined total or for each Currency. */
type GroupRules = {
  currencyOrder: (row: BalanceRow) => number;
  size: (row: BalanceRow) => number;
  totals: (accounts: BalanceRow[]) => NetWorthSeries[];
  share: (kind: WorthKind) => number | null;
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
        (a.archived ?? 0) - (b.archived ?? 0) ||
        zeroLast(a) - zeroLast(b) ||
        rules.currencyOrder(a) - rules.currencyOrder(b) ||
        rules.size(b) - rules.size(a) ||
        a.name.localeCompare(b.name),
    );
  return breakdownOrder.flatMap((kind) => {
    const accounts = shown.filter((row) => compositionPart[row.kind] === kind);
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
export function compositionBar({ liquid, card, investment }: Composition): Composition {
  const owed = Math.max(0, -card);
  return {
    liquid: Math.max(0, liquid - owed),
    card: owed,
    investment: Math.max(0, investment),
  };
}

/** The Currency of the one combined total, or null when each Currency has its own total. */
export function combinedCurrency(result: NetWorth) {
  return result.series.length === 1 ? result.series[0].currencyCode : null;
}
