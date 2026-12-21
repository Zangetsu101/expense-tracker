import type { ReactNode } from 'react';
import { useMutation, useQueryClient, useSuspenseQuery } from '@tanstack/react-query';
import { Pressable, Text, View } from 'react-native';
import { AccountTitle } from '@/components/account-sheet';
import type { RepeatChoice, RepeatDecision } from '@/lib/repeat-store';
import { shortDay, shortMonthName } from '@/lib/periods';
import { repeatId, type Repeat } from '@/lib/repeats';
import { formatBalance } from '@/lib/transaction-format';
import { theme } from '@/theme';
import { Headline } from './page-parts.tsx';
import { PeriodPage, periodAnchor, type PeriodContent } from './period-page.tsx';
import { regularQuery, regularReportsKey } from './queries.ts';
import { chooseRepeat } from './read-reports.ts';
import { noRepeatsText, paidText, repeatRuleText, suggestionsStartText } from './report-text.ts';
import { isOverdue, regularMonth, type PaymentStatus, type RegularMonth } from './regular.ts';
import { c, Card, Heading, Note, ReadsRefreshAlert } from './view.tsx';

function dotColor(status: PaymentStatus) {
  if (status.kind === 'paid') return c.accent;
  return isOverdue(status) ? c.warning : c.liquid;
}

/** The line about the status of a repeat, such as "Paid 12 Mar". */
function statusText(status: PaymentStatus, repeat: Repeat, currency: string) {
  const day = shortDay(status.day);
  switch (status.kind) {
    case 'paid':
      return `Paid ${day}`;
    case 'part': {
      const paidOfUsual = `${formatBalance(status.paidMinor, currency)} of ${formatBalance(repeat.usualMinor, currency)}`;
      return `${paidOfUsual} paid · rest usually by ${day}`;
    }
    case 'due':
      return `Due about ${day}`;
    case 'late':
      return `Not seen yet · usually by ${day}`;
  }
}

/** A button with a short text, such as ✓, and a label for screen readers. */
function ChoiceButton({
  text,
  label,
  accent = false,
  disabled,
  onPress,
}: {
  text: string;
  label: string;
  accent?: boolean;
  disabled: boolean;
  onPress: () => void;
}) {
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={label}
      disabled={disabled}
      onPress={onPress}
      hitSlop={8}
      style={({ pressed }) => ({
        borderWidth: 1,
        borderColor: accent ? c.accent : c.line,
        borderRadius: 8,
        paddingHorizontal: theme.spacing.sm,
        paddingVertical: theme.spacing.xs,
        opacity: pressed || disabled ? 0.5 : 1,
      })}
    >
      <Text style={{ color: accent ? c.accent : c.muted, fontSize: theme.type.caption }}>
        {text}
      </Text>
    </Pressable>
  );
}

/** The amount of a confirmed repeat, with its color and the color of its dot. */
type RowStatus = { amount: string; color: string; dot: string };

/** A row of a repeat: its name, a line under it, its status, and the buttons. */
function RepeatRow({
  name,
  detail,
  status,
  children,
}: {
  name: string;
  detail: string;
  status?: RowStatus;
  children: ReactNode;
}) {
  return (
    <View style={{ flexDirection: 'row', alignItems: 'center', gap: theme.spacing.sm }}>
      <View
        accessible
        accessibilityLabel={[name, detail, status?.amount].filter(Boolean).join(', ')}
        style={{ flex: 1, flexDirection: 'row', alignItems: 'center', gap: theme.spacing.sm }}
      >
        {status && (
          <View style={{ width: 10, height: 10, borderRadius: 5, backgroundColor: status.dot }} />
        )}
        <View style={{ flex: 1, gap: 2 }}>
          <Text style={{ color: c.text }}>{name}</Text>
          <Note>{detail}</Note>
        </View>
        {status && (
          <Text style={{ color: status.color, fontVariant: ['tabular-nums'] }}>
            {status.amount}
          </Text>
        )}
      </View>
      {children}
    </View>
  );
}

const withCategory = (repeat: Repeat, text: string) =>
  repeat.categoryName ? `${repeat.categoryName} · ${text}` : text;

function RegularList({
  month,
  currency,
  busy,
  onChoose,
}: {
  month: RegularMonth;
  currency: string;
  busy: boolean;
  onChoose: (repeat: Repeat, choice: RepeatDecision) => void;
}) {
  return (
    <Card>
      <Heading>Regular</Heading>
      {month.regular.length === 0 && <Note>No regular payments yet.</Note>}
      {month.regular.map(({ repeat, status }) => {
        const amountMinor = status.kind === 'paid' ? status.paidMinor : repeat.usualMinor;
        const warn =
          isOverdue(status) || (status.kind === 'paid' && amountMinor !== repeat.usualMinor);
        return (
          <RepeatRow
            key={repeatId(repeat)}
            name={repeat.name}
            detail={withCategory(repeat, statusText(status, repeat, currency))}
            status={{
              amount: formatBalance(amountMinor, currency),
              color: warn ? c.warning : c.text,
              dot: dotColor(status),
            }}
          >
            <ChoiceButton
              text="Remove"
              label={`Remove ${repeat.name}`}
              disabled={busy}
              onPress={() => onChoose(repeat, null)}
            />
          </RepeatRow>
        );
      })}
    </Card>
  );
}

function SuggestedList({
  month,
  currency,
  busy,
  onChoose,
}: {
  month: RegularMonth;
  currency: string;
  busy: boolean;
  onChoose: (repeat: Repeat, choice: RepeatChoice['choice']) => void;
}) {
  return (
    <Card>
      <Heading>Suggested</Heading>
      <Note>{`These repeat in ${repeatRuleText}.`}</Note>
      {month.suggested.map((repeat) => (
        <RepeatRow
          key={repeatId(repeat)}
          name={repeat.name}
          detail={withCategory(
            repeat,
            `about ${formatBalance(repeat.usualMinor, currency)} on day ${repeat.usualOffset + 1}`,
          )}
        >
          <ChoiceButton
            text="✓"
            label={`Confirm ${repeat.name}`}
            accent
            disabled={busy}
            onPress={() => onChoose(repeat, 'CONFIRMED')}
          />
          <ChoiceButton
            text="✕"
            label={`Dismiss ${repeat.name}`}
            disabled={busy}
            onPress={() => onChoose(repeat, 'DISMISSED')}
          />
        </RepeatRow>
      ))}
    </Card>
  );
}

function RegularView({ title, request, monthStart, today }: PeriodContent) {
  const { range: period, accountId, currency } = request;
  const { anchor } = periodAnchor(period, today);
  const read = useSuspenseQuery(regularQuery(accountId ?? null, monthStart, anchor));
  const client = useQueryClient();
  const choose = useMutation({
    mutationFn: ({ repeat, choice }: { repeat: Repeat; choice: RepeatDecision }) =>
      chooseRepeat(repeat, choice),
    onSuccess: () => client.invalidateQueries({ queryKey: regularReportsKey }),
  });
  const month = regularMonth(read.data, currency, today);
  const onChoose = (repeat: Repeat, choice: RepeatDecision) => choose.mutate({ repeat, choice });
  const monthName = shortMonthName(period);
  const nothing = month.regular.length === 0 && month.suggested.length === 0;
  return (
    <>
      <ReadsRefreshAlert title={title} reads={[read]} />
      {month.regular.length > 0 && (
        <Headline
          label="Usual month of regular payments"
          head={formatBalance(month.usualMinor, currency)}
          color={c.text}
          note={paidText(month, { monthName })}
        />
      )}
      {choose.isError && <Note>Could not save the choice. Try again.</Note>}
      <RegularList month={month} currency={currency} busy={choose.isPending} onChoose={onChoose} />
      {month.suggested.length > 0 && (
        <SuggestedList
          month={month}
          currency={currency}
          busy={choose.isPending}
          onChoose={onChoose}
        />
      )}
      {nothing && month.needed > 0 && <Note>{`${suggestionsStartText(month.needed)}.`}</Note>}
      {nothing && month.needed === 0 && <Note>{`${noRepeatsText}.`}</Note>}
    </>
  );
}

/**
 * The Regular payments page: the confirmed repeats and their status in the month, and the
 * repeats that the app suggests.
 */
export function RegularScreen() {
  return <PeriodPage title="Regular payments" Content={RegularView} Picker={AccountTitle} />;
}
