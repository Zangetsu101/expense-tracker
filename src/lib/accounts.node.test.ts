import assert from 'node:assert/strict';
import { test } from 'node:test';
import { DatabaseSync } from 'node:sqlite';
import { legsSchema } from './legs-schema.ts';
import { registerHooks, stripTypeScriptTypes } from 'node:module';
import { emptyCardSettings } from './account-kind.ts';
import { assertGuardMatchesSql } from '../test/account-kind-fixtures.ts';

const db = new DatabaseSync(':memory:');
let failCommit = false;
db.exec(legsSchema);
const adapter = {
  runAsync: async (sql, params) => {
    const result = db.prepare(sql).run(...params);
    return { ...result, lastInsertRowId: Number(result.lastInsertRowid) };
  },
  getAllAsync: async (sql, params = []) => db.prepare(sql).all(...params),
  getFirstAsync: async (sql, params) => db.prepare(sql).get(...params) ?? null,
  async withExclusiveTransactionAsync(callback) {
    db.exec('SAVEPOINT create_account');
    try {
      const result = await callback(adapter);
      if (failCommit) throw new Error('commit failed');
      db.exec('RELEASE create_account');
      return result;
    } catch (error) {
      db.exec('ROLLBACK TO create_account; RELEASE create_account');
      throw error;
    }
  },
};
globalThis.__accountsTestDb = adapter;
registerHooks({
  resolve(specifier, context, next) {
    if (specifier === './database') return { url: 'test:database', shortCircuit: true };
    return next(specifier, context);
  },
  load(url, context, next) {
    if (url === 'test:database')
      return {
        format: 'module',
        source:
          'export const database = async () => globalThis.__accountsTestDb; export const isFavoriteSql = (a) => `(${a}.id IS (SELECT CAST(value AS INTEGER) FROM app_settings WHERE key = \'favoriteAccountId\'))`; export async function setFavoriteAccount(id) { const row = globalThis.__accountsTestDb; const accounts = await row.getAllAsync("SELECT id FROM accounts"); if (!accounts.some(a => a.id === id)) throw Error("Account not found."); await row.runAsync("INSERT OR REPLACE INTO app_settings (key, value) VALUES (\'favoriteAccountId\', ?)", [String(id)]); }',
        shortCircuit: true,
      };
    if (url.endsWith('.ts')) {
      const loaded = next(url, { ...context, format: 'module' });
      return {
        ...loaded,
        format: 'module',
        source: stripTypeScriptTypes(loaded.source.toString()),
      };
    }
    return next(url, context);
  },
});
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
  ])
    await assert.rejects(createAccount(input));
  assert.equal((await listManagedAccounts()).length, 0);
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
  const rows = await listManagedAccounts();
  assert.equal(rows[0].name, "O'Brien; DROP TABLE accounts; --");
  assert.equal(rows[0].currencyCode, 'BDT');
  assert.equal(rows[0].openingBalanceMinor, -1001);
  assert.equal(rows[1].openingBalanceMinor, 2500);
  await setFavoriteAccount(rows[1].id);
  assert.equal((await listManagedAccounts())[0].name, 'Savings');
});

test('Account cache notification follows commit and excludes failed writes', async () => {
  const { subscribeDataChanges } = await import('./data-changes.ts');
  const events = [];
  const unsubscribe = subscribeDataChanges(() =>
    events.push({
      inTransaction: db.isTransaction,
      found: db.prepare('SELECT id FROM accounts WHERE name = ?').get('Cache notification'),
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
    assert.ok(events[0].found);
    failCommit = true;
    await assert.rejects(
      createAccount({
        name: 'Rolled back notification',
        currencyCode: 'USD',
        openingBalance: '1',
        kind: 'LIQUID',
      }),
      /commit failed/,
    );
    assert.equal(
      db.prepare('SELECT id FROM accounts WHERE name = ?').get('Rolled back notification'),
      undefined,
    );
    assert.equal(events.length, 1, 'rollback must not refresh the cache');
    failCommit = false;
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
    failCommit = false;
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
  const parent = (await listManagedAccounts()).find((a) => a.name === 'Card parent');
  await createAccount({
    name: 'Credit card',
    currencyCode: 'USD',
    openingBalance: '-25',
    kind: 'CREDIT_CARD',
    card: { parentAccountId: parent.id, statementDay: 20, dueDay: 5 },
  });
  const card = (await listManagedAccounts()).find((a) => a.name === 'Credit card');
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
    (await listManagedAccounts()).find((a) => a.id === card.id).card.parentAccountId,
    null,
  );
  await updateAccount(card.id, {
    name: 'Renamed account',
    currencyCode: 'USD',
    openingBalance: '25',
    kind: 'LIQUID',
  });
  assert.deepEqual((await listManagedAccounts()).find((a) => a.id === card.id).kind, 'LIQUID');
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
  const parent = all.find((a) => a.name === 'Archive Parent');
  const fallback = all.find((a) => a.name === 'Archive Fallback');
  await createAccount({
    name: 'Archive Card',
    currencyCode: 'BDT',
    openingBalance: '-20',
    kind: 'CREDIT_CARD',
    card: { parentAccountId: parent.id, statementDay: null, dueDay: null },
  });
  const card = (await listManagedAccounts()).find((a) => a.name === 'Archive Card');
  await setFavoriteAccount(parent.id);

  await archiveAccount(parent.id);
  const afterArchive = await listManagedAccounts();
  assert.equal(afterArchive.find((a) => a.id === parent.id).archived, true);
  assert.equal(afterArchive.find((a) => a.id === parent.id).isFavorite, 0);
  assert.equal(
    afterArchive.some((a) => a.isFavorite === 1 && !a.archived),
    true,
    'favorite moves to another active Account',
  );
  assert.equal(afterArchive.find((a) => a.id === card.id).card.parentAccountId, null);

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
  assert.equal(afterRestore.find((a) => a.id === parent.id).archived, false);
  assert.equal(afterRestore.find((a) => a.id === card.id).card.parentAccountId, null);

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
  const fund = (await listManagedAccounts()).find((a) => a.name === 'Archive Fund');
  await archiveAccount(fund.id);
  await restoreAccount(fund.id);
  assert.equal(
    (await listManagedAccounts()).some((a) => a.isFavorite === 1),
    false,
    'a restored Investment does not become the Favorite',
  );
  await restoreAccount(fallback.id);
  assert.equal((await listManagedAccounts()).find((a) => a.id === fallback.id).isFavorite, 1);

  await assert.rejects(archiveAccount(999999), /Account not found/);
  await assert.rejects(restoreAccount(999999), /Account not found/);
});

test('listManagedAccounts reports isDeletable and deleteAccount cleans up links and favorite', async () => {
  await createAccount({ name: 'Delete Parent', currencyCode: 'BDT', openingBalance: '50' });
  await createAccount({ name: 'Delete Fallback', currencyCode: 'BDT', openingBalance: '0' });
  const initial = await listManagedAccounts();
  const parent = initial.find((a) => a.name === 'Delete Parent');
  assert.equal(parent.isDeletable, 1);

  await createAccount({
    name: 'Delete Card',
    currencyCode: 'BDT',
    openingBalance: '-10',
    kind: 'CREDIT_CARD',
    card: { ...emptyCardSettings, parentAccountId: parent.id },
  });
  const card = (await listManagedAccounts()).find((a) => a.name === 'Delete Card');
  assert.equal(card.isDeletable, 1);
  await setFavoriteAccount(parent.id);

  await deleteAccount(parent.id);
  const afterParentDelete = await listManagedAccounts();
  assert.equal(
    afterParentDelete.some((a) => a.id === parent.id),
    false,
  );
  assert.equal(afterParentDelete.find((a) => a.id === card.id).card.parentAccountId, null);
  assert.equal(
    afterParentDelete.some((a) => a.isFavorite === 1 && !a.archived && a.kind !== 'INVESTMENT'),
    true,
    'favorite moves to another active non-Investment Account',
  );

  await deleteAccount(card.id);
  assert.equal(
    (await listManagedAccounts()).some((a) => a.id === card.id),
    false,
  );
  assert.equal(
    db.prepare('SELECT 1 FROM credit_cards WHERE accountId = ?').get(card.id),
    undefined,
  );

  await createAccount({
    name: 'Empty Investment',
    currencyCode: 'BDT',
    openingBalance: '100',
    kind: 'INVESTMENT',
  });
  const investment = (await listManagedAccounts()).find((a) => a.name === 'Empty Investment');
  assert.equal(investment.isDeletable, 1);
  await archiveAccount(investment.id);
  assert.equal(
    (await listManagedAccounts()).find((a) => a.id === investment.id).isDeletable,
    1,
    'archived empty Investment stays deletable',
  );
  await deleteAccount(investment.id);
  assert.equal(
    (await listManagedAccounts()).some((a) => a.id === investment.id),
    false,
  );
  assert.equal(
    db.prepare('SELECT 1 FROM investments WHERE accountId = ?').get(investment.id),
    undefined,
  );

  await assert.rejects(deleteAccount(999999), /Account not found/);
});

test('deleteAccount rejects Accounts with Legs or Investments with linked Dividends without side effects', async () => {
  await createAccount({ name: 'Used Bank', currencyCode: 'BDT', openingBalance: '0' });
  await createAccount({
    name: 'Dividend Fund',
    currencyCode: 'BDT',
    openingBalance: '0',
    kind: 'INVESTMENT',
  });
  const before = await listManagedAccounts();
  const usedBank = before.find((a) => a.name === 'Used Bank');
  const divFund = before.find((a) => a.name === 'Dividend Fund');

  await createAccount({
    name: 'Used Bank Card',
    currencyCode: 'BDT',
    openingBalance: '0',
    kind: 'CREDIT_CARD',
    card: { ...emptyCardSettings, parentAccountId: usedBank.id },
  });
  const card = (await listManagedAccounts()).find((a) => a.name === 'Used Bank Card');
  await setFavoriteAccount(usedBank.id);

  const txId = Number(
    db.prepare("INSERT INTO transactions (kind, date) VALUES ('INCOME', 20000)").run()
      .lastInsertRowid,
  );
  db.prepare(
    'INSERT INTO legs (transactionId, accountId, currencyCode, amountMinor) VALUES (?, ?, ?, ?)',
  ).run(txId, usedBank.id, 'BDT', 500);
  db.prepare(
    'INSERT INTO investment_dividends (transactionId, investmentAccountId) VALUES (?, ?)',
  ).run(txId, divFund.id);

  const afterTx = await listManagedAccounts();
  assert.equal(afterTx.find((a) => a.id === usedBank.id).isDeletable, 0);
  assert.equal(afterTx.find((a) => a.id === divFund.id).isDeletable, 0);

  await assert.rejects(
    deleteAccount(usedBank.id),
    /A Transaction now uses this Account, so it cannot be deleted\. Archive it instead\./,
  );
  await assert.rejects(
    deleteAccount(divFund.id),
    /A Transaction now uses this Investment, so it cannot be deleted\. Archive it instead\./,
  );

  const afterReject = await listManagedAccounts();
  assert.equal(afterReject.find((a) => a.id === usedBank.id).isFavorite, 1);
  assert.equal(afterReject.find((a) => a.id === card.id).card.parentAccountId, usedBank.id);

  await createAccount({
    name: 'Valued Fund',
    currencyCode: 'BDT',
    openingBalance: '0',
    kind: 'INVESTMENT',
  });
  const valuedFund = (await listManagedAccounts()).find((a) => a.name === 'Valued Fund');
  const valTxId = Number(
    db.prepare("INSERT INTO transactions (kind, date) VALUES ('VALUATION', 20001)").run()
      .lastInsertRowid,
  );
  db.prepare(
    'INSERT INTO legs (transactionId, accountId, currencyCode, amountMinor) VALUES (?, ?, ?, ?)',
  ).run(valTxId, valuedFund.id, 'BDT', 200);
  assert.equal((await listManagedAccounts()).find((a) => a.id === valuedFund.id).isDeletable, 0);
  await assert.rejects(
    deleteAccount(valuedFund.id),
    /A Transaction now uses this Investment, so it cannot be deleted\. Archive it instead\./,
  );
});

test('deleteAccount notifies listeners after commit and clears favoriteAccountId when no active account remains', async () => {
  const { subscribeDataChanges } = await import('./data-changes.ts');
  for (const a of (await listManagedAccounts()).filter((x) => !x.archived))
    await archiveAccount(a.id);
  await createAccount({ name: 'Solo Favorite', currencyCode: 'BDT', openingBalance: '0' });
  const solo = (await listManagedAccounts()).find((a) => a.name === 'Solo Favorite');
  await setFavoriteAccount(solo.id);

  let notifications = 0;
  const unsubscribe = subscribeDataChanges(() => {
    notifications += 1;
  });
  try {
    await deleteAccount(solo.id);
    assert.equal(notifications, 1);
    assert.equal(
      db.prepare("SELECT value FROM app_settings WHERE key = 'favoriteAccountId'").get(),
      undefined,
    );
    await assert.rejects(deleteAccount(999999), /Account not found/);
    assert.equal(notifications, 1, 'failed delete must not notify');
  } finally {
    unsubscribe();
  }
});

test('the card payer guard and SQL accept the same Accounts', async () => {
  assert.deepEqual(await assertGuardMatchesSql(isCardPayer, cardPayerSql), [1]);
});
