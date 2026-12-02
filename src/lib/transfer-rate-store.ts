import { database } from '@/lib/database';
import { accountTransactions } from '@/lib/ledger-store';
import { getDisplayRate } from '@/lib/display-rate-store';
import { firstTransferRate, type LastTransferRate } from '@/lib/transfer-amounts';

/** The amounts of the latest Transfer between the two Currencies, in either direction. */
export async function loadLastTransferRate(
  source: string,
  destination: string,
): Promise<LastTransferRate | null> {
  const db = await database();
  return db.getFirstAsync<LastTransferRate>(
    `SELECT t.amountMinor AS paid, t.receivedAmountMinor AS received,
      a.currencyCode AS source, b.currencyCode AS destination, t.date
      FROM ${accountTransactions} t JOIN accounts a ON a.id = t.accountId JOIN accounts b ON b.id = t.transferAccountId
      WHERE t.type = 'TRANSFER' AND t.receivedAmountMinor IS NOT NULL AND
      ((a.currencyCode = ? AND b.currencyCode = ?) OR (a.currencyCode = ? AND b.currencyCode = ?))
      ORDER BY t.date DESC, t.id DESC LIMIT 1`,
    [source, destination, destination, source],
  );
}

export async function loadFirstTransferRate(source: string, destination: string) {
  const [display, last] = await Promise.all([
    getDisplayRate(),
    loadLastTransferRate(source, destination),
  ]);
  return firstTransferRate(source, destination, display, last);
}
