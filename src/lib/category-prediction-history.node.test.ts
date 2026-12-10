import assert from 'node:assert/strict';
import { beforeEach, test } from 'node:test';
import { registerSqliteStandIn } from '../test/node-sqlite-stand-in.ts';
import type { QuickAddInput } from './quick-add-tags.ts';

registerSqliteStandIn();
const { freshDatabase } = await import('../test/fresh-database.ts');
const { addCategory, addedId, addLending, liquid, replaceAccounts } =
  await import('../test/app-data.ts');
const { createPerson } = await import('./lending.ts');
const { addQuickTransaction } = await import('./quick-add-tags.ts');
const { addTransfer } = await import('./transfers.ts');
const { listCategoryEvidence } = await import('./category-prediction-history.ts');

/** 4 October 2024, and its epoch day. */
const date = new Date(2024, 9, 4, 12);
const day = 20000;
let taka: number;
let dollars: number;
let food: number;
let transport: number;
let salary: number;

beforeEach(async () => {
  await freshDatabase();
  [taka, dollars] = await replaceAccounts(
    liquid('Taka', '0', 'BDT'),
    liquid('Dollars', '0', 'USD'),
  );
  food = await addCategory('Food', 'EXPENSE');
  transport = await addCategory('Transport', 'EXPENSE');
  salary = await addCategory('Salary', 'INCOME');
});

/** Saves an Expense or Income, from Taka on `date` unless the input says otherwise. */
function add(input: Partial<QuickAddInput> & Pick<QuickAddInput, 'amountMinor' | 'categoryId'>) {
  return addQuickTransaction(
    {
      type: 'EXPENSE',
      accountId: taka,
      date,
      note: null,
      ...input,
    },
    '',
  );
}

test('history isolates type and Currency and leaves out lending and Transfers', async () => {
  await add({ categoryId: food, amountMinor: 100 });
  await add({ categoryId: food, amountMinor: 200, accountId: dollars });
  await add({ categoryId: transport, amountMinor: 300 });
  await add({ type: 'INCOME', categoryId: salary, amountMinor: 400 });
  const person = await createPerson('Rafi');
  await addLending({
    date: day,
    personId: person.id,
    kind: 'LEND',
    amountMinor: 500,
    accountId: taka,
  });
  await addTransfer({
    amountMinor: 600,
    fromAccountId: taka,
    toAccountId: dollars,
    receivedAmountMinor: 6,
    note: null,
    date,
  });

  assert.deepEqual(await listCategoryEvidence('EXPENSE', 'BDT'), [
    { categoryId: food, accountId: taka, amountMinor: 100, day, note: null },
    { categoryId: transport, accountId: taka, amountMinor: 300, day, note: null },
  ]);
  assert.deepEqual(await listCategoryEvidence('INCOME', 'BDT'), [
    { categoryId: salary, accountId: taka, amountMinor: 400, day, note: null },
  ]);
  assert.deepEqual(await listCategoryEvidence('EXPENSE', 'USD'), [
    { categoryId: food, accountId: dollars, amountMinor: 200, day, note: null },
  ]);
});

test('history includes the day and note of each Transaction', async () => {
  await add({
    categoryId: food,
    amountMinor: 500,
    date: new Date(2024, 9, 2, 12),
    note: 'Shwapno',
  });
  await add({ categoryId: food, amountMinor: 700, date: new Date(2024, 9, 3, 12) });

  assert.deepEqual(await listCategoryEvidence('EXPENSE', 'BDT'), [
    { categoryId: food, accountId: taka, amountMinor: 500, day: 19998, note: 'Shwapno' },
    { categoryId: food, accountId: taka, amountMinor: 700, day: 19999, note: null },
  ]);
});

test('an Income without a Category, such as a reimbursement, gives no history', async () => {
  const person = await createPerson('Rafi');
  const expenseId = await addedId(() =>
    add({
      categoryId: food,
      amountMinor: 1000,
      shares: [{ personId: person.id, amountMinor: 500 }],
    }),
  );
  await add({
    type: 'INCOME',
    categoryId: null,
    amountMinor: 500,
    reimbursement: { expenseId, personId: person.id },
  });

  assert.deepEqual(await listCategoryEvidence('INCOME', 'BDT'), []);
});
