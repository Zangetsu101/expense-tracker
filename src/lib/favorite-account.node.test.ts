import assert from 'node:assert/strict';
import { test } from 'node:test';
import { accountFixtureDb, assertGuardMatchesSql } from '../test/account-kind-fixtures.ts';
import { favoriteCandidateSql, isFavoriteCandidate, saveFavorite } from './favorite-account.ts';

test('the Favorite guard and SQL accept the same Accounts', async () => {
  assert.deepEqual(
    await assertGuardMatchesSql(isFavoriteCandidate, favoriteCandidateSql),
    [1, 3, 7],
  );
});

test('saveFavorite writes only an Account that can be the Favorite', async () => {
  const db = accountFixtureDb();
  const tx = {
    runAsync: async (sql, params) => db.prepare(sql).run(...params),
  };
  const favorite = () =>
    db
      .prepare(
        "SELECT CAST(value AS INTEGER) AS id FROM app_settings WHERE key = 'favoriteAccountId'",
      )
      .get()?.id;
  assert.equal(await saveFavorite(tx, 3), true);
  assert.equal(favorite(), 3);
  assert.equal(await saveFavorite(tx, 2), false, 'an archived Account');
  assert.equal(await saveFavorite(tx, 5), false, 'an Investment');
  assert.equal(await saveFavorite(tx, 99), false, 'a missing Account');
  assert.equal(favorite(), 3);
});
