import {
  useCallback,
  useEffect,
  useRef,
  useState,
  type ComponentRef,
  type TransitionStartFunction,
} from 'react';
import { Stack } from 'expo-router';
import { Pressable, ScrollView, Text, View } from 'react-native';
import { AmountInput } from '@/components/amount-input';
import { TransferAmountInput } from '@/components/transfer-amount-input';
import { FormButton } from '@/components/form-controls';
import type { ActiveAccount } from '@/lib/account-archive';
import { isInvestmentAccount } from '@/lib/account-kind';
import { dateFromEpochDay, epochDay } from '@/lib/database';
import { formatLineItemAmount } from '@/lib/line-item-amount';
import type { Person } from '@/lib/lending';
import { isDividendDestination } from '@/lib/dividends';
import { parseQuickAddTags } from '@/lib/tag-store';
import { tagEntryOf, tagEntryText } from '@/lib/tag-entry';
import {
  AccountField,
  AccountFieldSkeleton,
  AccountsSection,
  accountCurrencyReason,
  CategoryBlock,
  DateField,
  defaultReimbursementPayer,
  Hint,
  isIncomingMovement,
  LendingActions,
  NoteField,
  ReportExclusion,
  TransferDestinationField,
} from '@/features/transaction-form/blocks';
import { TagsField } from '@/features/transaction-form/tags-field';
import { ExpenseLink, type LinkableExpense } from '@/features/transaction-form/expense-link';
import {
  AddLineItemButton,
  LineItemsBlock,
  parseItems,
} from '@/features/transaction-form/line-items';
import { PersonBlock } from '@/features/transaction-form/person-block';
import { SplitExpense } from '@/features/transaction-form/split-expense';
import { theme } from '@/theme';
import { commitEditDraft, editKindNames, initialEditDraft, type EditKind } from './edit-submit';
import type { EditableReceipt } from './queries';

const c = theme.colors;

/** The Accounts that the source field offers. A Dividend needs a Dividend destination. */
function sourceAccounts(accounts: ActiveAccount[], transfer: boolean, isDividend: boolean) {
  if (transfer) return accounts;
  if (isDividend) return accounts.filter(isDividendDestination);
  return accounts.filter((item) => !isInvestmentAccount(item));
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
      hitSlop={8}
      onPress={onPress}
      style={{
        minWidth: 48,
        minHeight: 48,
        alignItems: 'center',
        justifyContent: 'center',
        paddingHorizontal: 12,
        opacity: disabled ? 0.45 : 1,
      }}
    >
      <Text style={{ color: c.accent, fontSize: 16 }}>{label}</Text>
    </Pressable>
  );
}

function WriteOffContext({
  kind,
  personName,
  currencyCode,
}: {
  kind: 'WRITE_OFF_LENT' | 'WRITE_OFF_BORROWED';
  personName: string;
  currencyCode: string;
}) {
  return (
    <View
      style={{
        padding: 16,
        gap: 8,
        borderRadius: theme.radius.group,
        backgroundColor: c.surface,
      }}
    >
      <Text style={{ color: c.text }}>
        {kind === 'WRITE_OFF_LENT'
          ? `Wrote off what ${personName} owes`
          : `Wrote off what you owe ${personName}`}
      </Text>
      <Hint>
        {kind === 'WRITE_OFF_LENT' ? 'LENT' : 'BORROWED'} · {currencyCode} · No Account movement
      </Hint>
    </View>
  );
}

export function EditForm({
  receipt,
  onCancel,
  onDirtyChange,
  saving,
  startSaving,
  onSaved,
}: {
  receipt: EditableReceipt;
  onCancel: () => void;
  onDirtyChange: (dirty: boolean) => void;
  saving: boolean;
  startSaving: TransitionStartFunction;
  onSaved: () => Promise<void>;
}) {
  const writeOff = receipt.type === 'WRITE_OFF' ? receipt : undefined;
  const transfer = receipt.type === 'TRANSFER' ? receipt : undefined;
  const editable =
    receipt.type !== 'TRANSFER' && receipt.type !== 'WRITE_OFF' ? receipt : undefined;
  const [initial] = useState(() => initialEditDraft(receipt));
  const [amount, setAmount] = useState<number | undefined>(initial.amount);
  const [received, setReceived] = useState(initial.received);
  const [source, setSource] = useState(initial.source);
  const [destination, setDestination] = useState(initial.destination);
  const [date, setDate] = useState(initial.date);
  const [note, setNote] = useState(initial.note);
  const [tags, setTags] = useState(() => tagEntryOf(initial.tags ?? ''));
  const tagText = tagEntryText(tags);
  const [categoryId, setCategoryId] = useState(initial.categoryId);
  const [person, setPerson] = useState<Person | undefined>(initial.person);
  const [personSearch, setPersonSearch] = useState('');
  const [action, setAction] = useState(initial.action);
  const [split, setSplit] = useState(initial.split);
  const [expense, setExpense] = useState(initial.expense);
  const [payer, setPayer] = useState(initial.payer);
  const [excluded, setExcluded] = useState(initial.excluded);
  const [items, setItems] = useState(initial.items);
  const [committed, setCommitted] = useState(false);
  const formScroll = useRef<ComponentRef<typeof ScrollView>>(null);
  const [error, setError] = useState('');

  const isDividend = !!editable?.dividendInvestmentName;
  const canLink =
    !isDividend && (editable?.kind === 'INCOME' || editable?.kind === 'REIMBURSEMENT');
  let kind: EditKind = writeOff ? 'WRITE_OFF' : 'TRANSFER';
  if (canLink) kind = expense ? 'REIMBURSEMENT' : 'INCOME';
  else if (editable) kind = editable.kind;

  const earliestPayment = editable?.payments.reduce<number | undefined>(
    (earliest, payment) =>
      earliest === undefined ? payment.date : Math.min(earliest, payment.date),
    undefined,
  );
  const latestDate = earliestPayment === undefined ? undefined : dateFromEpochDay(earliestPayment);
  const earliestDate = expense ? dateFromEpochDay(expense.row.date) : undefined;
  const hasSavedSplit = !!(editable?.shares.length || editable?.payments.length);
  let splitCurrency: string | undefined;
  if (editable?.kind === 'EXPENSE') {
    if (hasSavedSplit) splitCurrency = editable.currencyCode;
    else if (split.people.length) splitCurrency = source?.currencyCode;
  }
  const currency = expense?.row.currencyCode ?? splitCurrency;
  const currencyReason = accountCurrencyReason({
    expenseCurrency: expense?.row.currencyCode,
    splitCurrency,
    hasSavedSplit,
  });
  const inherited = !!expense?.row.excludeFromReport;
  const incoming = isIncomingMovement(kind, action);
  const cross = !!destination && destination.currencyCode !== source?.currencyCode;
  const locked = saving || committed;
  const day = epochDay(date);
  const paid = new Map<number, number>();
  for (const payment of editable?.payments ?? []) {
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
    tagText !== (initial.tags ?? '') ||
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
    kind === 'INCOME' &&
    !isDividend &&
    (editable?.kind === 'REIMBURSEMENT' || initial.categoryId !== undefined);
  const canAddItems = kind === 'EXPENSE' || kind === 'INCOME';
  const supportsItems = canAddItems || initial.items.length > 0;
  let lineItems: ReturnType<typeof parseItems> = [];
  let validationError = '';
  try {
    if (tagText !== initial.tags && tagText) parseQuickAddTags(tagText);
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
    setPayer(defaultReimbursementPayer(link.shares).payer);
  }

  function save() {
    if (saving || (!committed && (!valid || !amount))) return;
    setError('');
    startSaving(async () => {
      let didCommit = committed;
      try {
        if (!didCommit && amount) {
          const saved = await commitEditDraft(receipt, {
            amount,
            received,
            source,
            destination,
            day,
            note,
            tags: tagText,
            categoryId,
            person,
            action,
            split,
            expense,
            payer,
            excluded,
            lineItems,
          });
          if (!saved) return;
          didCommit = true;
        }
        await onSaved();
      } catch (cause) {
        if (didCommit) setCommitted(true);
        setError(String(cause));
      }
    });
  }

  const banner = committed
    ? error && `Saved, but could not reload the receipt. ${error}`
    : validationError || error;
  const AmountEntry = transfer ? TransferAmountInput : AmountInput;
  const kindName = editKindNames[kind];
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
                <HeaderAction label="Cancel" disabled={saving} onPress={onCancel} />
              ),
              headerRight: () => (
                <HeaderAction
                  label={committed ? 'Retry' : 'Save'}
                  disabled={saving || (!committed && (!valid || editing))}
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
            ref={formScroll}
            contentInsetAdjustmentBehavior="automatic"
            keyboardShouldPersistTaps="handled"
            onScrollBeginDrag={dismiss}
            contentContainerStyle={{ padding: 20, paddingBottom: 40, gap: 18 }}
          >
            {input}
            <View onTouchStart={dismiss} style={{ gap: 18 }}>
              {writeOff ? (
                <WriteOffContext
                  kind={writeOff.kind}
                  personName={writeOff.personName}
                  currencyCode={writeOff.currencyCode}
                />
              ) : (
                <AccountsSection
                  pending={
                    <>
                      <AccountFieldSkeleton
                        label={`${incoming ? 'Into' : 'From'} ${source?.name ?? 'an account'}`}
                      />
                      {transfer && (
                        <AccountFieldSkeleton
                          label={`To ${destination?.name ?? 'another account'}`}
                        />
                      )}
                    </>
                  }
                >
                  {(readyAccounts) => (
                    <>
                      <AccountField
                        accounts={sourceAccounts(readyAccounts, !!transfer, isDividend)}
                        selectedId={source?.id}
                        label={`${incoming ? 'Into' : 'From'} ${source?.name ?? 'an account'}`}
                        incoming={incoming}
                        currency={currency}
                        currencyReason={currencyReason}
                        disabled={locked}
                        onSelect={(account) => {
                          setSource(account);
                          if (account.id === destination?.id) setDestination(undefined);
                        }}
                      />
                      {transfer && (
                        <TransferDestinationField
                          accounts={readyAccounts}
                          sourceId={source?.id}
                          selectedId={destination?.id}
                          label={`To ${destination?.name ?? 'another account'}`}
                          disabled={locked}
                          onSelect={setDestination}
                          onPreset={
                            'applyReceivedPreset' in actions
                              ? actions.applyReceivedPreset
                              : undefined
                          }
                        />
                      )}
                    </>
                  )}
                </AccountsSection>
              )}
              {kind === 'LENDING' && action && (
                <>
                  <PersonBlock
                    name={person?.name}
                    personId={person?.id}
                    query={personSearch}
                    onQuery={setPersonSearch}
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
                  removeLabel="Remove link (convert to Income)"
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
                    categoryId === initial.categoryId ? editable?.categoryName : undefined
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
              <DateField
                date={date}
                disabled={locked}
                minimumDate={earliestDate}
                maximumDate={latestDate}
                onChange={setDate}
              />
              <NoteField value={note} disabled={locked} onChange={setNote} />
              {!writeOff && (
                <TagsField
                  value={tags}
                  disabled={locked}
                  scrollRef={formScroll}
                  onChange={setTags}
                />
              )}
              {supportsItems && (
                <LineItemsBlock
                  items={items}
                  setItems={setItems}
                  disabled={locked}
                  initiallyOpen={initial.items.length > 0}
                >
                  {canAddItems && <AddLineItemButton disabled={locked} setItems={setItems} />}
                </LineItemsBlock>
              )}
              {(kind === 'EXPENSE' || kind === 'INCOME' || kind === 'REIMBURSEMENT') && (
                <ReportExclusion
                  excluded={excluded}
                  inherited={inherited}
                  disabled={locked}
                  onChange={setExcluded}
                />
              )}
            </View>
          </ScrollView>
          {keypad}
        </View>
      )}
    </AmountEntry>
  );
}
