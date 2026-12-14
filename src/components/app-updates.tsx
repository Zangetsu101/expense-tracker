import {
  createContext,
  useCallback,
  use,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  useSyncExternalStore,
  type ReactNode,
} from 'react';
import {
  ActivityIndicator,
  Alert,
  AppState,
  Linking,
  Platform,
  Pressable,
  Text,
  View,
  useWindowDimensions,
} from 'react-native';
import { useQuery } from '@tanstack/react-query';
import { useFocusEffect } from 'expo-router';
import { SymbolView } from 'expo-symbols';
import Constants from 'expo-constants';
import * as Updates from 'expo-updates';
import Animated, { FadeInDown, FadeOutUp } from 'react-native-reanimated';
import {
  APK_CHECK_STALE_TIME,
  APP_UPDATES_QUERY_SCOPE,
  createUpdateController,
  fetchLatestApkRelease,
  hasDismissedUpdate,
  resolveUpdateBanner,
  watchUpdateLifecycle,
  type ApkRelease,
  type DismissedUpdates,
  type UpdateStatus,
} from '@/lib/app-updates';
import { loadDismissedUpdates, saveDismissedUpdates } from '@/lib/app-updates-store';
import { pressableOpacity, theme } from '@/theme';
import { UpdateDownloadProgress } from '@/components/update-download-progress';

const APK_RELEASE_QUERY_KEY = [APP_UPDATES_QUERY_SCOPE, 'latest-apk'] as const;

type UpdateContextValue = {
  controller: ReturnType<typeof createUpdateController>;
  apkUpdate: ApkRelease | null;
  checkApk: () => void;
  dismissed: DismissedUpdates;
  dismissedLoaded: boolean;
  dismiss: (kind: 'apk' | 'ota', version: string) => void;
};

const UpdateContext = createContext<UpdateContextValue | null>(null);

function isUpdatesSupported() {
  return (
    Platform.OS === 'android' &&
    !__DEV__ &&
    Constants.executionEnvironment !== 'storeClient' &&
    Updates.isEnabled
  );
}

export function AppUpdatesProvider({ children }: { children: ReactNode }) {
  const native = Updates.useUpdates();
  const [supported] = useState(isUpdatesSupported);
  const currentVersion = Constants.expoConfig?.version ?? null;
  const [controller] = useState(() =>
    createUpdateController(supported, {
      check: Updates.checkForUpdateAsync,
      fetch: Updates.fetchUpdateAsync,
      reload: Updates.reloadAsync,
    }),
  );

  const apkQuery = useQuery({
    queryKey: APK_RELEASE_QUERY_KEY,
    queryFn: () => fetchLatestApkRelease(currentVersion),
    enabled: supported && Boolean(currentVersion),
    staleTime: APK_CHECK_STALE_TIME,
    refetchOnWindowFocus: true,
    retry: false,
  });

  const [dismissed, setDismissed] = useState<DismissedUpdates>({});
  const [dismissedLoaded, setDismissedLoaded] = useState(() => !supported);
  const dismissedRef = useRef<DismissedUpdates>({});

  useEffect(() => {
    if (!supported) return;
    let active = true;
    loadDismissedUpdates()
      .then((loaded) => {
        if (!active) return;
        dismissedRef.current = loaded;
        setDismissed(loaded);
        setDismissedLoaded(true);
      })
      .catch(() => {
        if (active) setDismissedLoaded(true);
      });
    return () => {
      active = false;
    };
  }, [supported]);

  const dismiss = useCallback((kind: 'apk' | 'ota', version: string) => {
    const next: DismissedUpdates = { ...dismissedRef.current, [kind]: version };
    dismissedRef.current = next;
    setDismissed(next);
    void saveDismissedUpdates(next).catch(() => {});
  }, []);

  const { refetch: refetchApk } = apkQuery;
  const checkApk = useCallback(() => {
    if (supported && currentVersion) void refetchApk();
  }, [supported, currentVersion, refetchApk]);

  useLayoutEffect(() => {
    controller.sync(native);
  }, [controller, native]);

  useEffect(
    () =>
      watchUpdateLifecycle(AppState, () => {
        void controller.check();
      }),
    [controller],
  );

  // Startup owns its requests until completion; retry coordination once it settles.
  useEffect(() => {
    if (
      !native.isStartupProcedureRunning &&
      !native.isChecking &&
      !native.isDownloading &&
      AppState.currentState === 'active'
    )
      void controller.check();
  }, [controller, native.isStartupProcedureRunning, native.isChecking, native.isDownloading]);

  const value: UpdateContextValue = {
    controller,
    apkUpdate: apkQuery.data ?? null,
    checkApk,
    dismissed,
    dismissedLoaded,
    dismiss,
  };

  return <UpdateContext value={value}>{children}</UpdateContext>;
}

const idleSnapshot = { status: 'unsupported' as const };
const noopSubscribe = () => () => {};
const getIdleSnapshot = () => idleSnapshot;

function useOptionalUpdateState() {
  const ctx = use(UpdateContext);
  const ota = useSyncExternalStore(
    ctx ? ctx.controller.subscribe : noopSubscribe,
    ctx ? ctx.controller.getSnapshot : getIdleSnapshot,
    ctx ? ctx.controller.getSnapshot : getIdleSnapshot,
  );
  return { ctx, ota };
}

export function useAppUpdates() {
  const ctx = use(UpdateContext);
  if (!ctx) throw new Error('AppUpdatesProvider is required');
  return {
    ...useSyncExternalStore(
      ctx.controller.subscribe,
      ctx.controller.getSnapshot,
      ctx.controller.getSnapshot,
    ),
    check: ctx.controller.check,
    restart: ctx.controller.restart,
    apkUpdate: ctx.apkUpdate,
    checkApk: ctx.checkApk,
  };
}

export function useSettingsUpdateBadge() {
  const { ctx, ota } = useOptionalUpdateState();
  if (!ctx) return false;
  return hasDismissedUpdate({
    ota,
    apk: ctx.apkUpdate,
    dismissed: ctx.dismissed,
    dismissedLoaded: ctx.dismissedLoaded,
  });
}

function openDownloadUrl(url: string) {
  void Linking.openURL(url).catch(() => {});
}

const pillStyle = {
  marginHorizontal: theme.spacing.xl,
  marginTop: 4,
  marginBottom: 8,
  paddingLeft: 14,
  paddingRight: 4,
  minHeight: theme.controlHeight,
  borderRadius: 24,
  backgroundColor: theme.colors.raised,
  flexDirection: 'row' as const,
  alignItems: 'center' as const,
  gap: 10,
};

const pillMsgStyle = {
  flex: 1,
  color: theme.colors.text,
  fontSize: 14.5,
  fontWeight: '600' as const,
};

const pillActionStyle = {
  minHeight: theme.controlHeight,
  paddingHorizontal: 10,
  justifyContent: 'center' as const,
};

const pillCloseStyle = {
  width: 40,
  minHeight: theme.controlHeight,
  alignItems: 'center' as const,
  justifyContent: 'center' as const,
};

function BannerCloseButton({ onPress }: { onPress: () => void }) {
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel="Close"
      onPress={onPress}
      style={({ pressed }) => ({
        ...pillCloseStyle,
        opacity: pressed ? 0.6 : 1,
      })}
    >
      <SymbolView
        name={{ ios: 'xmark', android: 'close' }}
        size={18}
        tintColor={theme.colors.muted}
      />
    </Pressable>
  );
}

export function HomeUpdateBanner() {
  const { ctx, ota } = useOptionalUpdateState();
  if (!ctx) return null;

  const banner = resolveUpdateBanner({
    ota,
    apk: ctx.apkUpdate,
    dismissed: ctx.dismissed,
    dismissedLoaded: ctx.dismissedLoaded,
  });
  if (!banner) return null;

  if (banner.kind === 'restarting') {
    return (
      <Animated.View entering={FadeInDown} exiting={FadeOutUp} style={pillStyle}>
        <ActivityIndicator
          size="small"
          color={theme.colors.accent}
          accessibilityLabel="Restarting"
        />
        <Text accessibilityLiveRegion="polite" style={pillMsgStyle}>
          Restarting
        </Text>
      </Animated.View>
    );
  }

  if (banner.kind === 'apk') {
    return (
      <Animated.View entering={FadeInDown} exiting={FadeOutUp} style={pillStyle}>
        <SymbolView
          name={{ ios: 'arrow.down.circle', android: 'download' }}
          size={22}
          tintColor={theme.colors.accent}
        />
        <Text
          accessibilityLiveRegion="polite"
          accessibilityLabel={`Version ${banner.version} is available`}
          style={pillMsgStyle}
        >
          {`Version ${banner.version}`}
        </Text>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel="Download"
          onPress={() => openDownloadUrl(banner.url)}
          style={({ pressed }) => ({
            ...pillActionStyle,
            opacity: pressed ? 0.6 : 1,
          })}
        >
          <Text style={{ color: theme.colors.accent, fontWeight: '700' }}>Download</Text>
        </Pressable>
        <BannerCloseButton onPress={() => ctx.dismiss('apk', banner.version)} />
      </Animated.View>
    );
  }

  if (banner.kind === 'downloading-newer') {
    return (
      <Animated.View entering={FadeInDown} exiting={FadeOutUp} style={pillStyle}>
        {banner.progress !== undefined ? (
          <UpdateDownloadProgress
            progress={banner.progress}
            size={22}
            innerColor={theme.colors.raised}
          />
        ) : (
          <ActivityIndicator
            size="small"
            color={theme.colors.accent}
            accessibilityLabel="Downloading a newer update"
          />
        )}
        <Text accessibilityLiveRegion="polite" style={pillMsgStyle}>
          Downloading a newer update
        </Text>
        {banner.progress !== undefined && (
          <Text style={{ color: theme.colors.muted, fontSize: 13, marginRight: 12 }}>
            {`${Math.round(banner.progress * 100)}%`}
          </Text>
        )}
      </Animated.View>
    );
  }

  const actionLabel = banner.restartFailed ? 'Try again' : 'Restart';
  return (
    <Animated.View entering={FadeInDown} exiting={FadeOutUp} style={pillStyle}>
      <SymbolView
        name={{ ios: 'arrow.clockwise.circle.fill', android: 'restart_alt' }}
        size={22}
        tintColor={theme.colors.accent}
      />
      <Text accessibilityLiveRegion="polite" style={pillMsgStyle}>
        {banner.restartFailed ? 'Couldn’t restart' : 'Update ready'}
      </Text>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={actionLabel}
        accessibilityState={{ disabled: banner.checking }}
        disabled={banner.checking}
        onPress={() => void ctx.controller.restart()}
        style={({ pressed }) => ({
          ...pillActionStyle,
          opacity: pressableOpacity(
            { disabled: banner.checking, pressed },
            { disabled: 0.45, pressed: 0.6 },
          ),
        })}
      >
        <Text style={{ color: theme.colors.accent, fontWeight: '700' }}>{actionLabel}</Text>
      </Pressable>
      <BannerCloseButton onPress={() => ctx.dismiss('ota', banner.updateId ?? 'pending')} />
    </Animated.View>
  );
}

function updateIcon(status: UpdateStatus) {
  if (status === 'ready')
    return { ios: 'arrow.clockwise.circle.fill', android: 'restart_alt' } as const;
  if (status === 'current') return { ios: 'checkmark.circle', android: 'check_circle' } as const;
  if (status === 'error')
    return { ios: 'exclamationmark.circle', android: 'error_outline' } as const;
  return { ios: 'arrow.triangle.2.circlepath', android: 'sync' } as const;
}
function updateTint(status: UpdateStatus) {
  if (status === 'error') return theme.colors.warning;
  if (status === 'ready') return theme.colors.accent;
  return theme.colors.muted;
}
export function UpdatesRow() {
  const { fontScale } = useWindowDimensions();
  const {
    status: updateStatus,
    progress,
    error,
    check,
    restart,
    apkUpdate,
    checkApk,
  } = useAppUpdates();
  const [checkedThisVisit, setCheckedThisVisit] = useState(false);
  useFocusEffect(
    useCallback(() => {
      setCheckedThisVisit(false);
      void check('focus');
    }, [check]),
  );
  const status =
    !checkedThisVisit && (updateStatus === 'current' || updateStatus === 'error')
      ? 'idle'
      : updateStatus;
  const busy = ['checking', 'downloading', 'restarting'].includes(status);
  const description = {
    unsupported: 'Updates are available in an installed release build.',
    idle: 'Check for updates',
    checking: 'Checking for updates',
    downloading:
      progress === undefined
        ? 'Downloading update'
        : `Downloading update, ${Math.round(progress * 100)}%`,
    current: 'Up to date',
    ready: 'Restart to update',
    restarting: 'Restarting',
    error: 'Update failed. Tap to retry',
  }[status];
  useEffect(() => {
    if (checkedThisVisit && error) Alert.alert('Update failed', error);
  }, [checkedThisVisit, error]);
  const tint = updateTint(status);
  let indicator: ReactNode;
  if (status === 'downloading' && progress !== undefined)
    indicator = <UpdateDownloadProgress progress={progress} size={24 * fontScale} />;
  else if (busy) indicator = <ActivityIndicator color={tint} accessibilityLabel={description} />;
  else
    indicator = (
      <SymbolView
        name={updateIcon(status)}
        size={24}
        tintColor={tint}
        style={{ width: 24 * fontScale, height: 24 * fontScale }}
      />
    );
  return (
    <View>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={description}
        accessibilityState={{ disabled: busy, busy }}
        disabled={busy}
        onPress={() => {
          if (status === 'unsupported') Alert.alert('Updates', description);
          else if (status === 'ready')
            Alert.alert(
              'Restart to update?',
              'Unsaved entries will be lost. Restart only after saving your work.',
              [
                { text: 'Cancel', style: 'cancel' },
                {
                  text: 'Restart to update',
                  onPress: () => {
                    setCheckedThisVisit(true);
                    void restart();
                  },
                },
              ],
            );
          else {
            setCheckedThisVisit(true);
            checkApk();
            void check('manual');
          }
        }}
        style={({ pressed }) => ({
          flexDirection: 'row',
          alignItems: 'center',
          minHeight: theme.controlHeight,
          paddingHorizontal: theme.spacing.lg,
          paddingVertical: theme.spacing.xs,
          opacity: pressed ? 0.6 : 1,
        })}
      >
        <Text
          accessibilityLiveRegion="polite"
          style={{ flex: 1, color: theme.colors.text, fontSize: theme.type.body }}
        >
          {description}
        </Text>
        <View>{indicator}</View>
      </Pressable>
      {apkUpdate && (
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={`Download version ${apkUpdate.version}`}
          accessibilityHint="Install the new APK to get it"
          onPress={() => openDownloadUrl(apkUpdate.url)}
          style={({ pressed }) => ({
            flexDirection: 'row',
            alignItems: 'center',
            gap: theme.spacing.md,
            minHeight: theme.controlHeight,
            paddingHorizontal: theme.spacing.lg,
            paddingVertical: theme.spacing.md,
            borderTopWidth: 1,
            borderColor: theme.colors.line,
            opacity: pressed ? 0.6 : 1,
          })}
        >
          <View style={{ flex: 1, gap: theme.spacing.xs }}>
            <Text style={{ color: theme.colors.accent, fontSize: theme.type.body }}>
              {`Download version ${apkUpdate.version}`}
            </Text>
            <Text
              style={{ color: theme.colors.muted, fontSize: theme.type.caption, lineHeight: 18 }}
            >
              Install the new APK to get it
            </Text>
          </View>
          <SymbolView
            name={{ ios: 'arrow.down.circle', android: 'download' }}
            size={24}
            tintColor={theme.colors.accent}
            style={{ width: 24 * fontScale, height: 24 * fontScale }}
          />
        </Pressable>
      )}
    </View>
  );
}
