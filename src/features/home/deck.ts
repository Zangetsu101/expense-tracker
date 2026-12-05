import type { AccountKind } from '@/lib/account-kind';
import type { CardBill } from '@/lib/credit-cards';
/** A Credit Card on Home also carries its Bill. */
type DeckKind =
  | Exclude<AccountKind, { kind: 'CREDIT_CARD' }>
  | (Extract<AccountKind, { kind: 'CREDIT_CARD' }> & { bill: CardBill });
/** The fields of an Account on Home that do not depend on its kind. */
export type DeckAccountFields = {
  id: number;
  name: string;
  currencyCode: string;
  isFavorite: number;
  balanceMinor: number;
  /** The local date of the newest Transaction in or out of the Account. */
  lastUsedDay: number | null;
};
export type DeckAccount = DeckAccountFields & DeckKind;
/** An Account that is a Credit Card. */
export type CreditCardAccount = Extract<DeckAccount, { kind: 'CREDIT_CARD' }>;
export const isCreditCard = (account: DeckAccount): account is CreditCardAccount =>
  account.kind === 'CREDIT_CARD';

/** A card sets the Account scope of Home. A null scope is All accounts. */
export type DeckCard =
  | { face: 'pace'; accountId: number | null; account: DeckAccount | null }
  | { face: 'trend'; accountId: number; account: DeckAccount };

/**
 * All accounts first, then the favorite, then the most recently used Accounts, then the rest by name.
 * With one Account, its card takes the Pace face because no Transfers can distort it.
 */
export function deckCards(accounts: DeckAccount[]): DeckCard[] {
  if (accounts.length === 1)
    return [{ accountId: accounts[0].id, account: accounts[0], face: 'pace' }];
  const ordered = [...accounts].sort(
    (a, b) =>
      b.isFavorite - a.isFavorite ||
      (b.lastUsedDay ?? -Infinity) - (a.lastUsedDay ?? -Infinity) ||
      a.name.localeCompare(b.name) ||
      a.id - b.id,
  );
  return [
    { accountId: null, account: null, face: 'pace' },
    ...ordered.map((account) => ({ accountId: account.id, account, face: 'trend' as const })),
  ];
}

/** The position of the card for an Account. A missing Account, such as a deleted one, gives the first card. */
export function cardIndex(cards: DeckCard[], accountId: number | null): number {
  return Math.max(
    0,
    cards.findIndex((card) => card.accountId === accountId),
  );
}

export type PageDot = { index: number; active: boolean; size: 'full' | 'medium' | 'small' };

const maxDots = 7;

function dotSize(fromEdge: number): PageDot['size'] {
  if (fromEdge === 0) return 'small';
  return fromEdge === 1 ? 'medium' : 'full';
}

/** At most seven dots. Dots at an edge get smaller when more cards are past that edge. */
export function pageDots(count: number, activeIndex: number): PageDot[] {
  if (count < 2) return [];
  const from = Math.max(0, Math.min(activeIndex - 3, count - maxDots));
  const to = Math.min(count, from + maxDots);
  const dots: PageDot[] = [];
  for (let index = from; index < to; index++) {
    const fromEdge = Math.min(
      from > 0 ? index - from : Infinity,
      to < count ? to - 1 - index : Infinity,
    );
    dots.push({ index, active: index === activeIndex, size: dotSize(fromEdge) });
  }
  return dots;
}
