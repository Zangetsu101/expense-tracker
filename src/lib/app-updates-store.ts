import type { DismissedUpdates } from './app-updates.ts';
import { database } from './database.ts';

const SETTINGS_KEY = 'dismissedUpdateVersions';

function parseDismissed(raw: string): DismissedUpdates {
  try {
    const parsed = JSON.parse(raw) as unknown;
    if (!parsed || typeof parsed !== 'object') return {};
    const record = parsed as Record<string, unknown>;
    return {
      ...(typeof record.apk === 'string' && record.apk ? { apk: record.apk } : {}),
      ...(typeof record.ota === 'string' && record.ota ? { ota: record.ota } : {}),
    };
  } catch {
    return {};
  }
}

export async function loadDismissedUpdates(): Promise<DismissedUpdates> {
  const db = await database();
  const row = await db.getFirstAsync<{ value: string }>(
    'SELECT value FROM app_settings WHERE key = ?',
    [SETTINGS_KEY],
  );
  return row ? parseDismissed(row.value) : {};
}

export async function saveDismissedUpdates(dismissed: DismissedUpdates): Promise<void> {
  const db = await database();
  await db.runAsync('INSERT OR REPLACE INTO app_settings (key, value) VALUES (?, ?)', [
    SETTINGS_KEY,
    JSON.stringify(dismissed),
  ]);
}
