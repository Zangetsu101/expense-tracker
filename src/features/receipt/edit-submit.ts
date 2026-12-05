import { dateFromEpochDay, type Account } from '@/lib/database';
import { saveLendingEntry, type Person } from '@/lib/lending';
import type { LendingAction } from '@/lib/ledger';
import { formatTagText } from '@/lib/tag-store';
import { saveTransactionEdit, type LineItem } from '@/lib/transaction-edit';
import { saveTransferEdit } from '@/lib/transfers';
import { writeWithOverpaidCreditCheck } from '@/features/lending/view';
import type { LinkableExpense } from '@/features/transaction-form/expense-link';
import { itemDrafts, type ItemDraft } from '@/features/transaction-form/line-items';
import { splitDraftShares, type SplitDraft } from '@/features/transaction-form/split-expense';
import type { EditableReceipt } from './queries';

export const editKindNames = {
  EXPENSE: 'expense',
  INCOME: 'income',
  REIMBURSEMENT: 'reimbursement',
  LENDING: 'lending',
  TRANSFER: 'transfer',
  WRITE_OFF: 'write-off',
} as const;

export type EditKind = keyof typeof editKindNames;

export type EditDraft = {
  source?: AccountSnapshot;
  destination?: AccountSnapshot;
  amount: number;
  received?: number;
  date: Date;
  note: string;
  tags?: string;
  categoryId?: number;
  person?: Person;
  action?: LendingAction;
  split: SplitDraft;
  expense: LinkableExpense | null;
  payer?: number | null;
  excluded: boolean;
  items: ItemDraft[];
};

/** The Account fields that the edit draft uses. */
type AccountSnapshot = Pick<Account, 'id' | 'name' | 'currencyCode'>;

function snapshotAccount(id: number, name: string, currencyCode: string): AccountSnapshot {
  return { id, name, currencyCode };
}

export function initialEditDraft(receipt: EditableReceipt): EditDraft {
  const transfer = receipt.type === 'TRANSFER' ? receipt : undefined;
  const editable =
    receipt.type !== 'TRANSFER' && receipt.type !== 'WRITE_OFF' ? receipt : undefined;
  const details = editable?.reimbursementDetails;
  const source = transfer
    ? snapshotAccount(transfer.fromAccountId, transfer.fromAccountName, transfer.currencyCode)
    : editable && snapshotAccount(editable.accountId, editable.accountName, editable.currencyCode);
  const destination =
    transfer &&
    snapshotAccount(transfer.toAccountId, transfer.toAccountName, transfer.destinationCurrencyCode);
  const received =
    destination && source && source.currencyCode !== destination.currencyCode
      ? (transfer?.receivedAmountMinor ?? receipt.amountMinor)
      : undefined;
  const split: SplitDraft = {
    people:
      editable?.kind === 'EXPENSE'
        ? editable.shares.map(({ personId, name }) => ({ id: personId, name }))
        : [],
    amounts: Object.fromEntries(
      editable?.shares.map(({ personId, amountMinor }) => [personId, amountMinor]) ?? [],
    ),
  };
  return {
    source,
    destination,
    amount: receipt.amountMinor,
    received,
    date: dateFromEpochDay(receipt.date),
    note: receipt.note ?? '',
    tags: receipt.type === 'WRITE_OFF' ? undefined : formatTagText(receipt.tags),
    categoryId: editable?.categoryId ?? undefined,
    person: editable?.personId
      ? { id: editable.personId, name: editable.personName ?? '' }
      : undefined,
    action: editable?.lendingKind ?? undefined,
    split,
    expense: details?.expense ? { row: details.expense, shares: details.shares } : null,
    payer: editable?.reimbursement?.personId,
    excluded: !!editable?.excludeFromReport,
    items: itemDrafts(editable?.lineItems ?? []),
  };
}

export type CommitEditDraft = Omit<EditDraft, 'date' | 'items' | 'tags'> & {
  day: number;
  tags: string;
  lineItems: LineItem[];
};

export async function commitEditDraft(
  receipt: EditableReceipt,
  draft: CommitEditDraft,
): Promise<boolean> {
  if (receipt.type === 'TRANSFER') {
    if (!draft.source || !draft.destination) return false;
    await saveTransferEdit(receipt, {
      amountMinor: draft.amount,
      receivedAmountMinor: draft.received,
      fromAccountId: draft.source.id,
      toAccountId: draft.destination.id,
      date: draft.day,
      note: draft.note,
      tagText: draft.tags,
    });
    return true;
  }
  if (receipt.type === 'WRITE_OFF') {
    return !!(await writeWithOverpaidCreditCheck(
      (confirmOverpayment) =>
        saveLendingEntry({
          id: receipt.id,
          original: receipt,
          personId: receipt.personId,
          kind: receipt.kind,
          currencyCode: receipt.currencyCode,
          amountMinor: draft.amount,
          date: draft.day,
          note: draft.note,
          confirmOverpayment,
        }),
      'Write off anyway',
    ));
  }
  if (!draft.source) return false;
  const canLink = receipt.kind === 'INCOME' || receipt.kind === 'REIMBURSEMENT';
  return !!(await writeWithOverpaidCreditCheck(
    (confirmOverpayment) =>
      saveTransactionEdit(receipt, {
        note: draft.note,
        excludeFromReport: draft.excluded,
        tagText: draft.tags,
        lineItems: draft.lineItems,
        amountMinor: draft.amount,
        accountId: draft.source!.id,
        date: draft.day,
        categoryId: draft.categoryId ?? null,
        ...(receipt.kind === 'EXPENSE' && { shares: splitDraftShares(draft.split) }),
        ...(canLink && {
          reimbursement: draft.expense
            ? { expenseId: draft.expense.row.id, personId: draft.payer ?? null }
            : null,
        }),
        ...(receipt.kind === 'LENDING' && { personId: draft.person?.id, action: draft.action }),
        confirmOverpayment,
      }),
    'Save anyway',
    (id) => (id === draft.person?.id ? draft.person.name : (receipt.personName ?? undefined)),
  ));
}
