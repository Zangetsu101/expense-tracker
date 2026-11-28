import {
  categoryContribution,
  evidenceWeight,
  type CategoryEvidence,
} from './category-prediction.ts';

export type AmountSuggestion = {
  kind: 'completion' | 'match';
  amountMinor: number;
  categoryId: number;
  note: string;
};

/**
 * A completion counts less than an exact amount (9) and more than a nearby one (1 to 4).
 * Three past completions therefore come before one past exact amount.
 */
const completionStrength = 3.5;

export function suggestAmounts(
  history: CategoryEvidence[],
  /** The text in the amount keypad. */
  typed: string,
  accountId: number,
  day: number,
): AmountSuggestion[] {
  // Operators or a sign mean that the keypad holds a calculation, not an amount.
  if (!/^[\d.]+$/.test(typed)) return [];
  const typedMinor = Math.round(Number(typed) * 100);
  if (!(typedMinor > 0)) return [];
  history = history.filter((row) => row.day <= day);
  const noteCounts = new Map<string, number>();
  for (const row of history) {
    const key = noteKey(row.categoryId, row.note?.trim() ?? '');
    noteCounts.set(key, (noteCounts.get(key) ?? 0) + 1);
  }
  const groups = new Map<string, AmountSuggestion & { score: number }>();
  for (const row of history) {
    const { amountMinor, categoryId } = row;
    const trimmed = row.note?.trim() ?? '';
    const note = trimmed && noteCounts.get(noteKey(categoryId, trimmed))! >= 2 ? trimmed : '';
    const distance = Math.abs(amountMinor - typedMinor) / Math.max(amountMinor, typedMinor);
    let suggestion: AmountSuggestion;
    let score: number;
    if (distance !== 0 && (amountMinor / 100).toFixed(2).startsWith(typed)) {
      suggestion = { kind: 'completion', amountMinor, categoryId, note };
      score = completionStrength * evidenceWeight(row, accountId, day);
    } else if (distance < 0.1) {
      suggestion = { kind: 'match', amountMinor: typedMinor, categoryId, note };
      score = categoryContribution(row, typedMinor, accountId, day);
    } else continue;
    const key = JSON.stringify(suggestion);
    const group = groups.get(key) ?? { ...suggestion, score: 0 };
    group.score += score;
    groups.set(key, group);
  }
  return [...groups.values()]
    .sort((a, b) => b.score - a.score)
    .slice(0, 5)
    .map(({ score: _score, ...suggestion }) => suggestion);
}

function noteKey(categoryId: number, note: string) {
  return `${categoryId}\n${note}`;
}
