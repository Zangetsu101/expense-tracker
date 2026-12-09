import { formatMoney } from '@/lib/transaction-format';
import {
  daySections,
  type ListRow,
  type ListSection,
  type TotalPart,
} from '@/lib/transaction-list';
import type { DeckCard } from './deck.ts';
import { shortDay } from '@/lib/periods';
import { homePeriod, type PeriodSetting } from './period.ts';

/**
 * The card in view. Its Account (`null` for All accounts) sets which rows show.
 * Its face sets the rule for the totals: Pace counts spending, Trend the change of the balance.
 * It picks from each kind of card, so that a Trend card still has an Account.
 */
export type ListScope = DeckCard extends infer Card
  ? Card extends DeckCard
    ? Pick<Card, 'face' | 'accountId'>
    : never
  : never;

/** A span of days in the list. `end` is exclusive. */
export type ListPeriod = { start: number; end: number; label: string };
export type PeriodRows = { period: ListPeriod; rows: ListRow[] };

function add(totals: Map<string, number>, currency: string, minor: number) {
  totals.set(currency, (totals.get(currency) ?? 0) + minor);
}
const byCurrency = (totals: Map<string, number>) =>
  [...totals].sort(([a], [b]) => a.localeCompare(b));

/** Day totals show outgoing and incoming movements separately, with Transfers and excluded rows omitted. */
function paceTotals(rows: readonly ListRow[]): TotalPart[] {
  const spent = new Map<string, number>();
  const earned = new Map<string, number>();
  for (const row of rows) {
    if (row.excludeFromReport || row.type === 'TRANSFER') continue;
    add(row.type === 'EXPENSE' ? spent : earned, row.currencyCode, row.amountMinor);
  }
  const parts: TotalPart[] = [];
  if (spent.size)
    parts.push({
      text: `Spent ${byCurrency(spent)
        .map(([currency, minor]) => formatMoney('TRANSFER', minor, currency))
        .join(' ')}`,
      tone: 'muted',
    });
  if (earned.size)
    parts.push({
      text: byCurrency(earned)
        .map(([currency, minor]) => `+${formatMoney('TRANSFER', minor, currency)}`)
        .join(' '),
      tone: 'income',
    });
  return parts;
}

/** The rule of the Trend card: the change of the balance of one Account. */
function balanceTotals(rows: readonly ListRow[], accountId: number): TotalPart[] {
  const net = new Map<string, number>();
  for (const row of rows) {
    const out =
      row.type === 'EXPENSE' || (row.type === 'TRANSFER' && row.transferAccountId !== accountId);
    const intoTransfer = row.type === 'TRANSFER' && !out;
    let minor = row.amountMinor;
    if (out) minor = -row.amountMinor;
    else if (intoTransfer) minor = row.receivedAmountMinor ?? row.amountMinor;
    add(
      net,
      intoTransfer ? (row.destinationCurrencyCode ?? row.currencyCode) : row.currencyCode,
      minor,
    );
  }
  return byCurrency(net).map(([currency, minor]) => ({
    text: `${minor < 0 ? '−' : '+'}${formatMoney('TRANSFER', Math.abs(minor), currency)}`,
    tone: minor < 0 ? 'muted' : 'income',
  }));
}

/** Totals by the rule of the card above the list. */
export function listTotals(rows: readonly ListRow[], scope: ListScope): TotalPart[] {
  return scope.face === 'pace' ? paceTotals(rows) : balanceTotals(rows, scope.accountId);
}

/** The first period is the range of the cards. Each older period starts with a divider. */
export function listSections(periods: readonly PeriodRows[], scope: ListScope): ListSection[] {
  return periods.flatMap(({ period, rows }, index) => {
    const head: ListSection[] =
      index === 0
        ? []
        : [
            {
              key: `p${period.start}`,
              date: null,
              totals: [],
              data: [
                {
                  kind: 'divider',
                  label: period.label,
                  totals: rows.length
                    ? listTotals(rows, scope)
                    : [{ text: 'No change', tone: 'muted' }],
                },
              ],
            },
          ];
    if (!rows.length)
      head.push({
        key: `e${period.start}`,
        date: null,
        totals: [],
        data: [
          {
            kind: 'message',
            text: `No transactions in ${period.label}${index === 0 ? ' yet' : ''}.`,
          },
        ],
      });
    return [...head, ...daySections(rows, (dayRows) => listTotals(dayRows, scope))];
  });
}

export function searchPlaceholder(setting: PeriodSetting, label: string): string {
  let range = label;
  if (setting.range === 'week') range = 'this week';
  else if (setting.range === '90d') range = 'the last 90 days';
  return `Search transactions from ${range}`;
}

const yearOf = (day: number) => new Date(day * 86400000).getUTCFullYear();

/** The period `steps` before the range of the cards. Step 0 is the range of the cards. */
export function periodBack(setting: PeriodSetting, today: number, steps: number): ListPeriod {
  const current = homePeriod(setting, today);
  let period: ListPeriod = { start: current.start, end: current.end, label: current.label };
  for (let step = 0; step < steps; step++) {
    const older = homePeriod(setting, period.start - 1);
    const end = period.start;
    let label = older.label;
    if (older.rolling) label = `${shortDay(older.start)} – ${shortDay(end - 1)}`;
    else if (
      setting.range === 'month' &&
      setting.monthStart === 1 &&
      yearOf(older.start) !== yearOf(today)
    )
      label = `${label} ${yearOf(older.start)}`;
    period = { start: older.start, end, label };
  }
  return period;
}

/** The index in the section of the row of the Transaction `id`, or -1. */
export function rowIndex(section: ListSection, id: number): number {
  return section.data.findIndex((item) => item.kind === 'row' && item.row.id === id);
}
