import { useState } from 'react';
import { Pressable, Text, useWindowDimensions, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { SymbolView } from 'expo-symbols';
import { queryOptions, useMutation, useQuery } from '@tanstack/react-query';
import { AppSheet } from './app-sheet';
import { FormButton, FormInput } from './form-controls';
import { SheetKeyboardAvoidingView } from './sheet-keyboard-avoiding-view';
import {
  displayRateSetting,
  invertRate,
  parseRate,
  rateFor,
  type DisplayRate,
} from '@/lib/display-rate';
import { saveDisplayRate } from '@/lib/display-rate-store';
import { formatTransferRate, savedTransferRate } from '@/lib/transfer-amounts';
import { loadLastTransferRate } from '@/lib/transfer-rate-store';
import { pressableOpacity, theme } from '@/theme';

const { colors: c, spacing } = theme;

/** The latest Transfer between the two Currencies. The key does not depend on the direction. */
function lastTransferQuery(a: string, b: string) {
  const [first, second] = [a, b].sort();
  return queryOptions({
    queryKey: ['transfer-rate', 'last', first, second],
    queryFn: () => loadLastTransferRate(first, second),
  });
}

const transferDay = (day: number) =>
  new Date(day * 86400000).toLocaleDateString(undefined, {
    day: 'numeric',
    month: 'short',
    timeZone: 'UTC',
  });

/**
 * The sheet that sets, changes or removes the Display Rate. Home, Reports and Settings open it
 * with the Currencies of their accounts. It shows nothing when the setting is not active.
 */
export function DisplayRateSheet({
  currencies,
  mainCurrency,
  rate,
  onClose,
}: {
  currencies: Iterable<string>;
  mainCurrency: string;
  rate: DisplayRate | null;
  onClose: () => void;
}) {
  const setting = displayRateSetting(currencies, mainCurrency, rate);
  if (setting.kind !== 'active') return null;
  return <RateForm start={setting.start} saved={rate !== null} onClose={onClose} />;
}

function RateForm({
  start,
  saved,
  onClose,
}: {
  start: { base: string; quote: string; rate: number | null };
  saved: boolean;
  onClose: () => void;
}) {
  const { width } = useWindowDimensions();
  const insets = useSafeAreaInsets();
  const [{ base, quote }, setPair] = useState({ base: start.base, quote: start.quote });
  const [text, setText] = useState(start.rate === null ? '' : String(start.rate));
  const typed = parseRate(text);
  const save = useMutation({
    mutationFn: (rate: DisplayRate | null) => saveDisplayRate(rate),
    onSuccess: onClose,
  });
  const last = useQuery(lastTransferQuery(base, quote)).data;
  const suggestion = last ? Number(rateFor(savedTransferRate(last), base).toPrecision(6)) : null;
  const submit = () => {
    if (typed !== null && !save.isPending) save.mutate({ base, quote, rate: typed });
  };
  const swap = () => {
    setPair({ base: quote, quote: base });
    setText(typed === null ? '' : String(invertRate(typed)));
  };
  const caption = { color: c.muted, fontSize: theme.type.caption, lineHeight: 18 };
  return (
    <AppSheet pending={save.isPending} onDismiss={onClose}>
      <SheetKeyboardAvoidingView style={{ width }}>
        <View
          style={{
            padding: spacing.indent,
            paddingBottom: insets.bottom + spacing.indent,
            gap: spacing.md,
          }}
        >
          <Text
            accessibilityRole="header"
            style={{ color: c.text, fontSize: theme.type.heading, fontWeight: '700' }}
          >
            Display Rate
          </Text>
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: spacing.sm }}>
            <Text style={{ color: c.text, fontSize: theme.type.heading }}>1 {base} =</Text>
            <FormInput
              accessibilityLabel={`Rate, ${quote} for one ${base}`}
              value={text}
              onChangeText={(value) => setText(value.replace(',', '.'))}
              onSubmitEditing={submit}
              editable={!save.isPending}
              keyboardType="decimal-pad"
              returnKeyType="done"
              placeholder="0.00"
              style={{ flex: 1, fontSize: theme.type.heading, fontVariant: ['tabular-nums'] }}
            />
            <Text style={{ color: c.text, fontSize: theme.type.heading }}>{quote}</Text>
            <Pressable
              accessibilityRole="button"
              accessibilityLabel="Swap currencies"
              disabled={save.isPending}
              onPress={swap}
              style={({ pressed }) => ({
                width: theme.controlHeight,
                height: theme.controlHeight,
                alignItems: 'center',
                justifyContent: 'center',
                borderRadius: theme.controlHeight / 2,
                borderWidth: 1,
                borderColor: c.line,
                opacity: pressableOpacity(
                  { disabled: save.isPending, pressed },
                  { disabled: 0.45, pressed: 0.6 },
                ),
              })}
            >
              <SymbolView
                name={{ ios: 'arrow.left.arrow.right', android: 'swap_horiz' }}
                size={20}
                tintColor={c.accent}
              />
            </Pressable>
          </View>
          {typed !== null && (
            <Text style={caption}>
              1 {quote} = {formatTransferRate(invertRate(typed))} {base}
            </Text>
          )}
          {last && suggestion !== typed && (
            <Pressable
              accessibilityRole="button"
              disabled={save.isPending}
              onPress={() => setText(String(suggestion))}
              style={({ pressed }) => ({
                alignSelf: 'flex-start',
                minHeight: 40,
                justifyContent: 'center',
                paddingHorizontal: spacing.md,
                borderRadius: theme.radius.group,
                borderWidth: 1,
                borderColor: c.line,
                backgroundColor: c.raised,
                opacity: pressed ? 0.6 : 1,
              })}
            >
              <Text style={{ color: c.text, fontSize: theme.type.detail }}>
                Use <Text style={{ color: c.accent, fontWeight: '600' }}>{suggestion}</Text> from
                your Transfer on {transferDay(last.date)}
              </Text>
            </Pressable>
          )}
          <Text style={caption}>
            Home and Reports use this rate to show one total for your {base} and {quote} accounts.
            It does not change any amounts.
          </Text>
          {save.isError && (
            <Text accessibilityRole="alert" style={{ ...caption, color: c.warning }}>
              Could not save the rate. Your number is still here. Try again.
            </Text>
          )}
          <FormButton
            label="Save"
            loading={save.isPending}
            disabled={typed === null}
            onPress={submit}
          />
          {saved && (
            <FormButton
              label="Remove rate"
              variant="danger"
              disabled={save.isPending}
              onPress={() => save.mutate(null)}
            />
          )}
        </View>
      </SheetKeyboardAvoidingView>
    </AppSheet>
  );
}
