import assert from 'node:assert/strict';
import { beforeEach, test } from 'node:test';
import { emptyCardSettings } from './account-kind.ts';
import { assertGuardMatchesSql } from '../test/account-kind-fixtures.ts';
import { registerSqliteStandIn } from '../test/node-sqlite-stand-in.ts';
import { required, requiredKind } from '../test/required.ts';
import type { AccountInput } from './accounts.ts';

registerSqliteStandIn();
const { failCommits, sqlite } = await import('../test/expo-sqlite-stand-in.ts');
const { liquid, storedAccount } = await import('../test/app-data.ts');
const { freshDatabase } = await import('../test/fresh-database.ts');
const { subscribeDataChanges } = await import('./data-changes.ts');
const { recordValuation } = await import('./investments.ts');
const { addQuickTransaction } = await import('./quick-add-tags.ts');
const {
  archiveAccount,
  cardPayerSql,
  createAccount,
  deleteAccount,
  isCardPayer,
  listManagedAccounts,
  parseOpeningBalance,
  restoreAccount,
  setFavoriteAccount,
  updateAccount,
} = await import('./accounts.ts');

beforeEach(freshDatabase);

const favorite = async () => (await listManagedAccounts()).find((a) => a.isFavorite === 1);

test('opening balance parses exact minor units, including negative and zero', () => {
  assert.equal(parseOpeningBalance('-12.34'), -1234);
  assert.equal(parseOpeningBalance('0'), 0);
  assert.equal(parseOpeningBalance('+2.5'), 250);
  for (const value of ['', '1.234', '1e3', 'NaN', '90071992547410', '1,000'])
    assert.throws(() => parseOpeningBalance(value));
});

test('creation validates before writing, parameterizes names and stores currency and opening balance', async () => {
  for (const input of [
    { name: ' ', currencyCode: 'USD', openingBalance: '0', kind: 'LIQUID' },
    { name: 'Cash', currencyCode: 'US$ ', openingBalance: '0', kind: 'LIQUID' },
    { name: 'Cash', currencyCode: 'USD', openingBalance: '1.234', kind: 'LIQUID' },
  ] satisfies AccountInput[])
    await assert.rejects(createAccount(input));
  assert.deepEqual(
    (await listManagedAccounts()).map((a) => a.name),
    ['Cash'],
  );
  await createAccount({
    name: "  O'Brien; DROP TABLE accounts; -- ",
    currencyCode: ' bdt ',
    openingBalance: '-10.01',
    kind: 'LIQUID',
  });
  await createAccount({
    name: 'Savings',
    currencyCode: 'USD',
    openingBalance: '25',
    kind: 'LIQUID',
  });
  await assert.rejects(
    createAccount({ name: ' savings ', currencyCode: 'EUR', openingBalance: '0', kind: 'LIQUID' }),
    /already exists/,
  );
  const obrien = required(await storedAccount("O'Brien; DROP TABLE accounts; --"));
  assert.equal(obrien.currencyCode, 'BDT');
  assert.equal(obrien.openingBalanceMinor, -1001);
  const savings = required(await storedAccount('Savings'));
  assert.equal(savings.openingBalanceMinor, 2500);
  await setFavoriteAccount(savings.id);
  assert.equal((await listManagedAccounts())[0].name, 'Savings');
});

test('Account cache notification follows commit and excludes failed writes', async () => {
  const events: { inTransaction: boolean; found: Record<string, unknown> | undefined }[] = [];
  const unsubscribe = subscribeDataChanges(() =>
    events.push({
      inTransaction: sqlite.isTransaction,
      found: sqlite.prepare('SELECT id FROM accounts WHERE name = ?').get('Cache notification'),
    }),
  );
  try {
    await createAccount({
      name: 'Cache notification',
      currencyCode: 'USD',
      openingBalance: '1',
      kind: 'LIQUID',
    });
    assert.equal(events.length, 1);
    assert.equal(events[0].inTransaction, false, 'observers must only see committed writes');
    assert.equal(
      required(events[0].found).id,
      required(await storedAccount('Cache notification')).id,
    );
    const recover = failCommits(new Error('Disk full'));
    await assert.rejects(
      createAccount({
        name: 'Rolled back notification',
        currencyCode: 'USD',
        openingBalance: '1',
        kind: 'LIQUID',
      }),
      /Disk full/,
    );
    recover();
    assert.equal(await storedAccount('Rolled back notification'), undefined);
    assert.equal(events.length, 1, 'rollback must not refresh the cache');
    await assert.rejects(
      createAccount({
        name: 'Cache notification',
        currencyCode: 'USD',
        openingBalance: '1',
        kind: 'LIQUID',
      }),
    );
    assert.equal(events.length, 1, 'rejected duplicate must not refresh the cache');
  } finally {
    unsubscribe();
  }
});

test('cards keep non-card parents across Currencies; imported Accounts can be renamed and converted', async () => {
  await createAccount({
    name: 'Card parent',
    currencyCode: 'USD',
    openingBalance: '100',
    kind: 'LIQUID',
  });
  const parent = required((await listManagedAccounts()).find((a) => a.name === 'Card parent'));
  await createAccount({
    name: 'Credit card',
    currencyCode: 'USD',
    openingBalance: '-25',
    kind: 'CREDIT_CARD',
    card: { parentAccountId: parent.id, statementDay: 20, dueDay: 5 },
  });
  const card = required((await listManagedAccounts()).find((a) => a.name === 'Credit card'));
  assert.equal(card.kind, 'CREDIT_CARD');
  assert.deepEqual(card.card, { parentAccountId: parent.id, statementDay: 20, dueDay: 5 });
  assert.equal(card.openingBalanceMinor, -2500);
  await assert.rejects(
    updateAccount(parent.id, {
      name: parent.name,
      currencyCode: 'USD',
      openingBalance: '100',
      kind: 'CREDIT_CARD',
      card: emptyCardSettings,
    }),
    /Change the cards/,
  );
  await assert.rejects(
    updateAccount(card.id, {
      name: card.name,
      currencyCode: 'USD',
      openingBalance: '-25',
      kind: 'INVESTMENT',
    }),
    /Change this Credit Card to a Liquid Account first\./,
  );
  await createAccount({
    name: 'Different Currency',
    currencyCode: 'BDT',
    openingBalance: '0',
    kind: 'CREDIT_CARD',
    card: { parentAccountId: parent.id, statementDay: null, dueDay: null },
  });
  await assert.rejects(
    createAccount({
      name: 'Card parent cycle',
      currencyCode: 'USD',
      openingBalance: '0',
      kind: 'CREDIT_CARD',
      card: { parentAccountId: card.id, statementDay: null, dueDay: null },
    }),
    /liquid Account/,
  );
  await assert.rejects(
    createAccount({
      name: 'Invalid day',
      currencyCode: 'USD',
      openingBalance: '0',
      kind: 'CREDIT_CARD',
      card: { parentAccountId: null, statementDay: null, dueDay: 32 },
    }),
    /between 1 and 31/,
  );
  await updateAccount(card.id, {
    name: 'Renamed card',
    currencyCode: 'USD',
    openingBalance: '-25',
    kind: 'CREDIT_CARD',
    card: emptyCardSettings,
  });
  assert.equal(
    requiredKind(
      (await listManagedAccounts()).find((a) => a.id === card.id),
      'CREDIT_CARD',
    ).card.parentAccountId,
    null,
  );
  await updateAccount(card.id, {
    name: 'Renamed account',
    currencyCode: 'USD',
    openingBalance: '25',
    kind: 'LIQUID',
  });
  assert.deepEqual(
    required((await listManagedAccounts()).find((a) => a.id === card.id)).kind,
    'LIQUID',
  );
});

test('archiving hides an Account, reassigns Favorite, clears Card parent, and restores cleanly', async () => {
  await createAccount({
    name: 'Archive Parent',
    currencyCode: 'BDT',
    openingBalance: '50',
    kind: 'LIQUID',
  });
  await createAccount({
    name: 'Archive Fallback',
    currencyCode: 'BDT',
    openingBalance: '10',
    kind: 'LIQUID',
  });
  const all = await listManagedAccounts();
  const parent = required(all.find((a) => a.name === 'Archive Parent'));
  const fallback = required(all.find((a) => a.name === 'Archive Fallback'));
  await createAccount({
    name: 'Archive Card',
    currencyCode: 'BDT',
    openingBalance: '-20',
    kind: 'CREDIT_CARD',
    card: { parentAccountId: parent.id, statementDay: null, dueDay: null },
  });
  const card = required((await listManagedAccounts()).find((a) => a.name === 'Archive Card'));
  await setFavoriteAccount(parent.id);

  await archiveAccount(parent.id);
  const afterArchive = await listManagedAccounts();
  assert.equal(required(afterArchive.find((a) => a.id === parent.id)).archived, true);
  assert.equal(required(afterArchive.find((a) => a.id === parent.id)).isFavorite, 0);
  assert.equal(
    required(await favorite()).id,
    card.id,
    'favorite moves to the first active Liquid Account or Credit Card by name',
  );
  assert.equal(
    requiredKind(
      afterArchive.find((a) => a.id === card.id),
      'CREDIT_CARD',
    ).card.parentAccountId,
    null,
  );

  await assert.rejects(
    createAccount({
      name: 'Card With Archived Parent',
      currencyCode: 'BDT',
      openingBalance: '0',
      kind: 'CREDIT_CARD',
      card: { parentAccountId: parent.id, statementDay: null, dueDay: null },
    }),
    /liquid Account/,
  );

  await restoreAccount(parent.id);
  const afterRestore = await listManagedAccounts();
  assert.equal(required(afterRestore.find((a) => a.id === parent.id)).archived, false);
  assert.equal(
    requiredKind(
      afterRestore.find((a) => a.id === card.id),
      'CREDIT_CARD',
    ).card.parentAccountId,
    null,
  );

  for (const account of afterRestore.filter((a) => !a.archived)) await archiveAccount(account.id);
  assert.equal(
    (await listManagedAccounts()).some((a) => a.isFavorite === 1),
    false,
  );
  await createAccount({
    name: 'Archive Fund',
    currencyCode: 'BDT',
    openingBalance: '0',
    kind: 'INVESTMENT',
  });
  const fund = required((await listManagedAccounts()).find((a) => a.name === 'Archive Fund'));
  await archiveAccount(fund.id);
  await restoreAccount(fund.id);
  assert.equal(
    (await listManagedAccounts()).some((a) => a.isFavorite === 1),
    false,
    'a restored Investment does not become the Favorite',
  );
  await restoreAccount(fallback.id);
  assert.equal(
    required((await listManagedAccounts()).find((a) => a.id === fallback.id)).isFavorite,
    1,
  );

  await assert.rejects(archiveAccount(999999), /Account not found/);
  await assert.rejects(restoreAccount(999999), /Account not found/);
});

test('listManagedAccounts reports isDeletable and deleteAccount cleans up links and favorite', async () => {
  await createAccount(liquid('Delete Parent', '50', 'BDT'));
  await createAccount(liquid('Delete Fallback', '0', 'BDT'));
  const initial = await listManagedAccounts();
  const parent = required(initial.find((a) => a.name === 'Delete Parent'));
  assert.equal(parent.isDeletable, 1);

  await createAccount({
    name: 'Delete Card',
    currencyCode: 'BDT',
    openingBalance: '-10',
    kind: 'CREDIT_CARD',
    card: { ...emptyCardSettings, parentAccountId: parent.id },
  });
  const card = required((await listManagedAccounts()).find((a) => a.name === 'Delete Card'));
  assert.equal(card.isDeletable, 1);
  await setFavoriteAccount(parent.id);

  await deleteAccount(parent.id);
  const afterParentDelete = await listManagedAccounts();
  assert.equal(
    afterParentDelete.some((a) => a.id === parent.id),
    false,
  );
  assert.equal(
    requiredKind(
      afterParentDelete.find((a) => a.id === card.id),
      'CREDIT_CARD',
    ).card.parentAccountId,
    null,
  );
  assert.equal(
    required(await favorite()).id,
    required(await storedAccount('Cash')).id,
    'favorite moves to the first active Liquid Account or Credit Card by name',
  );

  await deleteAccount(card.id);
  assert.equal(
    (await listManagedAccounts()).some((a) => a.id === card.id),
    false,
  );
  assert.equal(
    sqlite.prepare('SELECT 1 FROM credit_cards WHERE accountId = ?').get(card.id),
    undefined,
  );

  await createAccount({
    name: 'Empty Investment',
    currencyCode: 'BDT',
    openingBalance: '100',
    kind: 'INVESTMENT',
  });
  const investment = required(
    (await listManagedAccounts()).find((a) => a.name === 'Empty Investment'),
  );
  assert.equal(investment.isDeletable, 1);
  await archiveAccount(investment.id);
  assert.equal(
    required((await listManagedAccounts()).find((a) => a.id === investment.id)).isDeletable,
    1,
    'archived empty Investment stays deletable',
  );
  await deleteAccount(investment.id);
  assert.equal(
    (await listManagedAccounts()).some((a) => a.id === investment.id),
    false,
  );
  assert.equal(
    sqlite.prepare('SELECT 1 FROM investments WHERE accountId = ?').get(investment.id),
    undefined,
  );

  await assert.rejects(deleteAccount(999999), /Account not found/);
});

test('deleteAccount rejects Accounts with Legs or Investments with linked Dividends without side effects', async () => {
  await createAccount(liquid('Used Bank', '0', 'BDT'));
  await createAccount({
    name: 'Dividend Fund',
    currencyCode: 'BDT',
    openingBalance: '0',
    kind: 'INVESTMENT',
  });
  const before = await listManagedAccounts();
  const usedBank = required(before.find((a) => a.name === 'Used Bank'));
  const divFund = required(before.find((a) => a.name === 'Dividend Fund'));

  await createAccount({
    name: 'Used Bank Card',
    currencyCode: 'BDT',
    openingBalance: '0',
    kind: 'CREDIT_CARD',
    card: { ...emptyCardSettings, parentAccountId: usedBank.id },
  });
  const card = required((await listManagedAccounts()).find((a) => a.name === 'Used Bank Card'));
  await setFavoriteAccount(usedBank.id);

  await addQuickTransaction(
    {
      type: 'INCOME',
      amountMinor: 500,
      accountId: usedBank.id,
      categoryId: null,
      investmentAccountId: divFund.id,
      date: new Date(2024, 9, 4),
      note: null,
    },
    '',
  );

  const afterTx = await listManagedAccounts();
  assert.equal(required(afterTx.find((a) => a.id === usedBank.id)).isDeletable, 0);
  assert.equal(required(afterTx.find((a) => a.id === divFund.id)).isDeletable, 0);

  await assert.rejects(
    deleteAccount(usedBank.id),
    /A Transaction now uses this Account, so it cannot be deleted\. Archive it instead\./,
  );
  await assert.rejects(
    deleteAccount(divFund.id),
    /A Transaction now uses this Investment, so it cannot be deleted\. Archive it instead\./,
  );

  const afterReject = await listManagedAccounts();
  assert.equal(required(afterReject.find((a) => a.id === usedBank.id)).isFavorite, 1);
  assert.equal(
    requiredKind(
      afterReject.find((a) => a.id === card.id),
      'CREDIT_CARD',
    ).card.parentAccountId,
    usedBank.id,
  );

  await createAccount({
    name: 'Valued Fund',
    currencyCode: 'BDT',
    openingBalance: '0',
    kind: 'INVESTMENT',
  });
  const valuedFund = required((await listManagedAccounts()).find((a) => a.name === 'Valued Fund'));
  await recordValuation(valuedFund.id, 200, 20001);
  assert.equal(
    required((await listManagedAccounts()).find((a) => a.id === valuedFund.id)).isDeletable,
    0,
  );
  await assert.rejects(
    deleteAccount(valuedFund.id),
    /A Transaction now uses this Investment, so it cannot be deleted\. Archive it instead\./,
  );
});

test('deleteAccount notifies listeners after commit, and a restored Account becomes the favorite when none is saved', async () => {
  for (const a of (await listManagedAccounts()).filter((x) => !x.archived))
    await archiveAccount(a.id);
  await createAccount(liquid('Solo Favorite', '0', 'BDT'));
  const solo = required((await listManagedAccounts()).find((a) => a.name === 'Solo Favorite'));
  await setFavoriteAccount(solo.id);

  let notifications = 0;
  const unsubscribe = subscribeDataChanges(() => {
    notifications += 1;
  });
  try {
    await deleteAccount(solo.id);
    assert.equal(notifications, 1);
    await assert.rejects(deleteAccount(999999), /Account not found/);
    assert.equal(notifications, 1, 'failed delete must not notify');
    const cash = required(await storedAccount('Cash'));
    await restoreAccount(cash.id);
    assert.equal(
      required(await favorite()).id,
      cash.id,
      'a restored Account becomes the favorite only when no favorite is saved',
    );
  } finally {
    unsubscribe();
  }
});

test('the card payer guard and SQL accept the same Accounts', async () => {
  assert.deepEqual(await assertGuardMatchesSql(isCardPayer, cardPayerSql), [1]);
});
