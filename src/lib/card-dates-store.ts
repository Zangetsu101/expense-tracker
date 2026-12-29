import type { SQLiteDatabase } from 'expo-sqlite';
import type { CardDates, ChangedStatement, EarlierDays } from './card-dates.ts';

type StoredDays = Pick<CardDates, 'statementDay' | 'dueDay'> & { accountId: number };
type Transaction = Pick<SQLiteDatabase, 'getAllAsync' | 'getFirstAsync' | 'runAsync'>;

export async function readCardDatesLookup(db: Pick<SQLiteDatabase, 'getAllAsync'>) {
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

async function saveCardDates(
  tx: Transaction,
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

export async function updateCardDates(
  tx: Transaction,
  accountId: number,
  change: (dates: CardDates) => CardDates,
) {
  const [card, datesOf] = await Promise.all([
    tx.getFirstAsync<StoredDays>('SELECT * FROM credit_cards WHERE accountId = ?', [accountId]),
    readCardDatesLookup(tx),
  ]);
  if (!card) throw new Error('Credit Card not found.');
  await saveCardDates(tx, accountId, change(datesOf(card)));
}
