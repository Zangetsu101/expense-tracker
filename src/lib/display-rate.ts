import { formatTransferRate } from './transfer-amounts.ts';

export type DisplayRate = { base: string; quote: string; rate: number };

export function validDisplayRate(value: DisplayRate): boolean {
  return (
    /^[A-Z]{3}$/.test(value.base) &&
    /^[A-Z]{3}$/.test(value.quote) &&
    value.base !== value.quote &&
    Number.isFinite(value.rate) &&
    value.rate > 0
  );
}

/** The rate when it is valid, or null. */
export function usableRate(rate: DisplayRate | null): DisplayRate | null {
  return rate && validDisplayRate(rate) ? rate : null;
}

/** Whether the rate converts between the only two Currencies. */
function convertsPair(rate: DisplayRate | null, currencies: Set<string>): boolean {
  const usable = usableRate(rate);
  return (
    currencies.size === 2 && !!usable && currencies.has(usable.base) && currencies.has(usable.quote)
  );
}

/**
 * Whether a link to set a Display Rate helps: the accounts use exactly two Currencies, and no
 * saved rate converts them. With three or more Currencies, no single rate can combine them.
 */
export function needsDisplayRate(currencies: Iterable<string>, rate: DisplayRate | null): boolean {
  const set = new Set(currencies);
  return set.size === 2 && !convertsPair(rate, set);
}

/** The rate before the user changes it. `rate` is null when the field starts empty. */
export type DisplayRateStart = { base: string; quote: string; rate: number | null };

/**
 * What the Display Rate setting offers for the Currencies of the accounts.
 *
 * - `hidden`: one Currency and no saved rate, so there is nothing to combine or remove.
 * - `disabled`: three or more Currencies, which one rate cannot combine.
 * - `active`: the sheet starts on `start`. With two Currencies, the start is the saved rate
 *   when it converts them. Otherwise it is "1 other = x main" with no number. `unused` lists
 *   the Currencies of the saved rate that no account uses.
 */
export function displayRateSetting(
  currencies: Iterable<string>,
  mainCurrency: string,
  rate: DisplayRate | null,
):
  | { kind: 'hidden' }
  | { kind: 'disabled' }
  | { kind: 'active'; start: DisplayRateStart; unused: string[] } {
  const set = new Set(currencies);
  const saved = usableRate(rate);
  if (set.size > 2) return { kind: 'disabled' };
  if (set.size < 2 && !saved) return { kind: 'hidden' };
  const unused = saved ? [saved.base, saved.quote].filter((code) => !set.has(code)) : [];
  if (set.size < 2) return { kind: 'active', start: saved!, unused };
  if (convertsPair(saved, set)) return { kind: 'active', start: saved!, unused };
  const [first, second] = [...set].sort();
  const quote = set.has(mainCurrency) ? mainCurrency : first;
  const base = quote === first ? second : first;
  return { kind: 'active', start: { base, quote, rate: null }, unused };
}

/** The amount of the other Currency of the rate for one `base`. */
export function rateFor(rate: DisplayRate, base: string): number {
  return rate.base === base ? rate.rate : 1 / rate.rate;
}

/** The rate for the other direction, with 6 significant digits, so that two flips give the start value. */
export function invertRate(rate: number): number {
  return Number((1 / rate).toPrecision(6));
}

/** A typed rate, or null unless the text is a plain number above zero. */
export function parseRate(text: string): number | null {
  if (!/^\d*\.?\d*$/.test(text)) return null;
  const rate = Number(text);
  return text !== '.' && Number.isFinite(rate) && rate > 0 ? rate : null;
}

/** The rate as the Transfer form shows it: "1 USD = 122.50 BDT". */
export function formatDisplayRate(rate: DisplayRate): string {
  return `1 ${rate.base} = ${formatTransferRate(rate.rate)} ${rate.quote}`;
}

export function combinedMinor(
  rows: { currencyCode: string; amountMinor: number }[],
  rate: DisplayRate | null,
): number | null {
  const currencies = new Set(rows.map((row) => row.currencyCode));
  if (currencies.size === 0) return null;
  if (currencies.size === 1) return rows.reduce((sum, row) => sum + row.amountMinor, 0);
  if (
    !rate ||
    !validDisplayRate(rate) ||
    currencies.size !== 2 ||
    !currencies.has(rate.base) ||
    !currencies.has(rate.quote)
  )
    return null;
  const total = rows.reduce(
    (sum, row) => sum + row.amountMinor * (row.currencyCode === rate.base ? 1 : 1 / rate.rate),
    0,
  );
  return Number.isSafeInteger(Math.round(total)) ? Math.round(total) : null;
}

export function combinedCategorySpending(
  rows: {
    categoryId: number | null;
    categoryName: string | null;
    currencyCode: string;
    amountMinor: number;
  }[],
  rate: DisplayRate | null,
) {
  if (
    !rate ||
    !validDisplayRate(rate) ||
    rows.some((row) => row.currencyCode !== rate.base && row.currencyCode !== rate.quote)
  )
    return [];
  const totals = new Map<
    number | null,
    { categoryId: number | null; categoryName: string | null; amountMinor: number }
  >();
  for (const row of rows) {
    const prior = totals.get(row.categoryId);
    const amountMinor =
      (prior?.amountMinor ?? 0) +
      row.amountMinor / (row.currencyCode === rate.base ? 1 : rate.rate);
    if (!Number.isSafeInteger(Math.round(amountMinor))) return [];
    totals.set(row.categoryId, {
      categoryId: row.categoryId,
      categoryName: row.categoryName,
      amountMinor,
    });
  }
  return [...totals.values()]
    .map((row) => ({ ...row, amountMinor: Math.round(row.amountMinor) }))
    .sort((a, b) => b.amountMinor - a.amountMinor);
}

/**
 * The sum of the amounts in the target Currency. A Display Rate of `rate` means one `base` equals
 * `rate` of `quote`. Returns null when an amount cannot be converted.
 */
export function convertTo(
  rows: { currencyCode: string; amountMinor: number }[],
  rate: DisplayRate | null,
  target: string,
): number | null {
  const total = convertToUnrounded(rows, rate, target);
  return total === null ? null : Math.round(total);
}

/** The converted sum before rounding to a whole minor unit. */
export function convertToUnrounded(
  rows: { currencyCode: string; amountMinor: number }[],
  rate: DisplayRate | null,
  target: string,
): number | null {
  let total = 0;
  for (const row of rows) {
    if (row.currencyCode === target) total += row.amountMinor;
    else if (rate && row.currencyCode === rate.base && target === rate.quote)
      total += row.amountMinor * rate.rate;
    else if (rate && row.currencyCode === rate.quote && target === rate.base)
      total += row.amountMinor / rate.rate;
    else return null;
  }
  return total;
}

/**
 * The rows in the target Currency. The Display Rate converts the other Currencies. When it
 * cannot convert a row, only the rows in the target Currency stay, and `leftOutOthers` is true.
 */
export function rowsInCurrency<R extends { currencyCode: string; amountMinor: number }>(
  rows: R[],
  rate: DisplayRate | null,
  target: string,
): { rows: R[]; leftOutOthers: boolean } {
  const usable = usableRate(rate);
  const converted: R[] = [];
  for (const row of rows) {
    const amountMinor = convertTo([row], usable, target);
    if (amountMinor === null)
      return { rows: rows.filter((item) => item.currencyCode === target), leftOutOthers: true };
    converted.push({ ...row, currencyCode: target, amountMinor });
  }
  return { rows: converted, leftOutOthers: false };
}
