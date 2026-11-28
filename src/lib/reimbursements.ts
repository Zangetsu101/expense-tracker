import type { SQLiteDatabase } from 'expo-sqlite';

export type SplitShare = { personId: number; amountMinor: number };

export function evenSplitShares(total: number, people: readonly number[]): SplitShare[] {
  const count = people.length + 1;
  const even = Math.floor(total / count);
  const extra = total % count;
  // People get the leftover minor units first. You keep what remains.
  return people.map((personId, index) => ({ personId, amountMinor: even + Number(index < extra) }));
}

export function reimbursementTitle(name: string | null | undefined) {
  return name ? `Reimbursement from ${name}` : 'Refund';
}

export async function validateReimbursement(
  db: Pick<SQLiteDatabase, 'getFirstAsync'>,
  accountId: number,
  date: number,
  link: { expenseId: number; personId: number | null },
) {
  const expense = await db.getFirstAsync<{ date: number }>(
    `SELECT e.date FROM transactions e
     JOIN legs original ON original.transactionId = e.id AND original.accountId IS NOT NULL
     JOIN accounts destination ON destination.id = ?
     WHERE e.id = ? AND e.kind = 'EXPENSE' AND original.currencyCode = destination.currencyCode`,
    [accountId, link.expenseId],
  );
  if (!expense)
    throw new Error('Choose an expense in the same currency as the destination account.');
  if (date < expense.date) throw new Error('Choose a reimbursement date on or after the expense.');
  if (
    link.personId !== null &&
    !(await db.getFirstAsync('SELECT 1 FROM split_shares WHERE expenseId = ? AND personId = ?', [
      link.expenseId,
      link.personId,
    ]))
  )
    throw new Error('Choose a person from the expense split.');
}
