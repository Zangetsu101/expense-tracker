export type CategoryEvidence = {
  categoryId: number;
  accountId: number;
  amountMinor: number;
  day: number;
  note: string | null;
};

/** The weight of a past amount that equals the typed amount. */
export const exactAmountWeight = 9;
/** A past amount nearer than this part of the larger amount is a nearby amount. */
export const nearbyAmountLimit = 0.1;
/** The weight of a past amount just next to the typed amount. It falls to 1 at the nearby limit. */
const nearbyAmountWeight = 4;

export function categoryContribution(
  row: CategoryEvidence,
  amountMinor: number,
  accountId: number,
  day: number,
) {
  const distance = Math.abs(row.amountMinor - amountMinor) / Math.max(row.amountMinor, amountMinor);
  const amountWeight =
    distance === 0
      ? exactAmountWeight
      : 1 + (nearbyAmountWeight - 1) * Math.max(0, 1 - distance / nearbyAmountLimit);
  return evidenceWeight(row, accountId, day) * amountWeight;
}

/** Recent history and history from the same Account count more. */
export function evidenceWeight(row: CategoryEvidence, accountId: number, day: number) {
  return 2 ** (-(day - row.day) / 90) * (row.accountId === accountId ? 2 : 1);
}

// Input order supplies the existing recent-first fallback, including score ties.
export function rankCategoryIds(
  ids: number[],
  history: CategoryEvidence[],
  amountMinor: number,
  accountId: number,
  day: number,
) {
  const scores = new Map(ids.map((id) => [id, 0]));
  if (!Number.isSafeInteger(amountMinor) || amountMinor <= 0) return ids;
  for (const row of history) {
    if (row.day > day || !scores.has(row.categoryId)) continue;
    scores.set(
      row.categoryId,
      scores.get(row.categoryId)! + categoryContribution(row, amountMinor, accountId, day),
    );
  }
  return [...ids].sort((a, b) => scores.get(b)! - scores.get(a)!);
}
