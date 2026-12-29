import { BackupSettings } from '@/components/backup-settings';
import { SettingsGroup, SettingsRow } from '@/components/settings-controls';
import { FormButton } from '@/components/form-controls';
import { useEffect, useState } from 'react';
import { Stack } from 'expo-router';
import { usePreventRemove } from 'expo-router/react-navigation';
import { ActivityIndicator, Alert, Text, View } from 'react-native';
import { exportTransactionsCsv } from '@/lib/export-csv';
import { useWrite, type WriteRunner } from '@/lib/use-write';
import { theme } from '@/theme';

const { colors, spacing } = theme;
const exportLabel = 'Export transactions CSV';

type Status = { kind: 'pending' | 'done' | 'error'; message: string };

function exportStatus({ pending, error }: WriteRunner, exportMessage?: string): Status | undefined {
  if (pending) return { kind: 'pending', message: `${exportLabel} in progress…` };
  if (error) return { kind: 'error', message: `${exportLabel} failed. ${error}` };
  return exportMessage === undefined ? undefined : { kind: 'done', message: exportMessage };
}

export function SettingsDataActions({ onBusyChange }: { onBusyChange?: (busy: boolean) => void }) {
  const [backupBusy, setBackupBusy] = useState(false);
  const write = useWrite();
  const [exportMessage, setExportMessage] = useState<string>();
  const status = exportStatus(write, exportMessage);
  const busy = write.pending || backupBusy;
  useEffect(() => {
    onBusyChange?.(busy);
  }, [busy, onBusyChange]);
  usePreventRemove(busy, () =>
    Alert.alert(
      'Operation in progress',
      'Finish the current operation before leaving this screen.',
    ),
  );

  function runExport() {
    if (backupBusy) return;
    write.run(exportTransactionsCsv, (uri) =>
      setExportMessage(uri === null ? `${exportLabel} cancelled.` : 'Transactions CSV exported.'),
    );
  }

  return (
    <>
      <Stack.Screen options={{ gestureEnabled: !busy }} />
      <BackupSettings disabled={busy} onBusyChange={setBackupBusy} />
      <SettingsGroup title="Export">
        <SettingsRow
          first
          label={exportLabel}
          description="For spreadsheets; not a full backup"
          disabled={busy}
          loading={write.pending}
          onPress={runExport}
        />
        {status && (
          <View
            accessibilityLiveRegion="polite"
            accessibilityState={{ busy }}
            style={{ paddingHorizontal: spacing.lg, paddingBottom: spacing.md, gap: spacing.sm }}
          >
            {busy && <ActivityIndicator color={colors.accent} />}
            <Text
              selectable
              accessibilityRole={status.kind === 'error' ? 'alert' : undefined}
              style={{
                color: status.kind === 'error' ? colors.warning : colors.text,
                fontSize: theme.type.caption,
              }}
            >
              {status.message}
            </Text>
            {status.kind === 'error' && (
              <FormButton label="Retry" variant="secondary" disabled={busy} onPress={runExport} />
            )}
          </View>
        )}
      </SettingsGroup>
    </>
  );
}
