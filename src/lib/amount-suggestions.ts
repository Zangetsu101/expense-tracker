import {
  categoryContribution,
  evidenceWeight,
  nearbyAmountLimit,
  type CategoryEvidence,
} from './category-prediction.ts';
import { formatAmountMinor, roundAmountMinor } from './amount.ts';

export type AmountSuggestion = {
  kind: 'completion' | 'match';
  amountMinor: number;
  categoryId: number;
  note: string;
  /** The Account with the most weight in the past rows of this card. The open Account wins a tie. */
  accountId: number;
};

type SuggestionWithoutAccount = Omit<AmountSuggestion, 'accountId'>;

type ScoredSuggestion = SuggestionWithoutAccount & {
  score: number;
  accountScores: Map<number, number>;
};

/**
 * Three past completions come before one past exact amount, and two do not.
 * A nearby amount 1% away comes before a completion.
 */
const completionWeight = 3.5;

/** Digits and a decimal point only. An operator or a sign shows a calculation. */
function isPlainAmount(keypadText: string) {
  return /^[\d.]+$/.test(keypadText);
}

export function suggestAmounts(
  history: CategoryEvidence[],
  keypadText: string,
  accountId: number,
  day: number,
): AmountSuggestion[] {
  if (!isPlainAmount(keypadText)) return [];
  const typedMinor = roundAmountMinor(keypadText);
  if (!(typedMinor > 0)) return [];
  history = history.filter((row) => row.day <= day);
  const noteCounts = new Map<string, number>();
  for (const row of history) {
    const key = noteKey(row.categoryId, row.note?.trim() ?? '');
    noteCounts.set(key, (noteCounts.get(key) ?? 0) + 1);
  }
  const groups = new Map<string, ScoredSuggestion>();
  for (const row of history) {
    const { amountMinor, categoryId } = row;
    const trimmed = row.note?.trim() ?? '';
    const note = trimmed && noteCounts.get(noteKey(categoryId, trimmed))! >= 2 ? trimmed : '';
    const distance = Math.abs(amountMinor - typedMinor) / Math.max(amountMinor, typedMinor);
    let suggestion: SuggestionWithoutAccount;
    let score: number;
    if (distance !== 0 && formatAmountMinor(amountMinor).startsWith(keypadText)) {
      suggestion = { kind: 'completion', amountMinor, categoryId, note };
      score = completionWeight * evidenceWeight(row, accountId, day);
    } else if (distance < nearbyAmountLimit) {
      suggestion = { kind: 'match', amountMinor: typedMinor, categoryId, note };
      score = categoryContribution(row, typedMinor, accountId, day);
    } else continue;
    const key = JSON.stringify(suggestion);
    const group = groups.get(key) ?? { ...suggestion, score: 0, accountScores: new Map() };
    group.score += score;
    group.accountScores.set(row.accountId, (group.accountScores.get(row.accountId) ?? 0) + score);
    groups.set(key, group);
  }
  return [...groups.values()]
    .sort((a, b) => b.score - a.score)
    .slice(0, 5)
    .map(({ score: _score, accountScores, ...suggestion }) => ({
      ...suggestion,
      accountId: usualAccountId(accountScores, accountId),
    }));
}

function usualAccountId(scores: Map<number, number>, openAccountId: number) {
  let best = openAccountId;
  for (const [id, score] of scores) if (score > (scores.get(best) ?? 0)) best = id;
  return best;
}

function noteKey(categoryId: number, note: string) {
  return `${categoryId}\n${note}`;
}
