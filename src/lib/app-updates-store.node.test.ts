import assert from 'node:assert/strict';
import { beforeEach, test } from 'node:test';
import { registerSqliteStandIn } from '../test/node-sqlite-stand-in.ts';

registerSqliteStandIn();

const { freshDatabase } = await import('../test/fresh-database.ts');
const { sqlite } = await import('../test/expo-sqlite-stand-in.ts');
const { loadDismissedUpdates, saveDismissedUpdates } = await import('./app-updates-store.ts');

beforeEach(async () => {
  await freshDatabase();
});

test('loads empty defaults, persists apk and ota versions independently, and ignores bad JSON', async () => {
  assert.deepEqual(await loadDismissedUpdates(), {});

  await saveDismissedUpdates({ apk: '0.3.0' });
  assert.deepEqual(await loadDismissedUpdates(), { apk: '0.3.0' });

  await saveDismissedUpdates({ apk: '0.3.0', ota: 'ota-1' });
  assert.deepEqual(await loadDismissedUpdates(), { apk: '0.3.0', ota: 'ota-1' });

  for (const raw of ['{bad', 'null', '"0.3.0"', '42', '{"apk":"","ota":123}']) {
    sqlite.exec(
      `INSERT OR REPLACE INTO app_settings (key, value) VALUES ('dismissedUpdateVersions', '${raw}')`,
    );
    assert.deepEqual(await loadDismissedUpdates(), {}, raw);
  }
});
