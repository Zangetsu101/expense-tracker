import { notifyDataChanged } from './data-changes.ts';
import type { SQLiteDatabase } from 'expo-sqlite';
import { database, epochDay } from './database';
import {
  addTransactionTags,
  parseQuickAddTags,
  readTransactionTags,
  replaceTransactionTags,
} from './tag-store';
import { accountTransactions, insertTransaction, updateTransaction } from './ledger-store.ts';

export type EditableTransfer = {
  id: number;
  type: 'TRANSFER';
  receivedAmountMinor: number | null;
  amountMinor: number;
  date: number;
  fromAccountId: number;
  fromAccountName: string;
  toAccountId: number;
  toAccountName: string;
  currencyCode: string;
  destinationCurrencyCode: string;
  tags: { id: number; name: string }[];
  note: string | null;
};

type TransferInput = {
  receivedAmountMinor?: number | null;
  amountMinor: number;
  fromAccountId: number;
  toAccountId: number;
  note: string | null;
};

function validateTransfer(input: TransferInput) {
  if (!Number.isSafeInteger(input.amountMinor) || input.amountMinor <= 0)
    throw new Error('Enter a positive amount.');
  if (
    !Number.isSafeInteger(input.fromAccountId) ||
    !Number.isSafeInteger(input.toAccountId) ||
    input.fromAccountId <= 0 ||
    input.toAccountId <= 0 ||
    input.fromAccountId === input.toAccountId
  ) {
    throw new Error('Select two different accounts.');
  }
}

/** The two sides of a Transfer. A Transfer in one Currency receives the paid amount. */
function sides(input: TransferInput, received: number | null) {
  return {
    from: { accountId: input.fromAccountId, amountMinor: input.amountMinor },
    to: { accountId: input.toAccountId, amountMinor: received ?? input.amountMinor },
  };
}

async function receivedAmount(tx: Pick<SQLiteDatabase, 'getAllAsync'>, input: TransferInput) {
  const accounts = await tx.getAllAsync<{ id: number; currencyCode: string }>(
    'SELECT id, currencyCode FROM accounts WHERE id IN (?, ?)',
    [input.fromAccountId, input.toAccountId],
  );
  if (accounts.length !== 2) throw new Error('Account not found.');
  if (accounts[0].currencyCode === accounts[1].currencyCode) return null;
  if (!Number.isSafeInteger(input.receivedAmountMinor) || (input.receivedAmountMinor ?? 0) <= 0)
    throw new Error('Enter a positive amount received.');
  return input.receivedAmountMinor!;
}

export async function addTransfer(input: TransferInput & { date?: Date; tagText?: string }) {
  const date = input.date ?? new Date();
  if (!Number.isFinite(date.getTime()) || epochDay(date) > epochDay(new Date()))
    throw new Error('Choose today or a past date.');
  const tags = input.tagText?.trim() ? parseQuickAddTags(input.tagText) : [];
  validateTransfer(input);
  const db = await database();
  let id = 0;
  await db.withExclusiveTransactionAsync(async (tx) => {
    const received = await receivedAmount(tx, input);
    id = await insertTransaction(tx, {
      kind: 'TRANSFER',
      date: epochDay(date),
      note: input.note?.trim() || null,
      ...sides(input, received),
    });
    await addTransactionTags(tx, id, tags);
  });
  notifyDataChanged({
    id,
    date: epochDay(date),
    accountIds: [input.fromAccountId, input.toAccountId],
  });
}

const transferRead = `SELECT t.id, t.type, t.amountMinor, t.receivedAmountMinor, t.date,
  t.accountId AS fromAccountId, f.name AS fromAccountName, t.transferAccountId AS toAccountId,
  d.name AS toAccountName, f.currencyCode, d.currencyCode AS destinationCurrencyCode, t.note
  FROM ${accountTransactions} t JOIN accounts f ON f.id = t.accountId
  JOIN accounts d ON d.id = t.transferAccountId
  WHERE t.id = ? AND t.type = 'TRANSFER'`;

export async function loadTransfer(id: number): Promise<EditableTransfer | null> {
  if (!Number.isSafeInteger(id) || id <= 0) throw new Error('Invalid transaction ID.');
  const db = await database();
  const row = await db.getFirstAsync<Omit<EditableTransfer, 'tags'>>(transferRead, [id]);
  return row && { ...row, tags: await readTransactionTags(db, id) };
}

export async function saveTransferEdit(
  original: EditableTransfer,
  input: TransferInput & { date: number; tagText?: string },
) {
  validateTransfer(input);
  if (!Number.isSafeInteger(input.date) || input.date < 0 || input.date > epochDay(new Date()))
    throw new Error('Choose today or a past date.');
  const tagsChanged =
    input.tagText !== undefined &&
    input.tagText !== original.tags.map(({ name }) => name).join(', ');
  const tags = tagsChanged && input.tagText?.trim() ? parseQuickAddTags(input.tagText) : [];
  const db = await database();
  await db.withExclusiveTransactionAsync(async (tx) => {
    const [current, currentTags] = await Promise.all([
      tx.getFirstAsync<Omit<EditableTransfer, 'tags'>>(transferRead, [original.id]),
      readTransactionTags(tx, original.id),
    ]);
    if (
      !current ||
      current.amountMinor !== original.amountMinor ||
      current.date !== original.date ||
      current.fromAccountId !== original.fromAccountId ||
      current.toAccountId !== original.toAccountId ||
      current.note !== original.note ||
      current.receivedAmountMinor !== (original.receivedAmountMinor ?? null) ||
      JSON.stringify(currentTags) !== JSON.stringify(original.tags)
    )
      throw new Error('Transaction was changed or removed. Reload before saving.');
    const received = await receivedAmount(tx, input);
    await updateTransaction(tx, {
      id: original.id,
      kind: 'TRANSFER',
      date: input.date,
      note: input.note?.trim() || null,
      ...sides(input, received),
    });
    if (tagsChanged) await replaceTransactionTags(tx, original.id, tags);
  });
  notifyDataChanged();
}
