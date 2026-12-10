import assert from 'node:assert/strict';
import type { BackupV1 } from '../lib/backup-v1.ts';
import { decodeBackup } from '../lib/backup.ts';

/** Decodes a backup, and fails the test unless it is a v1 backup. */
export function decodeV1(json: string): BackupV1 {
  const data = decodeBackup(json);
  assert.equal(data.schemaVersion, 1);
  return data;
}
