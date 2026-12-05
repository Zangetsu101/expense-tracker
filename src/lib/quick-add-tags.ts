import {
  accountKindSql,
  isLiquidAccount,
  type AccountKind,
  type LiquidAccount,
} from './account-kind.ts';
import { notifyDataChanged } from './data-changes.ts';
import { database, epochDay } from './database';
import { validateReimbursement, type SplitShare } from './reimbursements.ts';
import { insertLineItems, validateLineItems, type LineItem } from './line-items.ts';
import { addTransactionTags, parseQuickAddTags } from './tag-store';
import { insertTransaction } from './ledger-store.ts';
export { MAX_QUICK_ADD_TAGS, parseQuickAddTags } from './tag-store';

/**
 * A Liquid Account that can receive a Dividend. A saved Dividend can stay on an archived
 * Account, so the rule does not check the archive state.
 */
export type DividendDestination<A extends AccountKind> = A & LiquidAccount;

export const isDividendDestination = <A extends AccountKind>(
  account: A,
): account is DividendDestination<A> => isLiquidAccount(account);

/** SQL that is true when the Account with the alias `account` can receive a Dividend. */
export const dividendDestinationSql = (account: string) =>
  `(${accountKindSql(account)} = 'LIQUID')`;

type QuickAddInput = {
  type: 'EXPENSE' | 'INCOME';
  amountMinor: number;
  accountId: number;
  categoryId: number | null;
  investmentAccountId?: number;
  shares?: SplitShare[];
  reimbursement?: { expenseId: number; personId: number | null };
  lineItems?: Omit<LineItem, 'id'>[];
  excludeFromReport?: boolean;
  date: Date;
  note: string | null;
};

export async function addQuickTransaction(input: QuickAddInput, tagText: string) {
  if (!Number.isSafeInteger(input.amountMinor) || input.amountMinor <= 0)
    throw new Error('Enter a positive amount.');
  const date = epochDay(input.date);
  if (date > epochDay(new Date()) || !Number.isFinite(input.date.getTime()))
    throw new Error('Choose today or a past date.');
  const tags = tagText.trim() ? parseQuickAddTags(tagText) : [];
  const items = input.reimbursement ? [] : (input.lineItems ?? []);
  validateLineItems(items);
  const db = await database();
  let id = 0;
  await db.withExclusiveTransactionAsync(async (tx) => {
    if (input.shares?.length && input.type !== 'EXPENSE')
      throw new Error('Only an expense can be split.');
    if (input.reimbursement) {
      if (input.type !== 'INCOME') throw new Error('Only incoming money can reimburse an expense.');
      await validateReimbursement(tx, input.accountId, date, input.reimbursement);
    }
    const common = { date, note: input.note, accountId: input.accountId };
    id = await insertTransaction(
      tx,
      input.reimbursement
        ? {
            ...common,
            kind: 'REIMBURSEMENT',
            amountMinor: input.amountMinor,
            excludeFromReport: input.excludeFromReport ?? false,
            ...input.reimbursement,
          }
        : {
            ...common,
            kind: input.type,
            amountMinor: input.amountMinor,
            categoryId: input.categoryId,
            excludeFromReport: input.excludeFromReport ?? false,
          },
    );
    for (const share of input.shares ?? []) {
      if (!Number.isSafeInteger(share.amountMinor) || share.amountMinor < 0)
        throw new Error('Enter a valid share amount.');
      const result = await tx.runAsync(
        'INSERT INTO split_shares (expenseId, personId, amountMinor) SELECT ?, id, ? FROM people WHERE id = ?',
        [id, share.amountMinor, share.personId],
      );
      if (result.changes !== 1) throw new Error('A person in the split could not be found.');
    }
    if (input.reimbursement) {
      await tx.runAsync(
        'INSERT INTO reimbursements (transactionId, expenseId, personId) VALUES (?, ?, ?)',
        [id, input.reimbursement.expenseId, input.reimbursement.personId],
      );
    }
    if (input.investmentAccountId !== undefined) {
      await tx.runAsync(
        'INSERT INTO investment_dividends (transactionId, investmentAccountId) VALUES (?, ?)',
        [id, input.investmentAccountId],
      );
    }
    await addTransactionTags(tx, id, tags);
    await insertLineItems(tx, id, items);
  });
  notifyDataChanged({ id, date, accountIds: [input.accountId] });
}
