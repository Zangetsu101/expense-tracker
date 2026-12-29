import { useState } from 'react';
import { Pressable, ScrollView, Text, useWindowDimensions, View } from 'react-native';
import { useMutation, useSuspenseQuery } from '@tanstack/react-query';
import { AppSheet } from '@/components/app-sheet';
import { FormButton, JoinedChoice } from '@/components/form-controls';
import { Skeleton } from '@/components/loading';
import { QueryBoundary } from '@/components/query-error-boundary';
import {
  billWithStatement,
  saveStatement,
  saveUsualStatement,
  type CardHistory,
} from '@/lib/credit-cards';
import {
  recentStatements,
  usualDueDateFor,
  type CardStatement,
  type RecentStatements,
} from '@/lib/card-dates';
import { shortDay, type DayRange } from '@/lib/periods';
import { formatBalance } from '@/lib/transaction-format';
import { pressableOpacity, theme } from '@/theme';
import type { DeckCreditCard } from './deck.ts';
import { MonthCalendar } from './month-calendar.tsx';
import { cardHistoryQuery } from './queries.ts';

const c = theme.colors;
/** The latest due date that the calendar offers, in days after the statement date. */
const longestDuePeriod = 60;

function SheetTitle({ children }: { children: string }) {
  return (
    <Text accessibilityRole="header" style={{ color: c.text, fontSize: 18, fontWeight: '700' }}>
      {children}
    </Text>
  );
}

function SaveError({ error }: { error: Error | null }) {
  if (!error) return null;
  return (
    <Text selectable accessibilityRole="alert" style={{ color: c.warning }}>
      {error.message}
    </Text>
  );
}

function DateLine({ label, date, usual }: { label: string; date: number; usual: number }) {
  return (
    <Text style={{ color: c.muted, fontSize: 12 }}>
      {label} {shortDay(date)}
      {date !== usual && <Text style={{ color: c.warning }}> · usually {shortDay(usual)}</Text>}
    </Text>
  );
}

function StatementRow({
  title,
  statement,
  disabled,
  onOpen,
  onReset,
}: {
  title: string;
  statement: CardStatement;
  disabled: boolean;
  onOpen: () => void;
  onReset: () => void;
}) {
  const { statementDate, usualStatementDate, dueDate, usualDueDate } = statement;
  const changed = statementDate !== usualStatementDate || dueDate !== usualDueDate;
  return (
    <View style={{ flexDirection: 'row', alignItems: 'center' }}>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={`${title}, change dates`}
        accessibilityState={{ disabled }}
        disabled={disabled}
        onPress={onOpen}
        style={({ pressed }) => ({
          flex: 1,
          flexDirection: 'row',
          alignItems: 'center',
          gap: 8,
          paddingHorizontal: 14,
          paddingVertical: 10,
          opacity: pressableOpacity({ disabled, pressed }, { disabled: 0.45, pressed: 0.65 }),
        })}
      >
        <View style={{ flex: 1, gap: 2 }}>
          <Text style={{ color: c.text, fontWeight: '700' }}>{title}</Text>
          <DateLine label="Closes" date={statementDate} usual={usualStatementDate} />
          {dueDate !== null && usualDueDate !== null ? (
            <DateLine label="Due" date={dueDate} usual={usualDueDate} />
          ) : (
            <Text style={{ color: c.muted, fontSize: 12 }}>No due day set</Text>
          )}
        </View>
        <Text style={{ color: c.muted }}>›</Text>
      </Pressable>
      {changed && (
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={`Reset the dates of the ${title.toLowerCase()}`}
          accessibilityState={{ disabled }}
          disabled={disabled}
          onPress={onReset}
          style={{ minHeight: 48, paddingHorizontal: 14, justifyContent: 'center' }}
        >
          <Text style={{ color: c.accent, fontWeight: '700' }}>Reset</Text>
        </Pressable>
      )}
    </View>
  );
}

function StatementCalendar({
  history,
  statement,
  statementRange,
  currencyCode,
  today,
  save,
  onClose,
}: {
  history: CardHistory;
  statement: CardStatement;
  /** The dates that keep the statement between the ones around it. */
  statementRange: DayRange;
  currencyCode: string;
  today: number;
  save: { pending: boolean; error: Error | null; run: (statement: CardStatement) => void };
  onClose: () => void;
}) {
  const [tab, setTab] = useState<'statement' | 'due'>('statement');
  const [statementDate, setStatementDate] = useState(statement.statementDate);
  /** The due date that the user chose, or null for the usual one. */
  const [chosenDueDate, setChosenDueDate] = useState(
    statement.dueDate === statement.usualDueDate ? null : statement.dueDate,
  );
  const usualDueDate = usualDueDateFor(history.card, statement.month, statementDate);
  const dueDate = chosenDueDate ?? usualDueDate;
  const changed = { ...statement, statementDate, dueDate };

  let summary = `Statement closes ${shortDay(statementDate)}`;
  let overdue = false;
  if (statementDate <= today) {
    const bill = billWithStatement(history, changed, today);
    summary = `Bill ${formatBalance(bill.billMinor, currencyCode)}`;
    overdue = bill.overdue;
  }
  return (
    <>
      <SheetTitle>{dueDate === null ? 'Statement date' : 'Statement and due date'}</SheetTitle>
      {dueDate !== null && (
        <JoinedChoice
          value={tab}
          options={[
            { value: 'statement', label: `Statement ${shortDay(statementDate)}` },
            { value: 'due', label: `Due ${shortDay(dueDate)}` },
          ]}
          disabled={save.pending}
          onChange={setTab}
        />
      )}
      {tab === 'due' && dueDate !== null ? (
        <MonthCalendar
          key="due"
          selected={dueDate}
          range={{ start: statementDate + 1, end: statementDate + longestDuePeriod + 1 }}
          today={today}
          disabled={save.pending}
          onSelect={setChosenDueDate}
        />
      ) : (
        <MonthCalendar
          key="statement"
          selected={statementDate}
          range={statementRange}
          today={today}
          disabled={save.pending}
          onSelect={(date) => {
            setStatementDate(date);
            if (chosenDueDate !== null && chosenDueDate <= date) setChosenDueDate(null);
          }}
        />
      )}
      <Text style={{ color: c.muted, fontSize: 12 }}>
        {summary}
        {dueDate !== null && ' · '}
        {dueDate !== null && (
          <Text style={overdue && { color: c.warning, fontWeight: '700' }}>
            {overdue ? 'overdue since' : 'due'} {shortDay(dueDate)}
          </Text>
        )}
      </Text>
      <SaveError error={save.error} />
      <View style={{ flexDirection: 'row', gap: 8 }}>
        <FormButton
          label="Cancel"
          variant="secondary"
          disabled={save.pending}
          onPress={onClose}
          style={{ flex: 1 }}
        />
        <FormButton
          label="Save"
          loading={save.pending}
          onPress={() => save.run(changed)}
          style={{ flex: 1 }}
        />
      </View>
    </>
  );
}

function CardDates({
  card,
  today,
  save,
  onDone,
}: {
  card: DeckCreditCard;
  today: number;
  save: SaveDates;
  onDone: () => void;
}) {
  const { data: history } = useSuspenseQuery(cardHistoryQuery(card.id, today));
  const [open, setOpen] = useState<'last' | 'next' | null>(null);
  const statements = recentStatements(history.card, today);
  const openStatement = (which: 'last' | 'next' | null) => {
    save.reset();
    setOpen(which);
  };
  if (!statements) return null;
  if (open)
    return (
      <StatementCalendar
        history={history}
        statement={statements[open]}
        statementRange={rangeOf(statements, open)}
        currencyCode={card.currencyCode}
        today={today}
        save={{
          pending: save.isPending,
          error: save.error,
          run: ({ month, statementDate, dueDate }) =>
            save.mutate(() => saveStatement(card.id, { month, statementDate, dueDate }), {
              onSuccess: () => setOpen(null),
            }),
        }}
        onClose={() => openStatement(null)}
      />
    );
  return (
    <>
      <SheetTitle>Statement dates</SheetTitle>
      <View
        style={{ borderWidth: 1, borderColor: c.line, borderRadius: 14, backgroundColor: c.root }}
      >
        {(['last', 'next'] as const).map((which) => (
          <StatementRow
            key={which}
            title={which === 'last' ? 'Last statement' : 'Next statement'}
            statement={statements[which]}
            disabled={save.isPending}
            onOpen={() => openStatement(which)}
            onReset={() => save.mutate(() => saveUsualStatement(card.id, statements[which].month))}
          />
        ))}
      </View>
      <SaveError error={save.error} />
      <FormButton label="Done" variant="secondary" disabled={save.isPending} onPress={onDone} />
    </>
  );
}

const rangeOf = (
  { previous, last, next, following }: RecentStatements,
  which: 'last' | 'next',
): DayRange =>
  which === 'last'
    ? { start: previous.statementDate + 1, end: next.statementDate }
    : { start: last.statementDate + 1, end: following.statementDate };

const useSaveDates = () => useMutation({ mutationFn: (write: () => Promise<void>) => write() });
type SaveDates = ReturnType<typeof useSaveDates>;

/** Changes the dates of the last or the next statement of a Credit Card. */
export function CardDatesSheet({
  card,
  today,
  onDismiss,
}: {
  card: DeckCreditCard;
  today: number;
  onDismiss: () => void;
}) {
  const { width, height } = useWindowDimensions();
  const save = useSaveDates();
  return (
    <AppSheet pending={save.isPending} onDismiss={onDismiss}>
      <ScrollView
        accessibilityLabel={`Statement dates of ${card.name}`}
        style={{ width, maxHeight: height * 0.85, backgroundColor: c.surface }}
        contentContainerStyle={{ padding: 20, paddingBottom: 32, gap: 12 }}
      >
        <QueryBoundary
          pending={<Skeleton width={width - 40} height={180} />}
          error={(retry) => (
            <>
              <Text accessibilityRole="alert" style={{ color: c.muted }}>
                Couldn’t load the statement dates
              </Text>
              <FormButton label="Retry" variant="secondary" onPress={retry} />
            </>
          )}
        >
          <CardDates card={card} today={today} save={save} onDone={onDismiss} />
        </QueryBoundary>
      </ScrollView>
    </AppSheet>
  );
}
