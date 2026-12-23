// Reads and writes of Transactions in the legs schema. Every write goes through
// toTransactionRow() and toLegs(), so the rows always have the shape of their kind.
import type { SQLiteDatabase } from 'expo-sqlite';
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
import { isTagQuery, searchText } from './transaction-list.ts';

type Reader = Pick<SQLiteDatabase, 'getAllAsync' | 'getFirstAsync'>;
type Writer = Reader & Pick<SQLiteDatabase, 'runAsync'>;

/**
 * SQL for the old lending kind. It comes from the Direction and the signed amount of the
 * Account leg, which is null for a Write-off. It is null for other Transactions.
 */
function lendingKindSql(direction: string, accountAmount: string) {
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
 * SQL for the full path of the Category with the id `id`, such as "Food › Coffee". The walk
 * stops at a Category that it already visited.
 */
const categoryPathSql = (id: string) => `(WITH RECURSIVE path(id, parentId, label, seen) AS (
  SELECT node.id, node.parentId, node.name, ',' || node.id || ',' FROM categories node WHERE node.id = ${id}
  UNION ALL SELECT p.id, p.parentId, p.name || ' › ' || path.label, path.seen || p.id || ','
  FROM categories p JOIN path ON path.parentId = p.id
  WHERE instr(path.seen, ',' || p.id || ',') = 0
) SELECT label FROM path WHERE parentId IS NULL)`;

/** SQL for the tags of the Transaction `t.id`, joined as `tg`. */
const tagsOfRow = `transaction_tags tt JOIN tags tg ON tg.id = tt.tagId WHERE tt.transactionId = t.id`;

/**
 * SQL that is 1 when reports leave out the list row `t`: lending, a row that the user
 * excluded, and a reimbursement of an excluded Expense. Use it with `listRecordSql`.
 */
export const excludedSql = `CASE WHEN expense.excludeFromReport = 1 THEN 1 ELSE t.excludeFromReport END`;

/**
 * The columns and joins of a row in a list of Transactions (a `ListRecord`). `t` is a row of
 * `accountTransactions`. `category` is the id of the Category that the row shows. A
 * reimbursement of an Expense that reports leave out is also left out. `tags` is a JSON array
 * of the tag names, in the order of the tag ids.
 */
export function listRecordSql(category = 't.categoryId') {
  return {
    columns: `t.id, t.type, t.amountMinor, t.receivedAmountMinor,
  destination.currencyCode AS destinationCurrencyCode, t.date, t.accountId, t.transferAccountId,
  a.name AS accountName, destination.name AS transferAccountName, a.currencyCode,
  c.name AS categoryName, parent.name AS parentCategoryName, ${categoryPathSql(category)} AS categoryPath,
  COALESCE(NULLIF(c.iconKey, ''), NULLIF(parent.iconKey, '')) AS categoryEmoji, t.note,
  ${excludedSql} AS excludeFromReport,
  t.lendingKind, person.name AS personName,
  r.expenseId AS reimbursementExpenseId, payer.name AS reimbursementPerson,
  expense.date AS reimbursementExpenseDate,
  ${categoryPathSql('expense.categoryId')} AS reimbursementCategoryPath,
  (SELECT SUM(s.leftMinor) FROM split_share_progress s WHERE s.expenseId = t.id) AS owedMinor,
  (SELECT json_group_array(name) FROM (SELECT tg.name FROM ${tagsOfRow} ORDER BY tg.id)) AS tags`,
    joins: `JOIN accounts a ON a.id = t.accountId
  LEFT JOIN accounts destination ON destination.id = t.transferAccountId
  LEFT JOIN categories c ON c.id = ${category}
  LEFT JOIN categories parent ON parent.id = c.parentId
  LEFT JOIN people person ON person.id = t.personId
  LEFT JOIN reimbursements r ON r.transactionId = t.id
  LEFT JOIN people payer ON payer.id = r.personId
  LEFT JOIN transactions expense ON expense.id = r.expenseId`,
  };
}

/**
 * SQL that matches `query` as plain text in the fields of a list row that a person can read:
 * the note, the Category path, both Accounts, the person, the payer, the Category path of
 * the reimbursed Expense, and the tag names. Text that starts with "#" matches the tag names
 * only. Use it with `listRecordSql(category)`. LIKE ignores case only for ASCII letters.
 */
export function textMatchSql(query: string, category = 't.categoryId') {
  const pattern = `%${searchText(query).replace(/[\\%_]/g, '\\$&')}%`;
  const tag = `EXISTS (SELECT 1 FROM ${tagsOfRow} AND tg.name LIKE ? ESCAPE '\\')`;
  const columns = isTagQuery(query)
    ? []
    : [
        't.note',
        categoryPathSql(category),
        'a.name',
        'destination.name',
        'person.name',
        'payer.name',
        categoryPathSql('expense.categoryId'),
      ].map((column) => `${column} LIKE ? ESCAPE '\\'`);
  const clauses = [...columns, tag];
  return { clauses, params: clauses.map(() => pattern) };
}

/** SQL that is true when the Transaction `t.id` has the tag with the id `?`. */
export const hasTagSql = `EXISTS (SELECT 1 FROM ${tagsOfRow} AND tt.tagId = ?)`;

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
    case 'EXPENSE':
    case 'INCOME':
    case 'LENDING':
    case 'REIMBURSEMENT':
    case 'VALUATION':
      return [transaction.accountId];
  }
}

/**
 * No trigger checks this rule. A restore inserts the Legs of archived Accounts, and an edit can
 * delete the Legs of a Transaction and insert them again. A trigger on `legs` cannot tell these
 * writes from a new Leg.
 */
const canTakeNewLegSql = (account: string) => `(${account}.archived = 0)`;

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
