import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { registerHooks } from 'node:module';
import { test } from 'node:test';
import { required } from '../test/required.ts';

/** The state that the native mocks read and write. */
type TaskState = {
  interval: string;
  status: string;
  account: { email: string; photoUrl: string | null };
  registered: boolean;
  available: boolean;
  platform: string;
  calls: unknown[][];
  name?: string;
  task?: (body: { error?: Error }) => Promise<number>;
  registrationFailure?: boolean;
  runFailure?: boolean;
  lastError?: { kind: string; message: string } | null;
};

const state: TaskState = {
  interval: 'off',
  status: 'connected',
  account: { email: 'you@example.com', photoUrl: null },
  registered: false,
  available: true,
  platform: 'android',
  calls: [],
};
Object.assign(globalThis, { __backupTaskTest: state });
const mocks: Record<string, string> = {
  'expo-router/entry': `if(typeof globalThis.__backupTaskTest.task!=='function')throw Error('Backup task must be defined before Router starts');`,
  'react-native': `export const Platform={get OS(){return globalThis.__backupTaskTest.platform}};`,
  'expo-background-task': `const s=globalThis.__backupTaskTest;
    export const BackgroundTaskResult={Success:1,Failed:2},BackgroundTaskStatus={Available:2,Restricted:1};
    export const getStatusAsync=async()=>s.available?2:1;
    export const registerTaskAsync=async(name,options)=>{s.calls.push(['register',name,options]);if(s.registrationFailure)throw Error('native failure');s.registered=true};
    export const unregisterTaskAsync=async(name)=>{s.calls.push(['unregister',name]);s.registered=false};`,
  'expo-task-manager': `const s=globalThis.__backupTaskTest;
    export const defineTask=(name,fn)=>{s.name=name;s.task=fn};
    export const isTaskRegisteredAsync=async()=>s.registered;
    export const isAvailableAsync=async()=>s.available;`,
  '@/lib/drive-backup-adapter': `const s=globalThis.__backupTaskTest;
    export const driveBackups={status:async()=>s,runDue:async(force)=>{s.calls.push(['run',force]);if(s.runFailure)throw Error('database failure');return s}};`,
};
const hooks = registerHooks({
  resolve(specifier, context, next) {
    return specifier in mocks
      ? { url: `task-mock:${specifier}`, shortCircuit: true }
      : next(specifier, context);
  },
  load(url, context, next) {
    if (url.startsWith('task-mock:'))
      return { format: 'module', source: mocks[url.slice(10)], shortCircuit: true };
    return next(url, context);
  },
});
// Loading the configured entry must register the task without mounting a route.
const { main } = JSON.parse(readFileSync(new URL('../../package.json', import.meta.url), 'utf8'));
await import(main.startsWith('.') ? new URL(`../../${main}`, import.meta.url) : main);
const { reconcileBackupTask, withBackupChangeNotice, runScheduledBackup, subscribeBackupSchedule } =
  await import('./backup-background-task.ts');
/** Runs the headless task that the module defined. */
const runTask = (body: { error?: Error } = {}) => required(state.task, 'headless task')(body);

test('background registration follows saved preference and retries native failures', async () => {
  assert.equal(typeof state.task, 'function', 'headless task defined on module load');
  assert.equal(await reconcileBackupTask(), null);
  assert.equal(state.calls.length, 0);
  state.interval = 'daily';
  state.registrationFailure = true;
  assert.match((await reconcileBackupTask()) ?? '', /Background scheduling failed/);
  state.registrationFailure = false;
  assert.equal(await reconcileBackupTask(), null);
  assert.deepEqual(state.calls.at(-1), ['register', state.name, { minimumInterval: 60 }]);
  state.calls = [];
  await reconcileBackupTask();
  assert.equal(state.calls.length, 0, 'does not register repeatedly');
  state.interval = 'off';
  await reconcileBackupTask();
  assert.deepEqual(state.calls.at(-1), ['unregister', state.name]);
  state.interval = 'daily';
  await reconcileBackupTask();
  state.status = 'disconnected';
  await reconcileBackupTask();
  assert.deepEqual(state.calls.at(-1), ['unregister', state.name], 'Disconnect stops the task');
  state.status = 'connected';
});

test('restriction is visible while foreground backups remain usable', async () => {
  state.interval = 'weekly';
  state.available = false;
  assert.match((await reconcileBackupTask()) ?? '', /Overdue backups will run when you open/);
  let notifications = 0;
  const unsubscribe = subscribeBackupSchedule(() => notifications++);
  await runScheduledBackup(true);
  assert.deepEqual(state.calls.at(-1), ['run', true]);
  assert.equal(notifications, 1);
  await assert.rejects(
    withBackupChangeNotice(async () => {
      throw new Error('sign-in failed');
    }),
    /sign-in failed/,
  );
  assert.equal(notifications, 2, 'failed operations also notify');
  unsubscribe();
  await runScheduledBackup();
  assert.equal(notifications, 2);
});

test('headless task reports success, write failures, database failures and task errors', async () => {
  assert.equal(await runTask(), 1);
  state.lastError = { kind: 'auth', message: 'Access removed' };
  assert.equal(await runTask(), 2);
  state.lastError = null;
  state.runFailure = true;
  assert.equal(await runTask(), 2);
  state.runFailure = false;
  assert.equal(await runTask({ error: new Error('expired') }), 2);
  const calls = state.calls.length;
  state.platform = 'ios';
  assert.equal(await reconcileBackupTask(), null);
  assert.equal(await runTask(), 2);
  assert.equal(state.calls.length, calls);
});

test.after(() => {
  hooks.deregister();
  Reflect.deleteProperty(globalThis, '__backupTaskTest');
});
