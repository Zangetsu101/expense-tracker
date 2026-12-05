// Reads and writes of Transactions in the legs schema. Every write goes through
// toTransactionRow() and toLegs(), so the rows always have the shape of their kind.
import type { SQLiteDatabase } from 'expo-sqlite';
import { isActiveAccount, type ActiveAccount, type ArchivableAccount } from './account-archive.ts';
import {
  parseTransaction,
  toLegs,
  toTransactionRow,
  type LegRow,
  type NewTransaction,
  type ReimbursementRow,
  type Transaction,
  type TransactionRow,
} from './ledger.ts';

type Reader = Pick<SQLiteDatabase, 'getAllAsync' | 'getFirstAsync'>;
type Writer = Reader & Pick<SQLiteDatabase, 'runAsync'>;

/**
 * SQL for the old lending kind. It comes from the Direction and the signed amount of the
 * Account leg, which is null for a Write-off. It is null for other Transactions.
 */
export function lendingKindSql(direction: string, accountAmount: string) {
  return `CASE ${direction}
    WHEN 'LENT' THEN CASE WHEN ${accountAmount} IS NULL THEN 'WRITE_OFF_LENT'
      WHEN ${accountAmount} < 0 THEN 'LEND' ELSE 'RECEIVE_REPAYMENT' END
    WHEN 'BORROWED' THEN CASE WHEN ${accountAmount} IS NULL THEN 'WRITE_OFF_BORROWED'
      WHEN ${accountAmount} > 0 THEN 'BORROW' ELSE 'REPAY' END END`;
}

/**
 * SQL for a table with one row for each Transaction that moves money on an Account. A
 * Write-off has no row. The columns have the shapes that the screens use:
 *
 * - `type` is TRANSFER, or EXPENSE when money leaves the Account, or else INCOME.
 * - `amountMinor` and `accountId` come from the source leg, and `transferAccountId` from
 *   the destination leg of a Transfer.
 * - `receivedAmountMinor` is the destination amount of a Transfer between Currencies.
 * - `excludeFromReport` is 1 for lending, because lending is never in reports.
 * - `personId` and `lendingKind` are set for lending.
 */
export const accountTransactions = `(SELECT t.id, t.kind, t.date, t.categoryId, t.note,
  CASE WHEN t.kind = 'TRANSFER' THEN 'TRANSFER'
    WHEN source.amountMinor < 0 THEN 'EXPENSE' ELSE 'INCOME' END AS type,
  abs(source.amountMinor) AS amountMinor, source.accountId,
  destination.accountId AS transferAccountId,
  CASE WHEN destination.currencyCode <> source.currencyCode
    THEN destination.amountMinor END AS receivedAmountMinor,
  CASE WHEN t.kind = 'LENDING' THEN 1 ELSE t.excludeFromReport END AS excludeFromReport,
  person.personId, ${lendingKindSql('t.direction', 'source.amountMinor')} AS lendingKind
  FROM transactions t
  JOIN legs source ON source.transactionId = t.id AND source.accountId IS NOT NULL
    AND (t.kind <> 'TRANSFER' OR source.amountMinor < 0)
  LEFT JOIN legs destination ON t.kind = 'TRANSFER' AND destination.transactionId = t.id
    AND destination.amountMinor > 0
  LEFT JOIN legs person ON t.kind = 'LENDING' AND person.transactionId = t.id
    AND person.personId IS NOT NULL
  WHERE t.kind <> 'VALUATION')`;

/**
 * SQL for the lending entries: one row for each lending Transaction and each Write-off.
 * The id of an entry is the id of its Transaction. `transactionId` is null for a
 * Write-off, which has no Account.
 */
export const lendingEntryRows = `SELECT t.id, person.personId, p.name AS personName,
  ${lendingKindSql('t.direction', 'account.amountMinor')} AS kind,
  CASE WHEN t.kind = 'LENDING' THEN t.id END AS transactionId, person.currencyCode,
  abs(person.amountMinor) AS amountMinor, t.date, t.note, account.accountId,
  a.name AS accountName
  FROM transactions t
  JOIN legs person ON person.transactionId = t.id AND person.personId IS NOT NULL
  JOIN people p ON p.id = person.personId
  LEFT JOIN legs account ON account.transactionId = t.id AND account.accountId IS NOT NULL
  LEFT JOIN accounts a ON a.id = account.accountId
  WHERE t.kind IN ('LENDING', 'WRITE_OFF')`;

function accountIdsOf(transaction: NewTransaction): number[] {
  switch (transaction.kind) {
    case 'TRANSFER':
      return [transaction.from.accountId, transaction.to.accountId];
    case 'WRITE_OFF':
      return [];
    default:
      return [transaction.accountId];
  }
}

/**
 * True when a Leg can go on the Account, or move to it: the Account is active. A Leg that is
 * already on an archived Account can stay there.
 */
export const canTakeNewLeg = <A extends ArchivableAccount>(
  account: A,
): account is ActiveAccount<A> => isActiveAccount(account);

/**
 * SQL that is true when the Account with the alias `account` can take a new Leg.
 *
 * No trigger checks this rule. A restore inserts the Legs of archived Accounts, and an edit can
 * delete the Legs of a Transaction and insert them again. A trigger on `legs` cannot tell these
 * writes from a new Leg.
 */
export const canTakeNewLegSql = (account: string) => `(${account}.archived = 0)`;

/**
 * The Currency of each Account of the Transaction. Throws if an Account is missing, or if a
 * Leg goes on an archived Account that is not in `accountsWithLeg`.
 */
async function checkedCurrencies(
  tx: Reader,
  transaction: NewTransaction,
  accountsWithLeg: number[] = [],
) {
  const ids = accountIdsOf(transaction);
  const rows = ids.length
    ? await tx.getAllAsync<{ id: number; name: string; currencyCode: string; takesNewLeg: number }>(
        `SELECT a.id, a.name, a.currencyCode, ${canTakeNewLegSql('a')} AS takesNewLeg
        FROM accounts a
        WHERE a.id IN (${ids.map(() => '?').join(', ')})`,
        ids,
      )
    : [];
  const map = new Map(rows.map((row) => [row.id, row.currencyCode]));
  if (ids.some((id) => !map.has(id))) throw new Error('Account not found.');
  const archived = rows.find((row) => !row.takesNewLeg && !accountsWithLeg.includes(row.id));
  if (archived)
    throw new Error(`${archived.name} is archived. Restore it or choose another Account.`);
  return (id: number) => map.get(id)!;
}

/** The order in which the app reads the Legs of a Transaction. */
export const legOrder = 'personId IS NOT NULL, amountMinor, id';

async function insertLegs(tx: Writer, id: number, legs: ReturnType<typeof toLegs>) {
  for (const leg of legs)
    await tx.runAsync(
      'INSERT INTO legs (transactionId, accountId, personId, currencyCode, amountMinor) VALUES (?, ?, ?, ?, ?)',
      [id, leg.accountId, leg.personId, leg.currencyCode, leg.amountMinor],
    );
}

async function assertAllowedAccount(tx: Reader, transaction: NewTransaction) {
  if (
    transaction.kind === 'TRANSFER' ||
    transaction.kind === 'VALUATION' ||
    transaction.kind === 'WRITE_OFF'
  )
    return;
  const investment = await tx.getFirstAsync('SELECT 1 FROM investments WHERE accountId = ?', [
    transaction.accountId,
  ]);
  if (investment) throw new Error('Choose a Liquid Account or Credit Card.');
}

/** Saves a new Transaction with its legs, and returns its id. */
export async function insertTransaction(tx: Writer, transaction: NewTransaction): Promise<number> {
  await assertAllowedAccount(tx, transaction);
  const legs = toLegs(transaction, await checkedCurrencies(tx, transaction));
  const row = toTransactionRow(transaction);
  const result = await tx.runAsync(
    'INSERT INTO transactions (kind, direction, date, categoryId, note, excludeFromReport) VALUES (?, ?, ?, ?, ?, ?)',
    [row.kind, row.direction, row.date, row.categoryId, row.note, row.excludeFromReport],
  );
  await insertLegs(tx, result.lastInsertRowId, legs);
  return result.lastInsertRowId;
}

/**
 * Saves a changed Transaction with its legs. When the old legs have the same targets, it
 * updates them in place, because a split or reimbursed Expense must keep its legs.
 */
export async function updateTransaction(tx: Writer, transaction: Transaction) {
  await assertAllowedAccount(tx, transaction);
  const old = await tx.getAllAsync<{
    id: number;
    accountId: number | null;
    personId: number | null;
  }>(`SELECT id, accountId, personId FROM legs WHERE transactionId = ? ORDER BY ${legOrder}`, [
    transaction.id,
  ]);
  const accountsWithLeg = old.flatMap(({ accountId }) => (accountId === null ? [] : [accountId]));
  const legs = toLegs(transaction, await checkedCurrencies(tx, transaction, accountsWithLeg));
  const row = toTransactionRow(transaction);
  const result = await tx.runAsync(
    'UPDATE transactions SET kind = ?, direction = ?, date = ?, categoryId = ?, note = ?, excludeFromReport = ? WHERE id = ?',
    [
      row.kind,
      row.direction,
      row.date,
      row.categoryId,
      row.note,
      row.excludeFromReport,
      transaction.id,
    ],
  );
  if (result.changes !== 1)
    throw new Error('Transaction was changed or removed. Reload before saving.');
  // toLegs() gives Account legs first, and the source before the destination.
  const same =
    old.length === legs.length &&
    old.every((leg, index) => (leg.personId === null) === (legs[index].personId === null));
  if (!same) {
    await tx.runAsync('DELETE FROM legs WHERE transactionId = ?', [transaction.id]);
    await insertLegs(tx, transaction.id, legs);
    return;
  }
  for (const [index, leg] of legs.entries())
    await tx.runAsync(
      'UPDATE legs SET accountId = ?, personId = ?, currencyCode = ?, amountMinor = ? WHERE id = ?',
      [leg.accountId, leg.personId, leg.currencyCode, leg.amountMinor, old[index].id],
    );
}

/** Reads one Transaction, or null if it does not exist. */
export async function loadTransaction(tx: Reader, id: number): Promise<Transaction | null> {
  const row = await tx.getFirstAsync<TransactionRow>(
    'SELECT id, kind, direction, date, categoryId, note, excludeFromReport FROM transactions WHERE id = ?',
    [id],
  );
  if (!row) return null;
  const [legs, reimbursement] = await Promise.all([
    tx.getAllAsync<LegRow>(
      `SELECT transactionId, accountId, personId, currencyCode, amountMinor FROM legs
      WHERE transactionId = ? ORDER BY ${legOrder}`,
      [id],
    ),
    tx.getFirstAsync<ReimbursementRow>(
      'SELECT transactionId, expenseId, personId FROM reimbursements WHERE transactionId = ?',
      [id],
    ),
  ]);
  return parseTransaction(row, legs, reimbursement ?? undefined);
}
