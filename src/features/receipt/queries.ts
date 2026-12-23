import { loadValuation } from '@/lib/investments';
import { reimbursementReceipt } from '@/features/home/read-home';
import { queryOptions } from '@tanstack/react-query';
import type { ReimbursementDetails } from '@/lib/transaction-list';
import { loadEditableTransaction, type EditableTransaction } from '@/lib/transaction-edit';
import { loadTransfer, type EditableTransfer } from '@/lib/transfers';
import { loadLendingEntry, type WriteOffEntry } from '@/lib/lending';

export type ValuationReceipt = NonNullable<Awaited<ReturnType<typeof loadValuation>>>;

export type EditableReceipt =
  | (EditableTransaction & { reimbursementDetails?: ReimbursementDetails })
  | EditableTransfer
  | WriteOffEntry;

export type Receipt = EditableReceipt | ValuationReceipt;

/** Reads a Transaction or a Transfer. The result is null when neither exists. */
export function receiptQuery(id: number) {
  return queryOptions({
    queryKey: ['receipt', id],
    queryFn: async (): Promise<Receipt | null> => {
      const row = await loadEditableTransaction(id);
      if (!row) return (await loadTransfer(id)) ?? loadValuation(id);
      return { ...row, reimbursementDetails: await reimbursementReceipt(id, row.type) };
    },
  });
}

/** Reads a write-off by its lending entry id. The result is null for other entries. */
export function writeOffReceiptQuery(id: number) {
  return queryOptions({
    queryKey: ['receipt', 'write-off', id],
    queryFn: async (): Promise<Receipt | null> => {
      const entry = await loadLendingEntry(id);
      if (!entry || entry.transactionId !== null) return null;
      if (entry.kind !== 'WRITE_OFF_LENT' && entry.kind !== 'WRITE_OFF_BORROWED') return null;
      return { ...entry, type: 'WRITE_OFF', kind: entry.kind };
    },
  });
}
