import type { ReactNode } from 'react';
import { ScrollView, Text, View } from 'react-native';
import { Stack } from 'expo-router';
import { FormButton } from '@/components/form-controls';
import { Skeleton } from '@/components/loading';
import { theme } from '@/theme';

const c = theme.colors;

/** Header options for a screen that shows no receipt: no Edit and no Cancel. */
function ReceiptHeader() {
  return (
    <Stack.Screen
      options={{
        title: 'Receipt',
        headerStyle: { backgroundColor: c.background },
        headerTintColor: c.text,
        gestureEnabled: true,
        headerLeft: undefined,
        headerRight: undefined,
      }}
    />
  );
}

function CenteredMessage({ children }: { children: ReactNode }) {
  return (
    <View
      style={{
        flex: 1,
        justifyContent: 'center',
        alignItems: 'center',
        padding: 24,
        backgroundColor: c.background,
      }}
    >
      <ReceiptHeader />
      {children}
    </View>
  );
}

export function NotFound() {
  return (
    <CenteredMessage>
      <Text selectable accessibilityRole="alert" style={{ color: c.text, textAlign: 'center' }}>
        Transaction not found or cannot be viewed here.
      </Text>
    </CenteredMessage>
  );
}

export function ReceiptError({ retry }: { retry: () => void }) {
  return (
    <CenteredMessage>
      <Text selectable accessibilityRole="alert" style={{ color: c.text, textAlign: 'center' }}>
        Could not load the receipt.
      </Text>
      <FormButton label="Retry" variant="secondary" onPress={retry} style={{ marginTop: 16 }} />
    </CenteredMessage>
  );
}

/** An inline alert after a failed refresh. The cached receipt stays below it. */
export function ReceiptRefreshAlert({ retry }: { retry: () => void }) {
  return (
    <View style={{ gap: 12, padding: 20, paddingBottom: 0, backgroundColor: c.background }}>
      <Text selectable accessibilityRole="alert" style={{ color: c.warning }}>
        Could not refresh the receipt.
      </Text>
      <FormButton label="Retry" variant="secondary" onPress={retry} />
    </View>
  );
}

function SkeletonField({ label }: { label: string }) {
  return (
    <View style={{ gap: 8 }}>
      <Text style={{ color: c.muted, fontSize: 12, letterSpacing: 1, textTransform: 'uppercase' }}>
        {label}
      </Text>
      <Skeleton width="45%" height={16} />
    </View>
  );
}

export function ReceiptSkeleton() {
  return (
    <ScrollView
      contentInsetAdjustmentBehavior="automatic"
      style={{ flex: 1, backgroundColor: c.background }}
      contentContainerStyle={{ paddingHorizontal: 20, paddingTop: 24, paddingBottom: 32, gap: 24 }}
    >
      <ReceiptHeader />
      <View
        accessibilityRole="progressbar"
        accessibilityLabel="Loading receipt"
        style={{ gap: 24 }}
      >
        <View style={{ backgroundColor: c.surface, borderRadius: 18, padding: 22, gap: 16 }}>
          <Skeleton width="35%" height={12} />
          <Skeleton width="60%" height={44} />
          <Skeleton width="50%" height={22} />
          <View style={{ height: 1, backgroundColor: c.line }} />
          <View style={{ flexDirection: 'row', gap: 20 }}>
            <SkeletonField label="Account" />
            <SkeletonField label="Date" />
          </View>
        </View>
        <SkeletonField label="Note" />
        <SkeletonField label="Tags" />
        <View style={{ backgroundColor: c.surface, borderRadius: 16, padding: 18, gap: 14 }}>
          <Skeleton width="40%" height={12} />
          <Skeleton width="70%" />
        </View>
      </View>
    </ScrollView>
  );
}
