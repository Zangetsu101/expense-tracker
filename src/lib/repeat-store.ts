import type { SQLiteDatabase } from 'expo-sqlite';
import type { Repeat, RepeatKey } from './repeats.ts';

type Queries = Pick<SQLiteDatabase, 'getAllAsync' | 'runAsync'>;

export type RepeatChoice = Repeat & { choice: 'CONFIRMED' | 'DISMISSED' };
/** A choice for a repeat. `null` removes the choice. */
export type RepeatDecision = RepeatChoice['choice'] | null;

const keyMatch = 'IFNULL(categoryId, 0) = IFNULL(?, 0) AND noteKey = ? AND currencyCode = ?';
const keyParams = (key: RepeatKey) => [key.categoryId, key.noteKey, key.currencyCode];

/** The confirmed and dismissed repeats, with the name of their Category today. */
export function readRepeatChoices(db: Queries): Promise<RepeatChoice[]> {
  return db.getAllAsync<RepeatChoice>(
    `SELECT r.categoryId, r.noteKey, r.currencyCode, r.name, c.name AS categoryName,
      r.usualMinor, r.usualOffset, r.choice
    FROM repeat_choices r LEFT JOIN categories c ON c.id = r.categoryId
    ORDER BY r.usualOffset, r.name`,
  );
}

export async function saveRepeatChoice(
  db: Queries,
  repeat: Repeat,
  choice: RepeatChoice['choice'],
) {
  await removeRepeatChoice(db, repeat);
  await db.runAsync(
    `INSERT INTO repeat_choices
      (categoryId, noteKey, currencyCode, choice, name, usualMinor, usualOffset)
    VALUES (?, ?, ?, ?, ?, ?, ?)`,
    [...keyParams(repeat), choice, repeat.name, repeat.usualMinor, repeat.usualOffset],
  );
}

export async function removeRepeatChoice(db: Queries, key: RepeatKey) {
  await db.runAsync(`DELETE FROM repeat_choices WHERE ${keyMatch}`, keyParams(key));
}
