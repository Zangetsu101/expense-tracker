import { useCallback, useEffect, useState, type TransitionStartFunction } from 'react';
import { Stack } from 'expo-router';
import { Pressable, ScrollView, Text, View } from 'react-native';
import { AmountInput } from '@/components/amount-input';
import { TransferAmountInput } from '@/components/transfer-amount-input';
import { FormButton } from '@/components/form-controls';
import { dateFromEpochDay, epochDay, type Account } from '@/lib/database';
import { formatLineItemAmount } from '@/lib/line-item-amount';
import { saveLendingEntry, type Person } from '@/lib/lending';
import { parseQuickAddTags } from '@/lib/tag-store';
import { saveTransactionEdit } from '@/lib/transaction-edit';
import { saveTransferEdit } from '@/lib/transfers';
import { writeWithOverpaidCreditCheck } from '@/features/lending/view';
import {
  AccountBlock,
  CategoryBlock,
  DetailsBlock,
  Hint,
  LendingActions,
  ReportExclusion,
} from '@/features/transaction-form/blocks';
import { ExpenseLink, type LinkableExpense } from '@/features/transaction-form/expense-link';
import { itemDrafts, LineItemsBlock, parseItems } from '@/features/transaction-form/line-items';
import { PersonBlock } from '@/features/transaction-form/person-block';
import {
  SplitExpense,
  splitDraftShares,
  type SplitDraft,
} from '@/features/transaction-form/split-expense';
import { theme } from '@/theme';
import type { Receipt } from './queries';

const c = theme.colors;
const kindNames = {
  EXPENSE: 'expense',
  INCOME: 'income',
  REIMBURSEMENT: 'reimbursement',
  LENDING: 'lending',
  TRANSFER: 'transfer',
  WRITE_OFF: 'write-off',
};

function snapshotAccount(id: number, name: string, currencyCode: string): Account {
  return { id, name, currencyCode, isFavorite: 0 };
}

function initialDraft(receipt: Receipt) {
  const transfer = receipt.type === 'TRANSFER' ? receipt : undefined;
  const posted = receipt.type !== 'TRANSFER' && receipt.type !== 'WRITE_OFF' ? receipt : undefined;
  const details = posted?.reimbursementDetails;
  const source = transfer
    ? snapshotAccount(transfer.fromAccountId, transfer.fromAccountName, transfer.currencyCode)
    : posted && snapshotAccount(posted.accountId, posted.accountName, posted.currencyCode);
  const destination =
    transfer &&
    snapshotAccount(transfer.toAccountId, transfer.toAccountName, transfer.destinationCurrencyCode);
  const received =
    destination && source && source.currencyCode !== destination.currencyCode
      ? (transfer?.receivedAmountMinor ?? receipt.amountMinor)
      : undefined;
  const split: SplitDraft = {
    people:
      posted?.kind === 'EXPENSE'
        ? posted.shares.map(({ personId, name }) => ({ id: personId, name }))
        : [],
    amounts: Object.fromEntries(
      posted?.shares.map(({ personId, amountMinor }) => [personId, amountMinor]) ?? [],
    ),
  };
  return {
    source,
    destination,
    amount: receipt.amountMinor,
    received,
    date: dateFromEpochDay(receipt.date),
    note: receipt.note ?? '',
    tags:
      receipt.type === 'WRITE_OFF' ? undefined : receipt.tags.map(({ name }) => name).join(', '),
    categoryId: posted?.categoryId ?? undefined,
    person: posted?.personId ? { id: posted.personId, name: posted.personName ?? '' } : undefined,
    action: posted?.lendingKind ?? undefined,
    split,
    expense: details?.expense ? { row: details.expense, shares: details.shares } : null,
    payer: posted?.reimbursement?.personId,
    excluded: !!posted?.excludeFromReport,
    items: itemDrafts(posted?.lineItems ?? []),
  };
}

function HeaderAction({
  label,
  disabled,
  onPress,
}: {
  label: string;
  disabled: boolean;
  onPress: () => void;
}) {
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityState={{ disabled }}
      disabled={disabled}
      onPress={onPress}
      style={{
        minHeight: 44,
        justifyContent: 'center',
        paddingHorizontal: 8,
        opacity: disabled ? 0.45 : 1,
      }}
    >
      <Text style={{ color: c.accent, fontSize: 16 }}>{label}</Text>
    </Pressable>
  );
}

export function EditForm({
  receipt,
  deleting,
  onCancel,
  onDelete,
  onDirtyChange,
  saving,
  startSaving,
  onSaved,
}: {
  receipt: Receipt;
  deleting: boolean;
  onCancel: () => void;
  onDelete: () => void;
  onDirtyChange: (dirty: boolean) => void;
  saving: boolean;
  startSaving: TransitionStartFunction;
  onSaved: () => Promise<void>;
}) {
  const writeOff = receipt.type === 'WRITE_OFF' ? receipt : undefined;
  const transfer = receipt.type === 'TRANSFER' ? receipt : undefined;
  const posted = receipt.type !== 'TRANSFER' && receipt.type !== 'WRITE_OFF' ? receipt : undefined;
  const [initial] = useState(() => initialDraft(receipt));
  const [amount, setAmount] = useState<number | undefined>(initial.amount);
  const [received, setReceived] = useState(initial.received);
  const [source, setSource] = useState(initial.source);
  const [destination, setDestination] = useState(initial.destination);
  const [date, setDate] = useState(initial.date);
  const [note, setNote] = useState(initial.note);
  const [tags, setTags] = useState(initial.tags ?? '');
  const [categoryId, setCategoryId] = useState(initial.categoryId);
  const [person, setPerson] = useState<Person | undefined>(initial.person);
  const [action, setAction] = useState(initial.action);
  const [split, setSplit] = useState(initial.split);
  const [expense, setExpense] = useState(initial.expense);
  const [payer, setPayer] = useState(initial.payer);
  const [excluded, setExcluded] = useState(initial.excluded);
  const [items, setItems] = useState(initial.items);
  const [committed, setCommitted] = useState(false);
  const [error, setError] = useState('');
  const canLink = posted?.kind === 'INCOME' || posted?.kind === 'REIMBURSEMENT';
  let kind: keyof typeof kindNames = writeOff ? 'WRITE_OFF' : 'TRANSFER';
  if (canLink) kind = expense ? 'REIMBURSEMENT' : 'INCOME';
  else if (posted) kind = posted.kind;
  const earliestPayment = posted?.payments.reduce<number | undefined>(
    (earliest, payment) =>
      earliest === undefined ? payment.date : Math.min(earliest, payment.date),
    undefined,
  );
  const latestDate = earliestPayment === undefined ? undefined : dateFromEpochDay(earliestPayment);
  const earliestDate = expense ? dateFromEpochDay(expense.row.date) : undefined;
  let splitCurrency: string | undefined;
  if (posted?.kind === 'EXPENSE') {
    if (posted.shares.length || posted.payments.length) splitCurrency = posted.currencyCode;
    else if (split.people.length) splitCurrency = source?.currencyCode;
  }
  const currency = expense?.row.currencyCode ?? splitCurrency;
  let currencyReason: string | undefined;
  if (expense) currencyReason = `Accounts in ${expense.row.currencyCode} match the linked expense.`;
  else if (splitCurrency)
    currencyReason = `Currency stays ${splitCurrency} for a split or reimbursed expense.`;
  const inherited = !!expense?.row.excludeFromReport;
  const incoming =
    kind === 'INCOME' ||
    kind === 'REIMBURSEMENT' ||
    action === 'BORROW' ||
    action === 'RECEIVE_REPAYMENT';
  const cross = !!destination && destination.currencyCode !== source?.currencyCode;
  const locked = saving || committed || deleting;
  const day = epochDay(date);
  const paid = new Map<number, number>();
  for (const payment of posted?.payments ?? []) {
    if (payment.personId !== null)
      paid.set(payment.personId, (paid.get(payment.personId) ?? 0) + payment.amountMinor);
  }
  const dirty =
    amount !== initial.amount ||
    received !== initial.received ||
    source?.id !== initial.source?.id ||
    destination?.id !== initial.destination?.id ||
    day !== receipt.date ||
    note !== initial.note ||
    tags !== (initial.tags ?? '') ||
    categoryId !== initial.categoryId ||
    person?.id !== initial.person?.id ||
    action !== initial.action ||
    JSON.stringify(split) !== JSON.stringify(initial.split) ||
    expense?.row.id !== initial.expense?.row.id ||
    payer !== initial.payer ||
    excluded !== initial.excluded ||
    JSON.stringify(items) !== JSON.stringify(initial.items);
  useEffect(() => onDirtyChange(!committed && dirty), [committed, dirty, onDirtyChange]);

  const transferAmounts = useCallback((pay: number | undefined, receive?: number) => {
    setAmount(pay);
    setReceived(receive);
  }, []);
  const needsIncomeCategory =
    kind === 'INCOME' && (posted?.kind === 'REIMBURSEMENT' || initial.categoryId !== undefined);
  const canAddItems = kind === 'EXPENSE' || kind === 'INCOME';
  const supportsItems = canAddItems || initial.items.length > 0;
  let lineItems: ReturnType<typeof parseItems> = [];
  let validationError = '';
  try {
    if (tags !== initial.tags && tags.trim()) parseQuickAddTags(tags);
    if (supportsItems) {
      if (!canAddItems && items.some(({ id }) => id === undefined))
        throw new Error('Remove the new Line Items before saving.');
      lineItems = parseItems(items);
    }
  } catch (cause) {
    validationError = cause instanceof Error ? cause.message : String(cause);
  }
  const valid =
    !validationError &&
    !!amount &&
    day <= epochDay(new Date()) &&
    (!earliestDate || day >= epochDay(earliestDate)) &&
    (!latestDate || day <= epochDay(latestDate)) &&
    (!needsIncomeCategory || categoryId !== undefined) &&
    (kind !== 'REIMBURSEMENT' || payer !== undefined) &&
    (kind !== 'LENDING' || (!!person && !!action)) &&
    (!!writeOff || (!!source && (!currency || source.currencyCode === currency))) &&
    (!transfer || (!!destination && (!cross || !!received)));

  function selectExpense(link: LinkableExpense) {
    setExpense(link);
    setCategoryId(undefined);
    if (source && source.currencyCode !== link.row.currencyCode) setSource(undefined);
    if (day < link.row.date) setDate(dateFromEpochDay(link.row.date));
    if (link.row.id === expense?.row.id) return;
    const owing = link.shares.filter((share) => share.leftMinor > 0);
    if (!link.shares.length) setPayer(null);
    else setPayer(owing.length === 1 ? owing[0].personId : undefined);
  }

  function save() {
    if (saving || deleting || (!committed && (!valid || !amount))) return;
    setError('');
    startSaving(async () => {
      try {
        if (!committed && amount) {
          if (transfer && source && destination) {
            await saveTransferEdit(transfer, {
              amountMinor: amount,
              receivedAmountMinor: received,
              fromAccountId: source.id,
              toAccountId: destination.id,
              date: day,
              note,
              tagText: tags,
            });
          } else if (writeOff) {
            const saved = await writeWithOverpaidCreditCheck(
              (confirmOverpayment) =>
                saveLendingEntry({
                  id: writeOff.id,
                  original: writeOff,
                  personId: writeOff.personId,
                  kind: writeOff.kind,
                  currencyCode: writeOff.currencyCode,
                  amountMinor: amount,
                  date: day,
                  note,
                  confirmOverpayment,
                }),
              'Write off anyway',
            );
            if (!saved) return;
          } else if (posted && source) {
            const saved = await writeWithOverpaidCreditCheck(
              (confirmOverpayment) =>
                saveTransactionEdit(posted, note, excluded, tags, lineItems, amount, {
                  accountId: source.id,
                  date: day,
                  categoryId: categoryId ?? null,
                  ...(posted.kind === 'EXPENSE' && { shares: splitDraftShares(split) }),
                  ...(canLink && {
                    reimbursement: expense
                      ? { expenseId: expense.row.id, personId: payer ?? null }
                      : null,
                  }),
                  ...(posted.kind === 'LENDING' && { personId: person?.id, action }),
                  confirmOverpayment,
                }),
              'Save anyway',
              (id) => (id === person?.id ? person.name : (posted.personName ?? undefined)),
            );
            if (!saved) return;
          }
          setCommitted(true);
        }
        await onSaved();
      } catch (cause) {
        setError(String(cause));
      }
    });
  }

  const banner = committed
    ? error && `Saved, but could not reload the receipt. ${error}`
    : validationError || error;
  const AmountEntry = transfer ? TransferAmountInput : AmountInput;
  const kindName = kindNames[kind];
  const deleteLabel = transfer || writeOff ? kindName : 'transaction';
  const linkForPicker =
    expense?.row.id === initial.expense?.row.id && expense
      ? {
          ...expense,
          shares: expense.shares.map((share) => ({
            ...share,
            leftMinor:
              share.personId === initial.payer
                ? Math.max(0, share.amountMinor - share.paidMinor + receipt.amountMinor)
                : share.leftMinor,
          })),
        }
      : expense;
  return (
    <AmountEntry
      editingTransfer
      source={source}
      destination={destination}
      initialPaid={receipt.amountMinor}
      initialReceived={initial.received}
      initialAmount={formatLineItemAmount(receipt.amountMinor)}
      initiallyOpen={false}
      inlineValidation={false}
      currency={source?.currencyCode ?? receipt.currencyCode}
      disabled={locked}
      onChange={transfer ? transferAmounts : setAmount}
    >
      {({ input, keypad, dismiss, editing, validationError: amountError, ...actions }) => (
        <View style={{ flex: 1, backgroundColor: c.background }}>
          <Stack.Screen
            options={{
              title: `Edit ${kindName}`,
              headerTitleAlign: 'center',
              headerStyle: { backgroundColor: c.background },
              headerTintColor: c.text,
              gestureEnabled: false,
              headerLeft: () => (
                <HeaderAction label="Cancel" disabled={saving || deleting} onPress={onCancel} />
              ),
              headerRight: () => (
                <HeaderAction
                  label={committed ? 'Retry' : 'Save'}
                  disabled={saving || deleting || (!committed && (!valid || editing))}
                  onPress={() => {
                    if (committed || !editing) save();
                  }}
                />
              ),
            }}
          />
          {!!(banner || amountError) && (
            <View style={{ gap: 8, padding: 16, backgroundColor: c.surface }}>
              <Text selectable accessibilityRole="alert" style={{ color: c.warning }}>
                {banner || amountError}
              </Text>
              {committed && (
                <FormButton
                  label="Retry receipt"
                  variant="secondary"
                  disabled={saving}
                  onPress={() => save()}
                />
              )}
            </View>
          )}
          <ScrollView
            testID="transaction-edit-form"
            contentInsetAdjustmentBehavior="automatic"
            keyboardShouldPersistTaps="handled"
            onScrollBeginDrag={dismiss}
            contentContainerStyle={{ padding: 20, paddingBottom: 40, gap: 18 }}
          >
            {input}
            <View onTouchStart={dismiss} style={{ gap: 18 }}>
              {writeOff ? (
                <View
                  style={{
                    padding: 16,
                    gap: 8,
                    borderRadius: theme.radius.group,
                    backgroundColor: c.surface,
                  }}
                >
                  <Text style={{ color: c.text }}>
                    {writeOff.kind === 'WRITE_OFF_LENT'
                      ? `Wrote off what ${writeOff.personName} owes`
                      : `Wrote off what you owe ${writeOff.personName}`}
                  </Text>
                  <Hint>
                    {writeOff.kind === 'WRITE_OFF_LENT' ? 'LENT' : 'BORROWED'} ·{' '}
                    {writeOff.currencyCode} · No Account movement
                  </Hint>
                </View>
              ) : (
                <AccountBlock
                  account={{
                    id: source?.id,
                    label: `${incoming ? 'Into' : 'From'} ${source?.name ?? 'an account'}`,
                    onSelect: (account) => {
                      setSource(account);
                      if (account.id === destination?.id) setDestination(undefined);
                    },
                  }}
                  destination={
                    transfer
                      ? {
                          id: destination?.id,
                          label: `To ${destination?.name ?? 'another account'}`,
                          onSelect: setDestination,
                        }
                      : undefined
                  }
                  incoming={incoming}
                  currency={currency}
                  currencyReason={currencyReason}
                  disabled={locked}
                  onPreset={
                    'applyReceivedPreset' in actions ? actions.applyReceivedPreset : undefined
                  }
                />
              )}
              {kind === 'LENDING' && action && (
                <>
                  <PersonBlock
                    name={person?.name}
                    personId={person?.id}
                    currency={source?.currencyCode}
                    disabled={locked}
                    onSelect={setPerson}
                  />
                  <LendingActions
                    action={action}
                    incoming={incoming}
                    account={source}
                    disabled={locked}
                    onChange={setAction}
                  />
                </>
              )}
              {canLink && (
                <ExpenseLink
                  editing
                  expense={linkForPicker}
                  payer={payer}
                  amountMinor={amount ?? 0}
                  disabled={locked}
                  onSelectExpense={selectExpense}
                  onSelectPayer={setPayer}
                  onRemove={() => {
                    setExpense(null);
                    setPayer(undefined);
                  }}
                />
              )}
              {(kind === 'EXPENSE' || kind === 'INCOME') && (
                <CategoryBlock
                  kind={kind}
                  selectedId={categoryId}
                  selectedName={
                    categoryId === initial.categoryId ? posted?.categoryName : undefined
                  }
                  disabled={locked}
                  onSelect={setCategoryId}
                />
              )}
              {kind === 'EXPENSE' && (
                <SplitExpense
                  draft={split}
                  amount={amount ?? 0}
                  currency={source?.currencyCode}
                  disabled={locked}
                  onChange={setSplit}
                  paid={paid}
                />
              )}
              <DetailsBlock
                date={date}
                note={note}
                tags={tags}
                disabled={locked}
                minimumDate={earliestDate}
                maximumDate={latestDate}
                onDate={setDate}
                onNote={setNote}
                onTags={writeOff ? undefined : setTags}
              />
              {supportsItems && (
                <LineItemsBlock
                  items={items}
                  setItems={setItems}
                  disabled={locked}
                  initiallyOpen={initial.items.length > 0}
                  canAdd={canAddItems}
                />
              )}
              {(kind === 'EXPENSE' || kind === 'INCOME' || kind === 'REIMBURSEMENT') && (
                <ReportExclusion
                  excluded={excluded}
                  inherited={inherited}
                  disabled={locked}
                  onChange={setExcluded}
                />
              )}
              <FormButton
                label={deleting ? 'Deleting…' : `Delete ${deleteLabel}`}
                variant="danger"
                disabled={locked}
                onPress={onDelete}
              />
            </View>
          </ScrollView>
          {keypad}
        </View>
      )}
    </AmountEntry>
  );
}
