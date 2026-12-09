import { database } from '@/lib/database';
import { resetQueryFaults, sqlite } from './expo-sqlite-stand-in';

let newInstall: Uint8Array | undefined;

/**
 * Gives the test the database of a new install: the schema, the Cash Account as the favorite,
 * and the Other category. It also clears the faults and holds of the last test. Call it before
 * each test, after `expo-sqlite` is replaced with `./expo-sqlite-stand-in`.
 */
export async function freshDatabase() {
  resetQueryFaults();
  if (newInstall) sqlite.deserialize(newInstall);
  else {
    await database();
    newInstall = sqlite.serialize();
  }
}
