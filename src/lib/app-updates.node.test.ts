import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  APK_CHECK_STALE_TIME,
  createUpdateController,
  fetchLatestApkRelease,
  hasDismissedUpdate,
  isNewerVersion,
  parseLatestApkRelease,
  resolveUpdateBanner,
  UPDATE_COOLDOWN,
  watchUpdateLifecycle,
} from './app-updates.ts';

const idle = {
  isChecking: false,
  isDownloading: false,
  isStartupProcedureRunning: false,
  isUpdatePending: false,
  isRestarting: false,
};
type CheckResult = { isAvailable: boolean };
type FetchResult = { isNew: boolean };
const deferred = <T>() => Promise.withResolvers<T>();

function fixture(supported = true) {
  const calls: string[] = [];
  let time = 100;
  const api = {
    check: async () => {
      calls.push('check');
      return { isAvailable: false };
    },
    fetch: async () => {
      calls.push('fetch');
      return { isNew: true };
    },
    reload: async () => {
      calls.push('reload');
    },
  };
  const controller = createUpdateController(supported, api, () => time);
  controller.sync(idle);
  return {
    controller,
    api,
    calls,
    advance: () => {
      time += UPDATE_COOLDOWN;
    },
  };
}
test('manual checks bypass automatic cooldown; foreground failures are quiet and throttled', async () => {
  const { controller, api, calls, advance } = fixture();
  api.check = async () => {
    calls.push('check');
    throw Error('offline');
  };
  await controller.check();
  assert.equal(controller.getSnapshot().status, 'idle');
  await controller.check();
  assert.equal(calls.length, 1);
  await controller.check('manual');
  assert.equal(controller.getSnapshot().status, 'error');
  assert.match(controller.getSnapshot().error ?? '', /connection/);
  api.check = async () => ({ isAvailable: false });
  await controller.check('manual');
  assert.equal(controller.getSnapshot().status, 'current');
  advance();
  await controller.check();
  assert.equal(controller.getSnapshot().status, 'current');
});
test('serializes checks and downloads and never reloads until explicitly requested', async () => {
  const { controller, api, calls } = fixture();
  const check = deferred<CheckResult>();
  const download = deferred<FetchResult>();
  api.check = () => {
    calls.push('check');
    return check.promise;
  };
  api.fetch = () => {
    calls.push('fetch');
    return download.promise;
  };
  const running = controller.check('manual');
  assert.equal(controller.getSnapshot().status, 'checking');
  await controller.check('manual');
  await controller.restart();
  assert.deepEqual(calls, ['check']);
  check.resolve({ isAvailable: true });
  await Promise.resolve();
  assert.equal(controller.getSnapshot().status, 'downloading');
  controller.sync({ ...idle, isDownloading: true, downloadProgress: 0.42 });
  assert.equal(controller.getSnapshot().progress, 0.42);
  await controller.check('manual');
  await controller.restart();
  download.resolve({ isNew: true });
  await running;
  controller.sync({ ...idle, isUpdatePending: true });
  assert.equal(controller.getSnapshot().status, 'ready');
  assert.deepEqual(calls, ['check', 'fetch']);
  await controller.check('manual');
  await controller.restart();
  assert.deepEqual(calls, ['check', 'fetch', 'reload']);
});
test('cached pending updates and native startup work take precedence', async () => {
  const { controller, calls } = fixture();
  controller.sync({ ...idle, isStartupProcedureRunning: true });
  await controller.check('manual');
  controller.sync({ ...idle, isDownloading: true });
  await controller.check('manual');
  assert.deepEqual(calls, []);
  controller.sync({ ...idle, isUpdatePending: true });
  await controller.check('manual');
  assert.equal(controller.getSnapshot().status, 'ready');
  assert.deepEqual(calls, []);
});
test('screen checks look for a newer update and preserve the cached update on failure', async () => {
  const { controller, api, calls } = fixture();
  controller.sync({
    ...idle,
    isUpdatePending: true,
    lastCheckForUpdateTimeSinceRestart: new Date(100),
  });
  const check = deferred<CheckResult>();
  api.check = () => check.promise;
  const running = controller.check('focus');
  controller.sync({ ...idle, isUpdatePending: true });
  assert.equal(controller.getSnapshot().status, 'checking');
  await controller.restart();
  assert.deepEqual(calls, []);
  const download = deferred<FetchResult>();
  api.fetch = () => download.promise;
  check.resolve({ isAvailable: true });
  await Promise.resolve();
  assert.equal(controller.getSnapshot().status, 'downloading');
  download.reject(Error('offline'));
  await running;
  assert.deepEqual(controller.getSnapshot(), { status: 'ready', hasReadyUpdate: true });
  await controller.restart();
  assert.deepEqual(calls, ['reload']);
});
test('screen checks skip downloading the cached version and fetch a different version', async () => {
  const { controller, api, calls } = fixture();
  controller.sync({ ...idle, isUpdatePending: true, downloadedUpdate: { updateId: 'cached' } });
  api.check = async () => ({ isAvailable: true, manifest: { id: 'cached' } });
  await controller.check('focus');
  assert.deepEqual(calls, []);
  assert.equal(controller.getSnapshot().status, 'ready');
  api.check = async () => ({ isAvailable: true, manifest: { id: 'newer' } });
  await controller.check('focus');
  assert.deepEqual(calls, ['fetch']);
  assert.equal(controller.getSnapshot().status, 'ready');
});
test('startup check timestamp prevents immediate duplicate request', async () => {
  const { controller, calls, advance } = fixture();
  controller.sync({ ...idle, lastCheckForUpdateTimeSinceRestart: new Date(100) });
  await controller.check();
  assert.deepEqual(calls, []);
  advance();
  await controller.check();
  assert.deepEqual(calls, ['check']);
});
test('unsupported runtimes never invoke update APIs', async () => {
  const { controller, calls } = fixture(false);
  controller.sync({ ...idle, isUpdatePending: true });
  await controller.check('manual');
  await controller.restart();
  assert.equal(controller.getSnapshot().status, 'unsupported');
  assert.deepEqual(calls, []);
});
test('download failure retries; reload failure keeps downloaded update available', async () => {
  const { controller, api } = fixture();
  api.check = async () => ({ isAvailable: true });
  api.fetch = async () => {
    throw Error('offline');
  };
  await controller.check('manual');
  assert.equal(controller.getSnapshot().status, 'error');
  api.fetch = async () => ({ isNew: true });
  await controller.check('manual');
  assert.equal(controller.getSnapshot().status, 'ready');
  api.reload = async () => {
    throw Error('reload');
  };
  await controller.restart();
  assert.equal(controller.getSnapshot().status, 'ready');
  assert.match(controller.getSnapshot().error ?? '', /restart/);
});
test('rollback directives are fetched and require explicit restart too', async () => {
  const { controller, api, calls } = fixture();
  api.check = async () => ({ isAvailable: false, isRollBackToEmbedded: true });
  api.fetch = async () => ({ isNew: false, isRollBackToEmbedded: true });
  await controller.check('manual');
  assert.equal(controller.getSnapshot().status, 'ready');
  assert.deepEqual(calls, []);
});
test('a no-longer-new fetch does not falsely offer restart', async () => {
  const { controller, api } = fixture();
  api.check = async () => ({ isAvailable: true });
  api.fetch = async () => ({ isNew: false });
  await controller.check('manual');
  assert.equal(controller.getSnapshot().status, 'current');
});
test('lifecycle checks on launch and transitions to active and removes listener', () => {
  let callback: (state: string) => void = () => {};
  let checks = 0;
  let removed = false;
  const cleanup = watchUpdateLifecycle(
    {
      currentState: 'active',
      addEventListener(event, fn) {
        assert.equal(event, 'change');
        callback = fn;
        return {
          remove() {
            removed = true;
          },
        };
      },
    },
    () => checks++,
  );
  assert.equal(checks, 1);
  callback('active');
  assert.equal(checks, 1);
  callback('inactive');
  callback('background');
  callback('active');
  assert.equal(checks, 2);
  cleanup();
  assert.equal(removed, true);
});
test('pending updates cannot restart during native startup or download activity', async () => {
  const { controller, calls } = fixture();
  for (const flag of ['isStartupProcedureRunning', 'isDownloading', 'isChecking', 'isRestarting']) {
    controller.sync({ ...idle, isUpdatePending: true, [flag]: true });
    await controller.restart();
    assert.deepEqual(calls, [], flag);
  }
  controller.sync({ ...idle, isUpdatePending: true });
  await controller.restart();
  assert.deepEqual(calls, ['reload']);
});

test('automatic checks look for a newer OTA update while one is ready, respecting cooldown', async () => {
  const { controller, api, calls, advance } = fixture();
  controller.sync({
    ...idle,
    isUpdatePending: true,
    downloadedUpdate: { updateId: 'ota-1' },
    lastCheckForUpdateTimeSinceRestart: new Date(100),
  });
  assert.equal(controller.getSnapshot().hasReadyUpdate, true);
  assert.equal(controller.getSnapshot().readyUpdateId, 'ota-1');

  // Within cooldown: no check.
  await controller.check();
  assert.equal(calls.length, 0);

  // After cooldown: checks for newer update, keeps hasReadyUpdate while checking and downloading.
  advance();
  const check = deferred<{ isAvailable: boolean; manifest?: { id?: string } }>();
  const download = deferred<FetchResult>();
  api.check = () => {
    calls.push('check');
    return check.promise;
  };
  api.fetch = () => {
    calls.push('fetch');
    return download.promise;
  };

  const running = controller.check();
  assert.equal(controller.getSnapshot().status, 'checking');
  assert.equal(controller.getSnapshot().hasReadyUpdate, true);
  assert.equal(controller.getSnapshot().readyUpdateId, 'ota-1');

  check.resolve({ isAvailable: true, manifest: { id: 'ota-2' } });
  await Promise.resolve();
  assert.equal(controller.getSnapshot().status, 'downloading');
  assert.equal(controller.getSnapshot().hasReadyUpdate, true);
  controller.sync({ ...idle, isUpdatePending: true, isDownloading: true, downloadProgress: 0.42 });
  assert.equal(controller.getSnapshot().progress, 0.42);
  assert.equal(controller.getSnapshot().hasReadyUpdate, true);

  download.resolve({ isNew: true });
  await running;
  assert.equal(controller.getSnapshot().status, 'ready');
  assert.equal(controller.getSnapshot().hasReadyUpdate, true);
  assert.equal(controller.getSnapshot().readyUpdateId, 'ota-2');
  assert.deepEqual(calls, ['check', 'fetch']);
});

test('automatic check skips downloading the same OTA update ID that is already ready', async () => {
  const { controller, api, calls, advance } = fixture();
  controller.sync({
    ...idle,
    isUpdatePending: true,
    downloadedUpdate: { updateId: 'ota-1' },
    lastCheckForUpdateTimeSinceRestart: new Date(100),
  });
  api.check = async () => {
    calls.push('check');
    return { isAvailable: true, manifest: { id: 'ota-1' } };
  };
  advance();
  await controller.check();
  assert.deepEqual(calls, ['check']);
  assert.equal(controller.getSnapshot().status, 'ready');
  assert.equal(controller.getSnapshot().readyUpdateId, 'ota-1');
});

test('isNewerVersion compares semver versions strictly and rejects invalid strings', () => {
  assert.equal(isNewerVersion('0.3.0', '0.2.2'), true);
  assert.equal(isNewerVersion('v0.3.0', '0.2.2'), true);
  assert.equal(isNewerVersion('1.0.0', '0.9.9'), true);
  assert.equal(isNewerVersion('0.2.10', '0.2.2'), true);
  assert.equal(isNewerVersion('0.2.2', '0.2.2'), false);
  assert.equal(isNewerVersion('0.2.1', '0.2.2'), false);
  assert.equal(isNewerVersion('v0.2.2', '0.2.2'), false);
  assert.equal(isNewerVersion('not-a-version', '0.2.2'), false);
  assert.equal(isNewerVersion('0.3.0', null), false);
});

test('parseLatestApkRelease prefers the APK asset and falls back to html_url', () => {
  const withApk = parseLatestApkRelease(
    {
      tag_name: 'v0.3.0',
      html_url: 'https://github.com/Zangetsu101/expense-tracker/releases/tag/v0.3.0',
      assets: [
        { name: 'checksums.txt', browser_download_url: 'https://example.com/checksums.txt' },
        {
          name: 'expense-tracker-0.3.0-arm64.apk',
          browser_download_url:
            'https://github.com/Zangetsu101/expense-tracker/releases/download/v0.3.0/expense-tracker-0.3.0-arm64.apk',
        },
      ],
    },
    '0.2.2',
  );
  assert.deepEqual(withApk, {
    version: '0.3.0',
    url: 'https://github.com/Zangetsu101/expense-tracker/releases/download/v0.3.0/expense-tracker-0.3.0-arm64.apk',
  });

  const fallbackHtml = parseLatestApkRelease(
    {
      tag_name: 'v0.3.0',
      html_url: 'https://github.com/Zangetsu101/expense-tracker/releases/tag/v0.3.0',
      assets: [],
    },
    '0.2.2',
  );
  assert.deepEqual(fallbackHtml, {
    version: '0.3.0',
    url: 'https://github.com/Zangetsu101/expense-tracker/releases/tag/v0.3.0',
  });

  assert.equal(
    parseLatestApkRelease(
      {
        tag_name: 'v0.2.2',
        html_url: 'https://github.com/Zangetsu101/expense-tracker/releases/tag/v0.2.2',
        assets: [],
      },
      '0.2.2',
    ),
    null,
  );
});

test('fetchLatestApkRelease sends GitHub accept header and throws on HTTP error', async () => {
  assert.equal(APK_CHECK_STALE_TIME, 6 * 60 * 60 * 1000);
  let seenUrl = '';
  let seenAccept = '';
  const result = await fetchLatestApkRelease('0.2.2', async (url, init) => {
    seenUrl = String(url);
    seenAccept = new Headers(init?.headers).get('accept') ?? '';
    return new Response(
      JSON.stringify({
        tag_name: 'v0.3.0',
        html_url: 'https://github.com/Zangetsu101/expense-tracker/releases/tag/v0.3.0',
        assets: [
          {
            name: 'expense-tracker-0.3.0-arm64.apk',
            browser_download_url:
              'https://github.com/Zangetsu101/expense-tracker/releases/download/v0.3.0/expense-tracker-0.3.0-arm64.apk',
          },
        ],
      }),
      { status: 200 },
    );
  });
  assert.match(seenUrl, /\/repos\/Zangetsu101\/expense-tracker\/releases\/latest$/);
  assert.equal(seenAccept, 'application/vnd.github+json');
  assert.equal(result?.version, '0.3.0');

  await assert.rejects(
    () => fetchLatestApkRelease('0.2.2', async () => new Response('rate limited', { status: 403 })),
    /403/,
  );
});

test('resolveUpdateBanner and hasDismissedUpdate enforce priority, per-kind close, and gear badge', () => {
  const apk = { version: '0.3.0', url: 'https://example.com/app.apk' };
  const readyOta = { status: 'ready' as const, hasReadyUpdate: true, readyUpdateId: 'ota-1' };

  // APK wins over OTA when both exist.
  assert.deepEqual(
    resolveUpdateBanner({ ota: readyOta, apk, dismissed: {}, dismissedLoaded: true }),
    { kind: 'apk', version: '0.3.0', url: apk.url },
  );
  assert.equal(
    hasDismissedUpdate({ ota: readyOta, apk, dismissed: {}, dismissedLoaded: true }),
    false,
  );

  // Closing APK reveals OTA and lights up the gear badge for the skipped APK.
  assert.deepEqual(
    resolveUpdateBanner({
      ota: readyOta,
      apk,
      dismissed: { apk: '0.3.0' },
      dismissedLoaded: true,
    }),
    { kind: 'ota', restartFailed: false, checking: false, updateId: 'ota-1' },
  );
  assert.equal(
    hasDismissedUpdate({
      ota: readyOta,
      apk,
      dismissed: { apk: '0.3.0' },
      dismissedLoaded: true,
    }),
    true,
  );

  // Downloading a newer OTA shows even when the older OTA was dismissed.
  assert.deepEqual(
    resolveUpdateBanner({
      ota: { status: 'downloading', progress: 0.42, hasReadyUpdate: true, readyUpdateId: 'ota-1' },
      apk: null,
      dismissed: { ota: 'ota-1' },
      dismissedLoaded: true,
    }),
    { kind: 'downloading-newer', progress: 0.42 },
  );

  // Quiet foreground check while ready keeps OTA pill with checking: true.
  assert.deepEqual(
    resolveUpdateBanner({
      ota: { status: 'checking', hasReadyUpdate: true, readyUpdateId: 'ota-1' },
      apk: null,
      dismissed: {},
      dismissedLoaded: true,
    }),
    { kind: 'ota', restartFailed: false, checking: true, updateId: 'ota-1' },
  );

  // Newer APK version brings back the APK pill and clears the badge.
  const newerApk = { version: '0.4.0', url: 'https://example.com/app-0.4.0.apk' };
  assert.deepEqual(
    resolveUpdateBanner({
      ota: { status: 'idle' },
      apk: newerApk,
      dismissed: { apk: '0.3.0' },
      dismissedLoaded: true,
    }),
    { kind: 'apk', version: '0.4.0', url: newerApk.url },
  );
  assert.equal(
    hasDismissedUpdate({
      ota: { status: 'idle' },
      apk: newerApk,
      dismissed: { apk: '0.3.0' },
      dismissedLoaded: true,
    }),
    false,
  );

  // Restarting takes precedence over everything.
  assert.deepEqual(
    resolveUpdateBanner({
      ota: { status: 'restarting', hasReadyUpdate: true, readyUpdateId: 'ota-1' },
      apk,
      dismissed: {},
      dismissedLoaded: true,
    }),
    { kind: 'restarting' },
  );

  // Before dismissed versions load, non-restarting pills and badge stay hidden.
  assert.equal(
    resolveUpdateBanner({ ota: readyOta, apk, dismissed: {}, dismissedLoaded: false }),
    null,
  );
  assert.equal(
    hasDismissedUpdate({ ota: readyOta, apk, dismissed: { apk: '0.3.0' }, dismissedLoaded: false }),
    false,
  );
});
