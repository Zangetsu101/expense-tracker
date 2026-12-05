import { canFillRole } from './account-roles.ts';
import type { AccountKindName } from './account-kind.ts';

/** The Currency of the Cash Account that a new install creates. */
export const defaultCurrencyCode = 'BDT';

/** The Currency of the favorite Account, or of the first Account when none is the favorite. */
export function mainCurrencyOf(accounts: { currencyCode: string; isFavorite: number }[]): string {
  const favorite = accounts.find((account) => account.isFavorite) ?? accounts[0];
  return favorite?.currencyCode ?? defaultCurrencyCode;
}

/** The short symbol of a Currency. */
export function currencySymbol(currency: string): string {
  if (currency === 'BDT') return '৳';
  if (currency === 'USD') return '$';
  return `${currency} `;
}

/** A sort order that puts the main Currency first and the other Currencies in code order. */
export function byMainCurrency(main: string) {
  return (a: string, b: string) => Number(b === main) - Number(a === main) || a.localeCompare(b);
}

/**
 * Active Accounts and their main Currency. Also the unique Currencies of the Accounts that the
 * Display Rate covers, sorted with main first.
 */
export function activeCurrencySummary<
  T extends { currencyCode: string; isFavorite: number; kind: AccountKindName; archived?: number },
>(accounts: T[]) {
  const active = accounts.filter((account) => !account.archived);
  const mainCurrency = mainCurrencyOf(active);
  const covered = accounts.filter((account) => canFillRole('displayRate', account));
  const currencies = [...new Set(covered.map((account) => account.currencyCode))].sort(
    byMainCurrency(mainCurrency),
  );
  return { active, mainCurrency, currencies };
}
