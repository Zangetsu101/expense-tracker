import { registerHooks } from 'node:module';
import { resolveSource } from './node-source-resolve.ts';

/**
 * Lets a Node test import app modules, with `expo-sqlite` replaced by the in-memory stand-in.
 * Import the app modules and `./fresh-database` with `await import()` after this call, because
 * static imports resolve before the hook exists.
 */
export function registerSqliteStandIn() {
  registerHooks({
    resolve: resolveSource({
      'expo-sqlite': new URL('./expo-sqlite-stand-in.ts', import.meta.url).href,
    }),
  });
}
