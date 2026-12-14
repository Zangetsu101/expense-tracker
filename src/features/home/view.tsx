import { HomeUpdateBanner, useSettingsUpdateBadge } from '@/components/app-updates';
import { BackupAttentionBanner } from '@/components/backup-attention-banner';
import { accountParams } from '@/lib/account-selection';
import { type ReactNode } from 'react';
import { Stack, router } from 'expo-router';
import { StatusBar } from 'expo-status-bar';
import { Pressable, Text, View } from 'react-native';
import Animated, { LinearTransition } from 'react-native-reanimated';
import { SymbolView } from 'expo-symbols';
import { theme } from '@/theme';

const colors = theme.colors;

export function HomeLayout({
  title,
  notice,
  quickAddAccountId,
  accountsReady,
  children,
}: {
  title?: ReactNode;
  /** Stays under the title while the page scrolls. */
  notice?: ReactNode;
  quickAddAccountId: number | null;
  accountsReady: boolean;
  children: ReactNode;
}) {
  const hasUpdateBadge = useSettingsUpdateBadge();
  return (
    <View style={{ flex: 1, backgroundColor: colors.background }}>
      <Stack.Screen
        options={{
          ...(title ? { headerTitle: () => title } : {}),
          headerRight: () => (
            <Pressable
              onPress={() => router.push('/settings')}
              accessibilityRole="button"
              accessibilityLabel={hasUpdateBadge ? 'Settings, update available' : 'Settings'}
              style={{
                minWidth: 48,
                minHeight: 48,
                alignItems: 'center',
                justifyContent: 'center',
              }}
            >
              <SymbolView
                name={{ ios: 'gearshape', android: 'settings' }}
                size={26}
                tintColor={colors.text}
              />
              {hasUpdateBadge && (
                <View
                  pointerEvents="none"
                  style={{
                    position: 'absolute',
                    top: 10,
                    right: 10,
                    width: 10,
                    height: 10,
                    borderRadius: 5,
                    backgroundColor: colors.accent,
                    borderWidth: 2,
                    borderColor: colors.background,
                  }}
                />
              )}
            </Pressable>
          ),
        }}
      />
      <StatusBar style="light" />
      {notice}
      <BackupAttentionBanner />
      <HomeUpdateBanner />
      <Animated.View layout={LinearTransition} style={{ flex: 1 }}>
        {children}
      </Animated.View>
      <Pressable
        onPress={() =>
          router.push({
            pathname: '/quick-add',
            params: accountParams(quickAddAccountId),
          })
        }
        disabled={!accountsReady}
        accessibilityState={{ disabled: !accountsReady }}
        accessibilityRole="button"
        accessibilityLabel="Add transaction"
        style={({ pressed }) => ({
          position: 'absolute',
          right: 20,
          bottom: 16,
          width: 60,
          height: 60,
          borderRadius: 30,
          backgroundColor: colors.accent,
          alignItems: 'center',
          justifyContent: 'center',
          opacity: pressed ? 0.75 : 1,
          boxShadow: '0 4px 12px rgba(0,0,0,0.3)',
        })}
      >
        <SymbolView
          name={{ ios: 'plus', android: 'add' }}
          size={30}
          tintColor={colors.background}
        />
      </Pressable>
    </View>
  );
}

/** A short message above the `+` button, with one action. */
export function Snackbar({ text, onShow }: { text: string; onShow: () => void }) {
  return (
    <View
      accessibilityLiveRegion="polite"
      style={{
        position: 'absolute',
        left: 20,
        right: 20,
        bottom: 88,
        minHeight: 48,
        borderRadius: 12,
        paddingLeft: 16,
        backgroundColor: colors.raised,
        flexDirection: 'row',
        alignItems: 'center',
        justifyContent: 'space-between',
        boxShadow: '0 4px 12px rgba(0,0,0,0.3)',
      }}
    >
      <Text style={{ color: colors.text, flex: 1 }}>{text}</Text>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel="Show"
        onPress={onShow}
        style={{ minHeight: 48, paddingHorizontal: 16, justifyContent: 'center' }}
      >
        <Text style={{ color: colors.accent, fontWeight: '700' }}>Show</Text>
      </Pressable>
    </View>
  );
}
