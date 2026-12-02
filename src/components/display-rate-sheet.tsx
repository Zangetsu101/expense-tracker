import { useState, useTransition } from 'react';
import { Pressable, Text, useWindowDimensions, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { SymbolView } from 'expo-symbols';
import { queryOptions, useSuspenseQuery } from '@tanstack/react-query';
import { AppSheet } from './app-sheet';
import { FormButton, FormInput } from './form-controls';
import { QueryBoundary } from './query-error-boundary';
import { SheetKeyboardAvoidingView } from './sheet-keyboard-avoiding-view';
import {
  displayRateSetting,
  invertRate,
  parseRate,
  rateFor,
  type DisplayRate,
  type DisplayRateStart,
} from '@/lib/display-rate';
import { saveDisplayRate } from '@/lib/display-rate-store';
import { formatShortDay } from '@/lib/transaction-format';
import { formatTransferRate, savedTransferRate } from '@/lib/transfer-amounts';
import { loadLastTransferRate } from '@/lib/transfer-rate-store';
import { pressableOpacity, theme } from '@/theme';

const { colors: c, spacing } = theme;

/** The latest Transfer between the two Currencies. */
function lastTransferQuery(a: string, b: string) {
  const [first, second] = [a, b].sort();
  return queryOptions({
    queryKey: ['transfer-rate', 'last', first, second],
    queryFn: () => loadLastTransferRate(first, second),
  });
}

/** The sheet that sets, changes or removes the Display Rate. It shows nothing when the setting is not active. */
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
  start: DisplayRateStart;
  saved: boolean;
  onClose: () => void;
}) {
  const { width } = useWindowDimensions();
  const insets = useSafeAreaInsets();
  const [{ base, quote }, setPair] = useState({ base: start.base, quote: start.quote });
  const [text, setText] = useState(start.rate === null ? '' : String(start.rate));
  const typedRate = parseRate(text);
  const [pending, startSave] = useTransition();
  const [failed, setFailed] = useState(false);
  const save = (rate: DisplayRate | null) => {
    setFailed(false);
    startSave(async () => {
      try {
        await saveDisplayRate(rate);
        onClose();
      } catch {
        setFailed(true);
      }
    });
  };
  const submit = () => {
    if (typedRate !== null) save({ base, quote, rate: typedRate });
  };
  const swap = () => {
    setPair({ base: quote, quote: base });
    setText(typedRate === null ? '' : String(invertRate(typedRate)));
  };
  const caption = { color: c.muted, fontSize: theme.type.caption, lineHeight: 18 };
  return (
    <AppSheet pending={pending} onDismiss={onClose}>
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
              editable={!pending}
              keyboardType="decimal-pad"
              returnKeyType="done"
              placeholder="0.00"
              style={{ flex: 1, fontSize: theme.type.heading, fontVariant: ['tabular-nums'] }}
            />
            <Text style={{ color: c.text, fontSize: theme.type.heading }}>{quote}</Text>
            <SwapButton disabled={pending} onPress={swap} />
          </View>
          {typedRate !== null && (
            <Text style={caption}>
              1 {quote} = {formatTransferRate(invertRate(typedRate))} {base}
            </Text>
          )}
          <QueryBoundary pending={null} error={() => null}>
            <LastTransferChip
              base={base}
              quote={quote}
              typedRate={typedRate}
              disabled={pending}
              onUse={(rate) => setText(String(rate))}
            />
          </QueryBoundary>
          <Text style={caption}>
            Home and Reports use this rate to show one total for your {base} and {quote} accounts.
            It does not change any amounts.
          </Text>
          {failed && (
            <Text accessibilityRole="alert" style={{ ...caption, color: c.warning }}>
              Could not save the rate. Your number is still here. Try again.
            </Text>
          )}
          <FormButton
            label="Save"
            loading={pending}
            disabled={typedRate === null}
            onPress={submit}
          />
          {saved && <RemoveRateButton disabled={pending} onPress={() => save(null)} />}
        </View>
      </SheetKeyboardAvoidingView>
    </AppSheet>
  );
}

/** Offers the rate of the last Transfer between the two Currencies, in the direction of the sheet. */
function LastTransferChip({
  base,
  quote,
  typedRate,
  disabled,
  onUse,
}: {
  base: string;
  quote: string;
  typedRate: number | null;
  disabled: boolean;
  onUse: (rate: number) => void;
}) {
  const last = useSuspenseQuery(lastTransferQuery(base, quote)).data;
  if (!last) return null;
  const suggestion = Number(rateFor(savedTransferRate(last), base).toPrecision(6));
  if (suggestion === typedRate) return null;
  return (
    <Pressable
      accessibilityRole="button"
      disabled={disabled}
      onPress={() => onUse(suggestion)}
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
        Use{' '}
        <Text style={{ color: c.accent, fontWeight: '600' }}>{formatTransferRate(suggestion)}</Text>{' '}
        from your Transfer on {formatShortDay(last.date)}
      </Text>
    </Pressable>
  );
}

const buttonOpacity = (disabled: boolean, pressed: boolean) =>
  pressableOpacity({ disabled, pressed }, { disabled: 0.45, pressed: 0.6 });

function SwapButton({ disabled, onPress }: { disabled: boolean; onPress: () => void }) {
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel="Swap Currencies"
      disabled={disabled}
      onPress={onPress}
      style={({ pressed }) => ({
        width: theme.controlHeight,
        height: theme.controlHeight,
        alignItems: 'center',
        justifyContent: 'center',
        borderRadius: theme.controlHeight / 2,
        borderWidth: 1,
        borderColor: c.line,
        opacity: buttonOpacity(disabled, pressed),
      })}
    >
      <SymbolView
        name={{ ios: 'arrow.left.arrow.right', android: 'swap_horiz' }}
        size={20}
        tintColor={c.accent}
      />
    </Pressable>
  );
}

function RemoveRateButton({ disabled, onPress }: { disabled: boolean; onPress: () => void }) {
  return (
    <Pressable
      accessibilityRole="button"
      disabled={disabled}
      onPress={onPress}
      style={({ pressed }) => ({
        minHeight: 44,
        alignItems: 'center',
        justifyContent: 'center',
        opacity: buttonOpacity(disabled, pressed),
      })}
    >
      <Text style={{ color: c.warning, fontSize: theme.type.body, fontWeight: '600' }}>
        Remove rate
      </Text>
    </Pressable>
  );
}
