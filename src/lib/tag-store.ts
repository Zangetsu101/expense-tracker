import type * as SQLite from 'expo-sqlite';
import type { TagCount } from './tag-entry.ts';

export async function findOrCreateTag(
  tx: Pick<SQLite.SQLiteDatabase, 'getFirstAsync' | 'runAsync'>,
  name: string,
): Promise<number> {
  const existing = await tx.getFirstAsync<{ id: number }>(
    'SELECT id FROM tags WHERE name = ? COLLATE NOCASE ORDER BY id LIMIT 1',
    [name],
  );
  return (
    existing?.id ??
    (await tx.runAsync('INSERT INTO tags (name) VALUES (?)', [name])).lastInsertRowId
  );
}

export const MAX_QUICK_ADD_TAGS = 20;

export function parseQuickAddTags(text: string): string[] {
  const parts = text.split(',');
  if (parts.length > MAX_QUICK_ADD_TAGS) throw new Error(`Use at most ${MAX_QUICK_ADD_TAGS} tags.`);
  const names: string[] = [];
  const seen = new Set<string>();
  for (const part of parts) {
    const name = part.trim();
    if (!name) throw new Error('Remove empty tags.');
    const key = name.toLowerCase();
    if (!seen.has(key)) {
      names.push(name);
      seen.add(key);
    }
  }
  return names;
}

export function formatTagText(tags: readonly { name: string }[]): string {
  return tags.map(({ name }) => name).join(', ');
}

export function parseChangedTagText(
  original: readonly { name: string }[],
  tagText: string | undefined,
): { changed: boolean; names: string[] } {
  const changed = tagText !== undefined && tagText !== formatTagText(original);
  return {
    changed,
    names: changed && tagText.trim() ? parseQuickAddTags(tagText) : [],
  };
}

export async function addTransactionTags(
  tx: Pick<SQLite.SQLiteDatabase, 'getFirstAsync' | 'runAsync'>,
  transactionId: number,
  names: string[],
) {
  for (const name of names) {
    const tagId = await findOrCreateTag(tx, name);
    await tx.runAsync('INSERT INTO transaction_tags (transactionId, tagId) VALUES (?, ?)', [
      transactionId,
      tagId,
    ]);
  }
}

export function readTransactionTags(db: Pick<SQLite.SQLiteDatabase, 'getAllAsync'>, id: number) {
  return db.getAllAsync<{ id: number; name: string }>(
    `SELECT tags.id, tags.name FROM tags
    JOIN transaction_tags tt ON tt.tagId = tags.id WHERE tt.transactionId = ? ORDER BY tags.id`,
    [id],
  );
}

export async function replaceTransactionTags(
  db: Pick<SQLite.SQLiteDatabase, 'getFirstAsync' | 'runAsync'>,
  id: number,
  names: string[],
) {
  await db.runAsync('DELETE FROM transaction_tags WHERE transactionId = ?', [id]);
  await addTransactionTags(db, id, names);
}

/** Every tag with the count of its Transactions, the most used first, then by name. */
export function readTagCounts(db: Pick<SQLite.SQLiteDatabase, 'getAllAsync'>) {
  return db.getAllAsync<TagCount>(
    `SELECT tags.id, tags.name, COUNT(tt.transactionId) AS count FROM tags
    LEFT JOIN transaction_tags tt ON tt.tagId = tags.id
    GROUP BY tags.id ORDER BY count DESC, tags.name COLLATE NOCASE, tags.id`,
  );
}
