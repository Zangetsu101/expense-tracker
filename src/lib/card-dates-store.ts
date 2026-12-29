import type { SQLiteDatabase } from 'expo-sqlite';
import type { CardDates, ChangedStatement, EarlierDays } from './card-dates.ts';

type StoredDays = Pick<CardDates, 'statementDay' | 'dueDay'> & { accountId: number };

/** Reads the dates of all Credit Cards. The result gives the dates of one `credit_cards` row. */
export async function readCardDates(db: Pick<SQLiteDatabase, 'getAllAsync'>) {
  const [earlierDays, changedStatements] = await Promise.all([
    db.getAllAsync<EarlierDays & { accountId: number }>(
      'SELECT * FROM card_earlier_days ORDER BY accountId, beforeMonth',
    ),
    db.getAllAsync<ChangedStatement & { accountId: number }>(
      'SELECT * FROM card_changed_statements ORDER BY accountId, month',
    ),
  ]);
  return ({ accountId, statementDay, dueDay }: StoredDays): CardDates => ({
    statementDay,
    dueDay,
    earlierDays: earlierDays
      .filter((row) => row.accountId === accountId)
      .map(({ accountId: _accountId, ...days }) => days),
    changedStatements: changedStatements
      .filter((row) => row.accountId === accountId)
      .map(({ accountId: _accountId, ...statement }) => statement),
  });
}

/** Replaces the dates of one Credit Card, which must exist. */
export async function saveCardDates(
  tx: Pick<SQLiteDatabase, 'runAsync'>,
  accountId: number,
  { statementDay, dueDay, earlierDays, changedStatements }: CardDates,
) {
  await tx.runAsync('UPDATE credit_cards SET statementDay = ?, dueDay = ? WHERE accountId = ?', [
    statementDay,
    dueDay,
    accountId,
  ]);
  await tx.runAsync('DELETE FROM card_earlier_days WHERE accountId = ?', [accountId]);
  for (const days of earlierDays)
    await tx.runAsync(
      `INSERT INTO card_earlier_days (accountId, beforeMonth, statementDay, dueDay)
      VALUES (?, ?, ?, ?)`,
      [accountId, days.beforeMonth, days.statementDay, days.dueDay],
    );
  await tx.runAsync('DELETE FROM card_changed_statements WHERE accountId = ?', [accountId]);
  for (const statement of changedStatements)
    await tx.runAsync(
      `INSERT INTO card_changed_statements (accountId, month, statementDate, dueDate)
      VALUES (?, ?, ?, ?)`,
      [accountId, statement.month, statement.statementDate, statement.dueDate],
    );
}
