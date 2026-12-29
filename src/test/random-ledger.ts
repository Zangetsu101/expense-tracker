// The public functions of the app save each ledger, so the app itself can create it. The app can
// also create these ledgers, but the generator leaves them out:
//
// - Repeat choices. A restore deletes them on purpose, because a backup does not have them.
// - An Investment with a large opening balance or a large Transfer, or with Valuations that are
//   not in the order of their dates. recordValuation() reads the balance, and node:sqlite cannot
//   read a sum above the safe integer range. A Valuation itself can be large.
//
// A restore clears the default Liquid Account of a Credit Card when that Account cannot pay the
// card. The app cannot create such a link: it does not change the kind of that Account, and it
// clears the link when it archives or deletes that Account.
import * as fc from 'fast-check';
import type { AccountKind, AccountKindName } from '@/lib/account-kind';
import {
  archiveAccount,
  listManagedAccounts,
  setFavoriteAccount,
  updateAccount,
} from '@/lib/accounts';
import { restoreBackup } from '@/lib/backup';
import { backupStore } from '@/lib/backup-adapter';
import type { BackupV2 } from '@/lib/backup-v2';
import { creditCardBills, saveStatement } from '@/lib/credit-cards';
import { dateFromEpochDay } from '@/lib/database';
import { saveDisplayRate } from '@/lib/display-rate-store';
import { recordValuation } from '@/lib/investments';
import { createPerson, type LendingKind } from '@/lib/lending';
import { addQuickTransaction } from '@/lib/quick-add-tags';
import { addTransfer } from '@/lib/transfers';
import { addAccounts, addCategory, addedId, addLending } from './app-data';
import { utcDay } from './days';
import { required } from './required';

const largestSmallAmount = 1_000_000;
const largestAmountInSafeSum = Number.MAX_SAFE_INTEGER - 1000 * largestSmallAmount;
const smallInvestmentAmount = (minor: number) => Math.min(Math.abs(minor), largestSmallAmount);

const amount = fc.oneof(
  { withCrossShrink: true },
  { weight: 3, arbitrary: fc.integer({ min: 1, max: largestSmallAmount }) },
  {
    weight: 1,
    arbitrary: fc.integer({ min: Number.MAX_SAFE_INTEGER - 1000, max: Number.MAX_SAFE_INTEGER }),
  },
);
const signedAmount = fc
  .tuple(fc.oneof(fc.constant(0), amount), fc.boolean())
  .map(([minor, negative]) => (negative && minor ? -minor : minor));

const fixedLastDay = utcDay(2026, 1, 1);
const day = fc.integer({ min: 0, max: fixedLastDay });

const textPart = fc.oneof(
  fc.string({ unit: 'grapheme', minLength: 1, maxLength: 5 }),
  fc.constantFrom(
    ...['"', "'", '\\', '\n', '\r\n', '\t', '\u2028', '👨‍👩‍👧‍👦', '৳', 'null'],
    ...['007', '1e5', '-0', '12.50', '9007199254740993'],
  ),
);
const savedText = fc
  .array(textPart, { minLength: 1, maxLength: 4 })
  .map((parts) => parts.join('').trim())
  .filter((value) => value.length > 0 && value.length <= 100);
const namesOfFirstRows = ['cash', 'other', 'first'];
const name = savedText.filter((value) => !namesOfFirstRows.includes(value.toLowerCase()));

const index = fc.nat({ max: 20 });
const uniqueIgnoringCase = { selector: (row: { name: string }) => row.name.toLowerCase() };
const orNull = <T>(value: fc.Arbitrary<T>) => fc.option(value, { nil: null });
/** `JSON.stringify` writes a whole number below 1e21 without an exponent, as an integer. */
const decimal = fc.oneof(
  fc.constantFrom(1, 2.5, 0.1, 122.35),
  fc.double({ min: 1, max: 1e22, noNaN: true }),
  fc.double({ min: Number.MIN_VALUE, noNaN: true, noDefaultInfinity: true }),
);

const currency = fc.constantFrom('USD', 'BDT');
const dayOfMonth = orNull(fc.integer({ min: 1, max: 31 }));
const account = fc.record({
  name,
  currency,
  openingMinor: signedAmount,
  kind: fc.constantFrom<AccountKindName>('LIQUID', 'CREDIT_CARD', 'INVESTMENT'),
  payer: orNull(index),
  statementDay: dayOfMonth,
  dueDay: dayOfMonth,
  /** New usual days for a Credit Card, which can leave its earlier days in the ledger. */
  newDays: orNull(fc.record({ statementDay: dayOfMonth, dueDay: dayOfMonth })),
  /** Moves the last statement of a Credit Card, and its due date, by these days. */
  movedStatement: orNull(
    fc.record({ statement: fc.integer({ min: 0, max: 5 }), due: fc.integer({ min: 0, max: 5 }) }),
  ),
});
const category = fc.record({
  name,
  type: fc.constantFrom('EXPENSE', 'INCOME'),
  parent: orNull(index),
  emoji: orNull(fc.constantFrom('🍜', '👨‍👩‍👧‍👦')),
});

const common = { day, note: orNull(savedText), amountMinor: amount };
const tags = fc.array(index, { maxLength: 3 });
const categorized = {
  ...common,
  account: index,
  category: orNull(index),
  excluded: fc.boolean(),
  tags,
  lineItems: fc.array(
    fc.record({ name: savedText, amountMinor: signedAmount, quantity: orNull(decimal) }),
    { maxLength: 3 },
  ),
};
const transaction = fc.oneof(
  fc.record({
    kind: fc.constant('EXPENSE'),
    ...categorized,
    shares: fc.array(fc.record({ person: index, amountMinor: fc.oneof(fc.constant(0), amount) }), {
      maxLength: 3,
    }),
  }),
  fc.record({ kind: fc.constant('INCOME'), ...categorized }),
  fc.record({ kind: fc.constant('DIVIDEND'), ...categorized, investment: index }),
  fc.record({
    kind: fc.constant('REIMBURSEMENT'),
    ...common,
    expense: index,
    paidBy: fc.constantFrom('SHOP', 'PERSON'),
    person: index,
    account: index,
    excluded: fc.boolean(),
    tags,
  }),
  fc.record({
    kind: fc.constant('TRANSFER'),
    ...common,
    from: index,
    to: index,
    receivedMinor: amount,
    tags,
  }),
  fc.record({
    kind: fc.constant('LENDING'),
    ...common,
    lendingKind: fc.constantFrom<LendingKind>(
      ...(['LEND', 'RECEIVE_REPAYMENT', 'BORROW', 'REPAY'] as const),
      ...(['WRITE_OFF_LENT', 'WRITE_OFF_BORROWED'] as const),
    ),
    person: index,
    account: index,
    currency,
    tags,
  }),
  fc.record({ kind: fc.constant('VALUATION'), day, investment: index, totalMinor: amount }),
);

export const randomLedger = fc.record({
  idsNearSafeLimit: fc.boolean(),
  accounts: fc.uniqueArray(account, { maxLength: 6, ...uniqueIgnoringCase }),
  categories: fc.uniqueArray(category, { maxLength: 4, ...uniqueIgnoringCase }),
  people: fc.uniqueArray(fc.record({ name }), { maxLength: 3, ...uniqueIgnoringCase }),
  tags: fc.uniqueArray(fc.record({ name: name.filter((value) => !value.includes(',')) }), {
    minLength: 1,
    maxLength: 4,
    ...uniqueIgnoringCase,
  }),
  transactions: fc.array(transaction, { maxLength: 15, size: 'max' }),
  favorite: orNull(index),
  archived: fc.array(index, { maxLength: 3 }),
  displayRate: orNull(
    fc.record({ base: fc.constant('USD'), quote: fc.constant('BDT'), rate: decimal }),
  ),
});
type Ledger = typeof randomLedger extends fc.Arbitrary<infer T> ? T : never;

/** The rest of a plan stays valid when fast-check removes a row to find a smaller failure. */
const pick = <T>(rows: T[], number: number): T | undefined => rows[number % rows.length];

const decimalText = (minor: number) => {
  const digits = String(Math.abs(minor)).padStart(3, '0');
  return `${minor < 0 ? '-' : ''}${digits.slice(0, -2)}.${digits.slice(-2)}`;
};

/** Restores one row in each table with an id, so that SQLite gives the next ids after it. */
async function startNearSafeLimit() {
  const id = Number.MAX_SAFE_INTEGER - 1000;
  const backup: BackupV2 = {
    schemaVersion: 2,
    accounts: [{ id, name: 'First', currencyCode: 'USD', openingBalanceMinor: 0 }],
    creditCards: [],
    categories: [{ id, name: 'First', type: 'EXPENSE', parentId: null, iconKey: null }],
    people: [{ id, name: 'First' }],
    tags: [{ id, name: 'First' }],
    transactions: [
      {
        id,
        kind: 'EXPENSE',
        direction: null,
        date: 0,
        categoryId: id,
        note: null,
        excludeFromReport: false,
      },
    ],
    legs: [
      { transactionId: id, accountId: id, personId: null, currencyCode: 'USD', amountMinor: -1 },
    ],
    lineItems: [{ id, transactionId: id, name: 'First', amountMinor: 1, quantity: null }],
    transactionTags: [{ transactionId: id, tagId: id }],
    splitShares: [],
    reimbursements: [],
    settings: { favoriteAccountId: id, displayRate: null },
  };
  await restoreBackup(
    backupStore,
    {
      pickJsonDocument: async () => ({ uri: 'content://first', name: 'first.json' }),
      readText: async () => JSON.stringify(backup),
    },
    async () => true,
  );
}

type SavedAccount = { id: number; kind: AccountKindName; currencyCode: string };

async function moveLastStatement(accountId: number, by: { statement: number; due: number }) {
  const bill = (await creditCardBills()).find((card) => card.accountId === accountId);
  const statements = bill?.statements;
  if (!statements) return;
  const { month, statementDate, dueDate } = statements.last;
  const movedDate = Math.min(statementDate + by.statement, statements.next.statementDate - 1);
  await saveStatement(accountId, {
    month,
    statementDate: movedDate,
    dueDate: dueDate === null ? null : Math.max(dueDate, movedDate + 1) + by.due,
  });
}

async function saveAccounts(plans: Ledger['accounts']) {
  const saved: SavedAccount[] = await listManagedAccounts();
  for (const plan of plans) {
    const payers = saved.filter(({ kind }) => kind === 'LIQUID');
    const kind: AccountKind =
      plan.kind === 'CREDIT_CARD'
        ? {
            kind: plan.kind,
            card: {
              parentAccountId:
                plan.payer === null ? null : required(pick(payers, plan.payer), 'card payer').id,
              statementDay: plan.statementDay,
              dueDay: plan.dueDay,
            },
          }
        : { kind: plan.kind };
    const openingMinor =
      plan.kind === 'INVESTMENT' ? smallInvestmentAmount(plan.openingMinor) : plan.openingMinor;
    const [id] = await addAccounts({
      name: plan.name,
      currencyCode: plan.currency,
      openingBalance: decimalText(openingMinor),
      ...kind,
    });
    saved.push({ id, kind: plan.kind, currencyCode: plan.currency });
    if (kind.kind !== 'CREDIT_CARD') continue;
    if (plan.newDays)
      await updateAccount(id, {
        name: plan.name,
        currencyCode: plan.currency,
        openingBalance: decimalText(openingMinor),
        ...kind,
        card: { ...kind.card, ...plan.newDays },
      });
    if (plan.movedStatement) await moveLastStatement(id, plan.movedStatement);
  }
  return saved;
}

async function saveCategories(plans: Ledger['categories']) {
  const saved: { id: number; type: 'EXPENSE' | 'INCOME' }[] = [];
  for (const { name, type, parent, emoji } of plans) {
    const parents = saved.filter((row) => row.type === type);
    const parentId = parent === null ? null : (pick(parents, parent)?.id ?? null);
    saved.push({ id: await addCategory(name, type, { parentId, emoji }), type });
  }
  return saved;
}

type Rows = {
  accounts: SavedAccount[];
  categories: Awaited<ReturnType<typeof saveCategories>>;
  personIds: number[];
  tagNames: string[];
};

async function saveTransactions(plans: Ledger['transactions'], rows: Rows) {
  const { accounts, categories, personIds, tagNames } = rows;
  const spending = accounts.filter(({ kind }) => kind !== 'INVESTMENT');
  const liquid = accounts.filter(({ kind }) => kind === 'LIQUID');
  const investments = accounts.filter(({ kind }) => kind === 'INVESTMENT');
  const expenses: { id: number; day: number; currencyCode: string; payerIds: number[] }[] = [];
  const lendingTotals = new Set<string>();
  const lastValuationDays = new Map<number, number>();
  const notBeforeLastValuation = (investmentId: number, day: number) => {
    const latest = Math.max(day, lastValuationDays.get(investmentId) ?? 0);
    lastValuationDays.set(investmentId, latest);
    return latest;
  };
  const tagText = (numbers: number[]) => numbers.map((n) => pick(tagNames, n)).join(',');
  const categoryId = (number: number | null, type: 'EXPENSE' | 'INCOME') =>
    number === null
      ? null
      : (pick(
          categories.filter((row) => row.type === type),
          number,
        )?.id ?? null);

  for (const plan of plans) {
    const date = dateFromEpochDay(plan.day);
    switch (plan.kind) {
      case 'EXPENSE': {
        const { id: accountId, currencyCode } = required(pick(spending, plan.account), 'Account');
        const shareByPerson = new Map<number, number>();
        for (const { person, amountMinor } of plan.shares) {
          const personId = pick(personIds, person);
          if (personId !== undefined) shareByPerson.set(personId, amountMinor);
        }
        const payerIds = [...shareByPerson.keys()];
        const id = await addedId(() =>
          addQuickTransaction(
            {
              type: 'EXPENSE',
              amountMinor: plan.amountMinor,
              accountId,
              categoryId: categoryId(plan.category, 'EXPENSE'),
              shares: [...shareByPerson].map(([personId, amountMinor]) => ({
                personId,
                amountMinor,
              })),
              lineItems: plan.lineItems,
              excludeFromReport: plan.excluded,
              date,
              note: plan.note,
            },
            tagText(plan.tags),
          ),
        );
        expenses.push({ id, day: plan.day, currencyCode, payerIds });
        break;
      }
      case 'INCOME':
      case 'DIVIDEND': {
        const investment =
          plan.kind === 'DIVIDEND' ? pick(investments, plan.investment) : undefined;
        await addQuickTransaction(
          {
            type: 'INCOME',
            amountMinor: plan.amountMinor,
            accountId: required(pick(investment ? liquid : spending, plan.account), 'Account').id,
            categoryId: categoryId(plan.category, 'INCOME'),
            investmentAccountId: investment?.id,
            lineItems: plan.lineItems,
            excludeFromReport: plan.excluded,
            date,
            note: plan.note,
          },
          tagText(plan.tags),
        );
        break;
      }
      case 'REIMBURSEMENT': {
        const expense = pick(expenses, plan.expense);
        if (!expense) break;
        const destinations = spending.filter((row) => row.currencyCode === expense.currencyCode);
        await addQuickTransaction(
          {
            type: 'INCOME',
            amountMinor: plan.amountMinor,
            accountId: required(pick(destinations, plan.account), 'Account').id,
            categoryId: null,
            reimbursement: {
              expenseId: expense.id,
              personId:
                plan.paidBy === 'SHOP' ? null : (pick(expense.payerIds, plan.person) ?? null),
            },
            excludeFromReport: plan.excluded,
            date: dateFromEpochDay(Math.max(plan.day, expense.day)),
            note: plan.note,
          },
          tagText(plan.tags),
        );
        break;
      }
      case 'TRANSFER': {
        const from = required(pick(accounts, plan.from), 'source Account');
        const to = pick(
          accounts.filter((row) => row !== from),
          plan.to,
        );
        if (!to) break;
        const isInvested = from.kind === 'INVESTMENT' || to.kind === 'INVESTMENT';
        const limited = isInvested ? smallInvestmentAmount : (minor: number) => minor;
        await addTransfer({
          fromAccountId: from.id,
          toAccountId: to.id,
          amountMinor: limited(plan.amountMinor),
          receivedAmountMinor: limited(plan.receivedMinor),
          date,
          note: plan.note,
          tagText: tagText(plan.tags),
        });
        break;
      }
      case 'LENDING': {
        const personId = pick(personIds, plan.person);
        if (personId === undefined) break;
        const writeOff =
          plan.lendingKind === 'WRITE_OFF_LENT' || plan.lendingKind === 'WRITE_OFF_BORROWED';
        const account = required(pick(spending, plan.account), 'Account');
        const currencyCode = writeOff ? plan.currency : account.currencyCode;
        const total = `${personId} ${currencyCode} ${plan.lendingKind}`;
        const limit = lendingTotals.has(total) ? largestSmallAmount : largestAmountInSafeSum;
        lendingTotals.add(total);
        await addLending({
          personId,
          kind: plan.lendingKind,
          amountMinor: Math.min(plan.amountMinor, limit),
          date: plan.day,
          note: plan.note,
          confirmOverpayment: true,
          ...(writeOff ? { currencyCode } : { accountId: account.id, tagText: tagText(plan.tags) }),
        });
        break;
      }
      case 'VALUATION': {
        const investment = pick(investments, plan.investment);
        if (!investment) break;
        const valuationDay = notBeforeLastValuation(investment.id, plan.day);
        const totalMinor = Math.min(plan.totalMinor, largestAmountInSafeSum);
        await recordValuation(investment.id, totalMinor, valuationDay).catch((error: Error) => {
          if (error.message !== 'Enter a different value.') throw error;
          return recordValuation(investment.id, totalMinor + 1, valuationDay);
        });
        break;
      }
    }
  }
}

export async function saveLedger(ledger: Ledger) {
  if (ledger.idsNearSafeLimit) await startNearSafeLimit();
  const accounts = await saveAccounts(ledger.accounts);
  const categories = await saveCategories(ledger.categories);
  const personIds: number[] = [];
  for (const { name } of ledger.people) personIds.push((await createPerson(name)).id);
  const tagNames = ledger.tags.map((tag) => tag.name);
  await saveTransactions(ledger.transactions, { accounts, categories, personIds, tagNames });

  const candidates = accounts.filter(({ kind }) => kind !== 'INVESTMENT');
  if (ledger.favorite !== null)
    await setFavoriteAccount(required(pick(candidates, ledger.favorite), 'favorite').id);
  await saveDisplayRate(ledger.displayRate);
  for (const number of ledger.archived)
    await archiveAccount(required(pick(accounts, number), 'Account').id);
}
