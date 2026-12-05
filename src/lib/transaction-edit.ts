import type { SQLiteDatabase } from 'expo-sqlite';
import { accountRoleSql } from './account-roles.ts';
import { notifyDataChanged } from './data-changes.ts';
import { lendingEditWarnings, type LendingResult } from './lending.ts';
import { database, epochDay } from './database';
import type { LendingLabel } from './transaction-format';
import { parseChangedTagText, readTransactionTags, replaceTransactionTags } from './tag-store';
import { accountTransactions, updateTransaction } from './ledger-store.ts';
import { insertLineItems, readLineItems, validateLineItems, type LineItem } from './line-items.ts';
import type { LendingAction, ReimbursementRow, Transaction } from './ledger.ts';
import { validateReimbursement, type SplitShare } from './reimbursements.ts';

export type { LineItem } from './line-items.ts';
type ReimbursementLink = Omit<ReimbursementRow, 'transactionId'>;
type Payment = ReimbursementRow & { date: number; amountMinor: number };
type Reader = Pick<SQLiteDatabase, 'getAllAsync' | 'getFirstAsync'>;

export type EditableTransaction = LendingLabel & {
  id: number;
  type: 'EXPENSE' | 'INCOME';
  kind: 'EXPENSE' | 'INCOME' | 'REIMBURSEMENT' | 'LENDING';
  amountMinor: number;
  date: number;
  accountId: number;
  personId?: number | null;
  categoryId: number | null;
  accountName: string;
  currencyCode: string;
  categoryName: string | null;
  note: string | null;
  excludeFromReport: number;
  reportExclusionLocked: number;
  dividendInvestmentName?: string | null;
  tags: { id: number; name: string }[];
  lineItems: LineItem[];
  shares: (SplitShare & { name: string })[];
  payments: Payment[];
  reimbursement: ReimbursementLink | null;
};

const editableRead = `SELECT t.id, t.type, t.kind, t.amountMinor, t.date, t.accountId, t.categoryId,
  a.name AS accountName, a.currencyCode, c.name AS categoryName, t.note, t.excludeFromReport,
  t.personId, t.lendingKind, person.name AS personName,
  CASE WHEN t.kind = 'LENDING' THEN 1 ELSE 0 END AS reportExclusionLocked,
  (SELECT a.name FROM investment_dividends d JOIN accounts a ON a.id = d.investmentAccountId
    WHERE d.transactionId = t.id) AS dividendInvestmentName
  FROM ${accountTransactions} t JOIN accounts a ON a.id = t.accountId
  LEFT JOIN categories c ON c.id = t.categoryId
  LEFT JOIN people person ON person.id = t.personId
  WHERE t.id = ? AND t.type IN ('EXPENSE', 'INCOME')`;
type EditableRow = Omit<
  EditableTransaction,
  'tags' | 'lineItems' | 'shares' | 'payments' | 'reimbursement'
>;

async function readEditable(db: Reader, id: number): Promise<EditableTransaction | null> {
  const row = await db.getFirstAsync<EditableRow>(editableRead, [id]);
  if (!row) return null;
  const [tags, lineItems, shares, payments, reimbursement] = await Promise.all([
    readTransactionTags(db, id),
    readLineItems(db, id),
    row.kind === 'EXPENSE'
      ? db.getAllAsync<SplitShare & { name: string }>(
          `SELECT s.personId, s.amountMinor, p.name FROM split_shares s
           JOIN people p ON p.id = s.personId WHERE s.expenseId = ? ORDER BY s.personId`,
          [id],
        )
      : [],
    row.kind === 'EXPENSE'
      ? db.getAllAsync<Payment>(
          `SELECT r.transactionId, r.expenseId, r.personId, t.date, l.amountMinor
           FROM reimbursements r JOIN transactions t ON t.id = r.transactionId
           JOIN legs l ON l.transactionId = t.id AND l.accountId IS NOT NULL
           WHERE r.expenseId = ? ORDER BY r.transactionId`,
          [id],
        )
      : [],
    row.kind === 'REIMBURSEMENT'
      ? db.getFirstAsync<ReimbursementLink>(
          'SELECT expenseId, personId FROM reimbursements WHERE transactionId = ?',
          [id],
        )
      : null,
  ]);
  return { ...row, tags, lineItems, shares, payments, reimbursement };
}

function validId(id: number) {
  if (!Number.isSafeInteger(id) || id <= 0) throw new Error('Invalid transaction ID.');
}

export async function loadEditableTransaction(id: number): Promise<EditableTransaction | null> {
  validId(id);
  return readEditable(await database(), id);
}

export type TransactionEditInput = {
  note: string;
  excludeFromReport: boolean;
  tagText: string;
  lineItems?: LineItem[];
  amountMinor?: number;
  confirmOverpayment?: boolean;
  accountId?: number;
  categoryId?: number | null;
  date?: number;
  shares?: SplitShare[];
  reimbursement?: ReimbursementLink | null;
  personId?: number;
  action?: LendingAction;
};

function sameRows(a: unknown, b: unknown) {
  return JSON.stringify(a) === JSON.stringify(b);
}

function matchesSnapshot(current: EditableTransaction, original: EditableTransaction) {
  return (
    current.kind === original.kind &&
    current.amountMinor === original.amountMinor &&
    current.date === original.date &&
    current.accountId === original.accountId &&
    current.categoryId === original.categoryId &&
    current.note === original.note &&
    current.excludeFromReport === original.excludeFromReport &&
    current.personId === original.personId &&
    current.lendingKind === original.lendingKind &&
    sameRows(current.tags, original.tags) &&
    sameRows(current.lineItems, original.lineItems) &&
    current.shares.length === original.shares.length &&
    current.shares.every(
      ({ personId, amountMinor }, index) =>
        personId === original.shares[index].personId &&
        amountMinor === original.shares[index].amountMinor,
    ) &&
    sameRows(current.payments, original.payments) &&
    sameRows(current.reimbursement, original.reimbursement)
  );
}

async function editTransaction(
  db: Reader,
  original: EditableTransaction,
  amountMinor: number,
  edit: TransactionEditInput,
): Promise<Transaction> {
  const date = edit.date ?? original.date;
  if (
    date !== original.date &&
    (!Number.isSafeInteger(date) || date < 0 || date > epochDay(new Date()))
  )
    throw new Error('Choose today or a past date.');
  const common = {
    id: original.id,
    amountMinor,
    note: edit.note.trim() || null,
    date,
    accountId: edit.accountId ?? original.accountId,
  };
  if (original.kind === 'LENDING') {
    return {
      ...common,
      kind: 'LENDING',
      personId: edit.personId ?? original.personId!,
      action: edit.action ?? (original.lendingKind as LendingAction),
    };
  }
  const link = edit.reimbursement === undefined ? original.reimbursement : edit.reimbursement;
  if (link) {
    if (original.kind === 'EXPENSE') throw new Error('An expense cannot become a reimbursement.');
    if (original.dividendInvestmentName)
      throw new Error('A dividend cannot become a reimbursement.');
    await validateReimbursement(db, common.accountId, date, link);
    return { ...common, kind: 'REIMBURSEMENT', excludeFromReport: edit.excludeFromReport, ...link };
  }
  if (original.dividendInvestmentName && common.accountId !== original.accountId) {
    const nonLiquid = await db.getFirstAsync(
      `SELECT 1 FROM accounts WHERE id = ? AND NOT ${accountRoleSql('dividendDestination', 'id')}`,
      [common.accountId],
    );
    if (nonLiquid) throw new Error('A Dividend needs Income on a liquid destination Account.');
  }
  const kind = original.kind === 'EXPENSE' ? 'EXPENSE' : 'INCOME';
  const categoryId = edit.categoryId === undefined ? original.categoryId : edit.categoryId;
  if (
    (categoryId !== original.categoryId || original.kind === 'REIMBURSEMENT') &&
    ((categoryId === null && !original.dividendInvestmentName) ||
      (categoryId !== null &&
        !(await db.getFirstAsync('SELECT id FROM categories WHERE id = ? AND type = ?', [
          categoryId,
          kind,
        ]))))
  )
    throw new Error(
      kind === 'INCOME' ? 'Choose an income category.' : 'Choose an expense category.',
    );
  if (original.payments.some((payment) => payment.date < date))
    throw new Error('Choose a date on or before the earliest linked reimbursement.');
  return { ...common, kind, categoryId, excludeFromReport: edit.excludeFromReport };
}

async function saveShares(
  tx: Pick<SQLiteDatabase, 'runAsync'>,
  original: EditableTransaction,
  shares: SplitShare[],
) {
  const previous = new Map(
    original.shares.map(({ personId, amountMinor }) => [personId, amountMinor]),
  );
  const ids = new Set<number>();
  for (const { personId, amountMinor } of shares) {
    if (!Number.isSafeInteger(amountMinor) || amountMinor < 0 || ids.has(personId))
      throw new Error('Enter a valid share amount for each person.');
    ids.add(personId);
    if (previous.get(personId) === amountMinor) continue;
    const result = await tx.runAsync(
      `INSERT INTO split_shares (expenseId, personId, amountMinor)
       SELECT ?, id, ? FROM people WHERE id = ?
       ON CONFLICT(expenseId, personId) DO UPDATE SET amountMinor = excluded.amountMinor`,
      [original.id, amountMinor, personId],
    );
    if (result.changes !== 1) throw new Error('A person in the split could not be found.');
  }
  for (const { personId } of original.shares) {
    if (ids.has(personId)) continue;
    if (original.payments.some((payment) => payment.personId === personId))
      throw new Error('Remove the linked reimbursements before removing this person.');
    await tx.runAsync('DELETE FROM split_shares WHERE expenseId = ? AND personId = ?', [
      original.id,
      personId,
    ]);
  }
}

export async function saveTransactionEdit(
  original: EditableTransaction,
  edit: TransactionEditInput,
): Promise<Extract<LendingResult, { status: 'confirmation_required' }> | void> {
  const lineItems = edit.lineItems ?? original.lineItems;
  const amountMinor = edit.amountMinor ?? original.amountMinor;
  validId(original.id);
  if (original.type !== 'EXPENSE' && original.type !== 'INCOME')
    throw new Error('Transfers cannot be edited here.');
  if (!Number.isSafeInteger(amountMinor) || amountMinor <= 0)
    throw new Error('Enter a positive amount.');
  validateLineItems(lineItems);
  const originalIds = new Set(original.lineItems.map((item) => item.id));
  if (lineItems.some((item) => item.id !== undefined && !originalIds.has(item.id)))
    throw new Error('Unknown line item ID.');
  const { changed: tagsChanged, names } = parseChangedTagText(original.tags, edit.tagText);
  const db = await database();
  let outcome: Extract<LendingResult, { status: 'confirmation_required' }> | undefined;
  await db.withExclusiveTransactionAsync(async (tx) => {
    const current = await readEditable(tx, original.id);
    if (!current || !matchesSnapshot(current, original))
      throw new Error('Transaction was changed or removed. Reload before saving.');
    const transaction = await editTransaction(tx, current, amountMinor, edit);
    if (
      transaction.kind !== 'EXPENSE' &&
      transaction.kind !== 'INCOME' &&
      lineItems.some((item) => item.id === undefined)
    )
      throw new Error('Remove the new Line Items before saving.');
    if (
      transaction.kind === 'LENDING' &&
      !edit.confirmOverpayment &&
      (transaction.personId !== current.personId ||
        transaction.action !== current.lendingKind ||
        transaction.accountId !== current.accountId ||
        transaction.amountMinor !== current.amountMinor)
    ) {
      const warnings = await lendingEditWarnings(tx, transaction);
      if (warnings.length) {
        outcome = { status: 'confirmation_required', warnings };
        return;
      }
    }
    if (current.reimbursement) {
      await tx.runAsync('DELETE FROM reimbursements WHERE transactionId = ?', [original.id]);
    }
    await updateTransaction(tx, transaction);
    if (transaction.kind === 'REIMBURSEMENT') {
      await tx.runAsync(
        'INSERT INTO reimbursements (transactionId, expenseId, personId) VALUES (?, ?, ?)',
        [original.id, transaction.expenseId, transaction.personId],
      );
    }
    if (transaction.kind === 'EXPENSE' && edit.shares) await saveShares(tx, current, edit.shares);
    if (tagsChanged) await replaceTransactionTags(tx, original.id, names);
    await tx.runAsync('DELETE FROM line_items WHERE transactionId = ?', [original.id]);
    await insertLineItems(tx, original.id, lineItems);
  });
  if (!outcome) notifyDataChanged();
  return outcome;
}
