import type { SQLiteDatabase } from 'expo-sqlite';

export type LineItem = { id?: number; name: string; amountMinor: number; quantity: number | null };

export function validateLineItems(items: LineItem[]) {
  const ids = new Set<number>();
  for (const item of items) {
    if (item.id !== undefined) {
      if (!Number.isSafeInteger(item.id) || item.id <= 0 || ids.has(item.id))
        throw new Error('Invalid line item ID.');
      ids.add(item.id);
    }
    if (!item.name.trim()) throw new Error('Line item name is required.');
    if (!Number.isSafeInteger(item.amountMinor))
      throw new Error('Line item amount must be a safe integer.');
    if (item.quantity !== null && (!Number.isFinite(item.quantity) || item.quantity <= 0))
      throw new Error('Line item quantity must be positive and finite.');
  }
}

export function readLineItems(db: Pick<SQLiteDatabase, 'getAllAsync'>, id: number) {
  return db.getAllAsync<Required<LineItem>>(
    'SELECT id, name, amountMinor, quantity FROM line_items WHERE transactionId = ? ORDER BY id',
    [id],
  );
}

export async function insertLineItems(
  db: Pick<SQLiteDatabase, 'runAsync'>,
  id: number,
  items: LineItem[],
) {
  // Retain existing IDs before SQLite assigns IDs to new Line Items.
  for (const item of items.filter((entry) => entry.id !== undefined)) {
    await db.runAsync(
      'INSERT INTO line_items (id, transactionId, name, amountMinor, quantity) VALUES (?, ?, ?, ?, ?)',
      [item.id!, id, item.name.trim(), item.amountMinor, item.quantity],
    );
  }
  for (const item of items.filter((entry) => entry.id === undefined)) {
    await db.runAsync(
      'INSERT INTO line_items (transactionId, name, amountMinor, quantity) VALUES (?, ?, ?, ?)',
      [id, item.name.trim(), item.amountMinor, item.quantity],
    );
  }
}
