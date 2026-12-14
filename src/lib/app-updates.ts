export type NativeUpdateState = {
  isChecking: boolean;
  isDownloading: boolean;
  isStartupProcedureRunning: boolean;
  isUpdatePending: boolean;
  downloadedUpdate?: { updateId?: string };
  isRestarting: boolean;
  downloadProgress?: number;
  lastCheckForUpdateTimeSinceRestart?: Date;
};
export type UpdateStatus =
  | 'unsupported'
  | 'idle'
  | 'checking'
  | 'downloading'
  | 'current'
  | 'ready'
  | 'restarting'
  | 'error';
export type UpdateState = {
  status: UpdateStatus;
  error?: string;
  progress?: number;
  hasReadyUpdate?: boolean;
  readyUpdateId?: string;
  restartFailed?: boolean;
};
export type ApkRelease = { version: string; url: string };
export type DismissedUpdates = { apk?: string; ota?: string };
export type UpdateBannerState =
  | { kind: 'restarting' }
  | { kind: 'apk'; version: string; url: string }
  | { kind: 'downloading-newer'; progress?: number }
  | { kind: 'ota'; restartFailed: boolean; checking: boolean; updateId?: string };
type UpdateAPI = {
  check: () => Promise<{
    isAvailable: boolean;
    isRollBackToEmbedded?: boolean;
    manifest?: { id?: string };
  }>;
  fetch: () => Promise<{ isNew: boolean; isRollBackToEmbedded?: boolean }>;
  reload: () => Promise<void>;
};
type GitHubReleaseAsset = {
  name?: unknown;
  browser_download_url?: unknown;
};
type GitHubReleasePayload = {
  tag_name?: unknown;
  html_url?: unknown;
  assets?: unknown;
};

export const UPDATE_COOLDOWN = 30 * 60 * 1000;
export const APK_CHECK_STALE_TIME = 6 * 60 * 60 * 1000;
export const APP_UPDATES_QUERY_SCOPE = 'app-updates';
export const LATEST_RELEASE_URL =
  'https://api.github.com/repos/Zangetsu101/expense-tracker/releases/latest';

function parseSemver(raw: string | null | undefined): [number, number, number] | null {
  if (!raw) return null;
  const match = /^v?(\d+)\.(\d+)\.(\d+)$/i.exec(raw.trim());
  if (!match) return null;
  return [Number(match[1]), Number(match[2]), Number(match[3])];
}

export function isNewerVersion(
  latest: string | null | undefined,
  current: string | null | undefined,
): boolean {
  const next = parseSemver(latest);
  const base = parseSemver(current);
  if (!next || !base) return false;
  for (let i = 0; i < 3; i++) {
    if (next[i] !== base[i]) return next[i] > base[i];
  }
  return false;
}

function httpsUrl(value: unknown): string | null {
  return typeof value === 'string' && value.startsWith('https://') ? value : null;
}

export function parseLatestApkRelease(
  payload: unknown,
  currentVersion: string | null | undefined,
): ApkRelease | null {
  if (!payload || typeof payload !== 'object') return null;
  const release = payload as GitHubReleasePayload;
  if (typeof release.tag_name !== 'string') return null;
  const version = release.tag_name.trim().replace(/^v/i, '');
  if (!isNewerVersion(version, currentVersion)) return null;

  const assets = Array.isArray(release.assets) ? (release.assets as GitHubReleaseAsset[]) : [];
  const expectedName = `expense-tracker-${version}-arm64.apk`;
  const exact = assets.find(
    (asset) => asset?.name === expectedName && httpsUrl(asset.browser_download_url),
  );
  const anyApk =
    exact ??
    assets.find(
      (asset) =>
        typeof asset?.name === 'string' &&
        asset.name.endsWith('.apk') &&
        httpsUrl(asset.browser_download_url),
    );
  const url = httpsUrl(anyApk?.browser_download_url) ?? httpsUrl(release.html_url);
  if (!url) return null;
  return { version, url };
}

export async function fetchLatestApkRelease(
  currentVersion: string | null | undefined,
  fetchImpl: typeof fetch = fetch,
): Promise<ApkRelease | null> {
  const response = await fetchImpl(LATEST_RELEASE_URL, {
    headers: { Accept: 'application/vnd.github+json' },
  });
  if (!response.ok) {
    throw new Error(`GitHub release check failed (${response.status})`);
  }
  return parseLatestApkRelease(await response.json(), currentVersion);
}

export function resolveUpdateBanner({
  ota,
  apk,
  dismissed,
  dismissedLoaded,
}: {
  ota: UpdateState;
  apk: ApkRelease | null;
  dismissed: DismissedUpdates;
  dismissedLoaded: boolean;
}): UpdateBannerState | null {
  if (ota.status === 'restarting') return { kind: 'restarting' };
  if (!dismissedLoaded) return null;
  if (apk && dismissed.apk !== apk.version) {
    return { kind: 'apk', version: apk.version, url: apk.url };
  }
  if (ota.hasReadyUpdate && ota.status === 'downloading') {
    return { kind: 'downloading-newer', progress: ota.progress };
  }
  const otaKey = ota.readyUpdateId ?? 'pending';
  if (ota.hasReadyUpdate && dismissed.ota !== otaKey) {
    return {
      kind: 'ota',
      restartFailed: Boolean(ota.restartFailed || ota.error),
      checking: ota.status === 'checking',
      ...(ota.readyUpdateId ? { updateId: ota.readyUpdateId } : {}),
    };
  }
  return null;
}

export function hasDismissedUpdate({
  ota,
  apk,
  dismissed,
  dismissedLoaded,
}: {
  ota: UpdateState;
  apk: ApkRelease | null;
  dismissed: DismissedUpdates;
  dismissedLoaded: boolean;
}): boolean {
  if (!dismissedLoaded) return false;
  const apkSkipped = Boolean(apk && dismissed.apk === apk.version);
  const otaKey = ota.readyUpdateId ?? 'pending';
  const otaSkipped = Boolean(ota.hasReadyUpdate && dismissed.ota === otaKey);
  return apkSkipped || otaSkipped;
}

export function createUpdateController(supported: boolean, api: UpdateAPI, now = Date.now) {
  let state: UpdateState = { status: supported ? 'idle' : 'unsupported' };
  let native: NativeUpdateState;
  let busy = false;
  let lastAttempt: number | undefined;
  let focusCheckPending = false;
  let cachedReady = false;
  let readyUpdateId: string | undefined;
  const listeners = new Set<() => void>();
  const set = (next: UpdateState) => {
    state = next;
    listeners.forEach((fn) => fn());
  };
  const readyMeta = (ready = cachedReady || Boolean(native?.isUpdatePending)) =>
    ready
      ? {
          hasReadyUpdate: true as const,
          ...(readyUpdateId !== undefined ? { readyUpdateId } : {}),
        }
      : {};
  const nativeBusy = () =>
    native &&
    (native.isChecking ||
      native.isDownloading ||
      native.isStartupProcedureRunning ||
      native.isRestarting);
  const checkAfterSettling = () => {
    if (focusCheckPending && !busy && !nativeBusy()) void controller.check('focus');
  };
  const controller = {
    getSnapshot: () => state,
    subscribe(fn: () => void) {
      listeners.add(fn);
      return () => {
        listeners.delete(fn);
      };
    },
    sync(next: NativeUpdateState) {
      native = next;
      if (!supported) return;
      if (next.lastCheckForUpdateTimeSinceRestart)
        lastAttempt = Math.max(lastAttempt ?? 0, next.lastCheckForUpdateTimeSinceRestart.getTime());
      if (next.downloadedUpdate?.updateId) readyUpdateId = next.downloadedUpdate.updateId;
      if (next.isUpdatePending) cachedReady = true;
      if (next.isRestarting) set({ status: 'restarting', ...readyMeta() });
      else if (next.isDownloading)
        set({ status: 'downloading', progress: next.downloadProgress, ...readyMeta() });
      else if (next.isChecking || next.isStartupProcedureRunning)
        set({
          status: 'checking',
          ...readyMeta(),
          ...(state.restartFailed || state.error ? { restartFailed: true } : {}),
        });
      else if (!busy && next.isUpdatePending)
        set({
          status: 'ready',
          ...readyMeta(true),
          ...(state.error ? { error: state.error, restartFailed: true } : {}),
        });
      else if (!busy && (state.status === 'checking' || state.status === 'downloading'))
        set({ status: 'idle' });
      checkAfterSettling();
    },
    async check(trigger: 'automatic' | 'manual' | 'focus' = 'automatic') {
      if (!supported || state.status === 'restarting') return;
      if (busy || nativeBusy()) {
        if (trigger === 'focus') focusCheckPending = true;
        return;
      }
      if (state.status === 'ready' && trigger === 'manual') return;
      if (
        trigger === 'automatic' &&
        lastAttempt !== undefined &&
        now() - lastAttempt < UPDATE_COOLDOWN
      )
        return;
      if (trigger === 'focus') focusCheckPending = false;
      const wasReady = state.status === 'ready' || cachedReady || Boolean(native?.isUpdatePending);
      const previousRestartError = wasReady ? state.error : undefined;
      const restoreReady = () =>
        set({
          status: 'ready',
          ...readyMeta(true),
          ...(previousRestartError ? { error: previousRestartError, restartFailed: true } : {}),
        });
      lastAttempt = now();
      busy = true;
      set({
        status: 'checking',
        ...readyMeta(wasReady),
        ...(previousRestartError ? { restartFailed: true } : {}),
      });
      try {
        const result = await api.check();
        const hasCachedUpdate = wasReady || Boolean(native?.isUpdatePending);
        const discoveredId = result.manifest?.id;
        const alreadyDownloaded =
          discoveredId !== undefined &&
          discoveredId === (native?.downloadedUpdate?.updateId ?? readyUpdateId);
        if (hasCachedUpdate && (trigger === 'manual' || alreadyDownloaded)) {
          restoreReady();
          return;
        }
        if (result.isAvailable || result.isRollBackToEmbedded) {
          set({ status: 'downloading', ...readyMeta(hasCachedUpdate) });
          const downloaded = await api.fetch();
          if (downloaded.isNew || downloaded.isRollBackToEmbedded) {
            cachedReady = true;
            if (discoveredId !== undefined) readyUpdateId = discoveredId;
            else if (downloaded.isRollBackToEmbedded) readyUpdateId = 'rollback';
            set({ status: 'ready', ...readyMeta(true) });
          } else if (hasCachedUpdate || native?.isUpdatePending) {
            restoreReady();
          } else {
            set({ status: 'current' });
          }
        } else if (hasCachedUpdate) {
          restoreReady();
        } else {
          set({ status: 'current' });
        }
      } catch {
        if (wasReady || native?.isUpdatePending) restoreReady();
        else
          set(
            trigger === 'manual'
              ? {
                  status: 'error',
                  error:
                    'Could not check or download the update. Check your connection and try again.',
                }
              : { status: 'idle' },
          );
      } finally {
        busy = false;
        checkAfterSettling();
      }
    },
    async restart() {
      if (!supported || busy || nativeBusy() || state.status !== 'ready') return;
      busy = true;
      set({ status: 'restarting', ...readyMeta(true) });
      try {
        await api.reload();
      } catch {
        set({
          status: 'ready',
          error: 'Could not restart. Try Restart to update again.',
          restartFailed: true,
          ...readyMeta(true),
        });
      } finally {
        busy = false;
      }
    },
  };
  return controller;
}

export function watchUpdateLifecycle(
  appState: {
    currentState: string | null | undefined;
    addEventListener: (
      event: 'change',
      callback: (state: string) => void,
    ) => { remove: () => void };
  },
  check: () => void,
) {
  let previous = appState.currentState;
  if (previous === 'active') check();
  const subscription = appState.addEventListener('change', (next) => {
    if (next === 'active' && previous !== 'active') check();
    previous = next;
  });
  return () => subscription.remove();
}
