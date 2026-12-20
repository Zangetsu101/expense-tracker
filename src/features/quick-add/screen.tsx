import { useCallback, useEffect, useOptimistic, useRef, useState, useTransition } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import {
  categoriesQuery,
  peopleQuery,
  includeCreatedPerson,
  nextPersonId,
  usePrefetchCategoryEvidence,
  type CategoryScope,
} from '@/features/transaction-form/queries';
import { isInvestmentAccount } from '@/lib/account-kind';
import { accountsQuery } from '@/lib/account-queries';
import { ExpenseLink, type LinkableExpense } from '@/features/transaction-form/expense-link';
import {
  removeSplitPerson,
  SplitExpense,
  withPendingPerson,
  splitDraftShares,
  type SplitDraft,
} from '@/features/transaction-form/split-expense';
import { router, Stack, useLocalSearchParams } from 'expo-router';
import { useHeaderHeight, usePreventRemove } from 'expo-router/react-navigation';
import {
  AccessibilityInfo,
  Alert,
  KeyboardAvoidingView,
  Pressable,
  ScrollView,
  Text,
  View,
} from 'react-native';
import { dateFromEpochDay, epochDay } from '@/lib/database';
import { formatAmountMinor } from '@/lib/amount';
import { isDividendDestination } from '@/lib/dividends';
import { addQuickTransaction } from '@/lib/quick-add-tags';
import { emptyTagEntry, tagEntryText } from '@/lib/tag-entry';
import { lastDividendCategory } from '@/lib/investments';
import { addTransfer } from '@/lib/transfers';
import { createPerson, saveLendingEntry, type LendingKind, type Person } from '@/lib/lending';
import type { LendingTotal } from '@/lib/lending-totals';
import { TransferAmountInput } from '@/components/transfer-amount-input';
import { ControlledAmountInput, useAmountInputDraft } from '@/components/amount-input';
import { createKeypadPause, KeypadDeferredContext } from '@/components/amount-calculator';
import { AmountSuggestions } from './amount-suggestions.tsx';
import type { AmountSuggestion } from '@/lib/amount-suggestions';
import { Disclosure, FormButton, JoinedChoice } from '@/components/form-controls';
import { CategoryChoicesSkeleton, QuickSelectCategory } from '@/components/quick-select-category';
import { ChoicesSection } from '@/features/transaction-form/choices-section';
import {
  AccountField,
  AccountFieldSkeleton,
  AccountsSection,
  accountCurrencyReason,
  CategoryBlock,
  DateField,
  defaultReimbursementPayer,
  isIncomingMovement,
  Label,
  LendingActions,
  NoteField,
  ReportExclusion,
  TransferDestinationField,
  principalActions,
  repaymentActions,
} from '@/features/transaction-form/blocks';
import { TagsField, useFormScroll } from '@/features/transaction-form/tags-field';
import { PersonBlock } from '@/features/transaction-form/person-block';
import {
  AddLineItemButton,
  LineItemsBlock,
  parseItems,
  type ItemDraft,
} from '@/features/transaction-form/line-items';
import { parseRouteId } from '@/lib/account-selection';
import { theme } from '@/theme';

const keypadEntryDelay = 350;
const c = theme.colors;
type Mode = 'EXPENSE' | 'INCOME' | 'TRANSFER' | 'PERSON';
type PersonAction = Extract<LendingKind, 'LEND' | 'BORROW' | 'RECEIVE_REPAYMENT' | 'REPAY'>;
const modes = [
  { value: 'EXPENSE', label: 'Expense' },
  { value: 'INCOME', label: 'Income' },
  { value: 'TRANSFER', label: 'Transfer' },
  { value: 'PERSON', label: 'Person' },
] as const;
function CancelAction({ disabled = false }: { disabled?: boolean }) {
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel="Cancel"
      accessibilityState={{ disabled }}
      disabled={disabled}
      onPress={() => router.back()}
      style={{
        minHeight: 48,
        paddingHorizontal: 8,
        justifyContent: 'center',
        opacity: disabled ? 0.45 : 1,
      }}
    >
      <Text style={{ color: c.accent, fontSize: 16 }}>Cancel</Text>
    </Pressable>
  );
}

function confirmOverpayment(warnings: LendingTotal[]): Promise<boolean> {
  return new Promise((resolve) =>
    Alert.alert(
      'Overpayment warning',
      warnings
        .map(
          (warning) =>
            `${warning.currencyCode} · ${warning.direction === 'LENT' ? 'They owe you' : 'You owe them'}: overpaid credit ${(warning.overpaidMinor / 100).toFixed(2)}`,
        )
        .join('\n') +
        '\nSave anyway? Excess remains visible as credit, not an opposite obligation.',
      [
        { text: 'Cancel', style: 'cancel', onPress: () => resolve(false) },
        { text: 'Confirm', onPress: () => resolve(true) },
      ],
      { cancelable: false },
    ),
  );
}

export default function QuickAdd() {
  return (
    <View style={{ flex: 1, backgroundColor: c.background }}>
      <Stack.Screen
        options={{
          title: 'Add',
          headerTitleAlign: 'center',
          headerStyle: { backgroundColor: c.background },
          headerTintColor: c.text,
          headerLeft: () => <CancelAction />,
        }}
      />
      <QuickAddForm />
    </View>
  );
}

function QuickAddForm() {
  const client = useQueryClient();
  const accountsRead = useQuery({ ...accountsQuery(), enabled: false });
  const params = useLocalSearchParams<{
    accountId?: string;
    mode?: string;
    personId?: string;
    action?: string;
    currency?: string;
    toId?: string;
    amountMinor?: string;
    dividend?: string;
  }>();
  const initialAction = [...principalActions, ...repaymentActions].find(
    (option) => option.value === params.action,
  )?.value;
  const [mode, setMode] = useState<Mode>(() =>
    params.mode === 'PERSON' || params.mode === 'TRANSFER' ? params.mode : 'EXPENSE',
  );
  const [preset, setPreset] = useState(() => {
    const amount = Number(params.amountMinor);
    return Number.isSafeInteger(amount) && amount > 0 ? amount : undefined;
  });
  const amountDraft = useAmountInputDraft(
    preset === undefined ? '' : formatAmountMinor(preset),
    preset === undefined,
  );
  const [keypadPause] = useState(() => createKeypadPause(preset === undefined));
  const endKeypadPause = () => keypadPause.end();
  useEffect(() => {
    if (!keypadPause.get()) return;
    let active = true;
    const timer = setTimeout(() => keypadPause.end(), keypadEntryDelay);
    void AccessibilityInfo.isReduceMotionEnabled()
      .then((enabled) => {
        if (active && enabled) keypadPause.end();
      })
      .catch(() => {});
    return () => {
      active = false;
      clearTimeout(timer);
    };
  }, [keypadPause]);
  const categoryMode = mode === 'EXPENSE' || mode === 'INCOME' ? mode : undefined;
  const categoryRead = useQuery({ ...categoriesQuery(categoryMode ?? 'EXPENSE'), enabled: false });
  const peopleRead = useQuery({ ...peopleQuery(), enabled: false });
  const accounts = accountsRead.data ?? [];
  const categories = categoryRead.data ?? [];
  const people = peopleRead.data?.people ?? [];
  const headerHeight = useHeaderHeight();
  const [amountMinor, setAmountMinor] = useState<number | undefined>(preset);
  const [dividendSelected, setDividendSelected] = useState(params.dividend === '1');
  const [dividendAmount, setDividendAmount] = useState<number>();
  const [dividendCategory, setDividendCategory] = useState<number | null>();
  const dividendDraft = useAmountInputDraft('', false);
  const [receivedAmountMinor, setReceivedAmountMinor] = useState<number>();
  const onTransferAmounts = useCallback((paid: number | undefined, received?: number) => {
    setAmountMinor(paid);
    setReceivedAmountMinor(received);
  }, []);
  const [accountId, setAccountId] = useState(() => parseRouteId(params.accountId));
  const [accountChosen, setAccountChosen] = useState(false);
  const [toId, setToId] = useState<number | undefined>(
    () => parseRouteId(params.toId) ?? undefined,
  );
  const [categoryIds, setCategoryIds] = useState<{
    EXPENSE?: number;
    INCOME?: number;
  }>({});
  const routePersonId = parseRouteId(params.personId);
  const [personId, setPersonId] = useState(routePersonId);
  const [personSearch, setPersonSearch] = useState('');
  const [action, setAction] = useState<PersonAction>(() => initialAction ?? 'LEND');
  const [split, setSplit] = useState<SplitDraft>({ people: [], amounts: {} });
  const [linked, setLinked] = useState<LinkableExpense | null>(null);
  const [payer, setPayer] = useState<number | null>();
  const reimbursement = mode === 'INCOME' ? linked : null;
  const [note, setNote] = useState('');
  const [tags, setTags] = useState(emptyTagEntry);
  const tagText = tagEntryText(tags);
  const [items, setItems] = useState<ItemDraft[]>([]);
  const [excluded, setExcluded] = useState(false);
  const [moreOptions, setMoreOptions] = useState(false);
  const [date, setDate] = useState(() => new Date());
  const [saving, startSave] = useTransition();
  const [saved, setSaved] = useState(false);
  const [creatingPerson, startCreatingPerson] = useTransition();
  const [shownPeople, showPendingPerson] = useOptimistic(people, withPendingPerson);
  const writePending = saving || creatingPerson;
  const [error, setError] = useState('');
  // Block a second write before React shows the pending state.
  const writeInFlight = useRef(false);
  const formScroll = useFormScroll();
  usePreventRemove(writePending, () => {});
  useEffect(() => {
    if (saved && !writePending) router.back();
  }, [saved, writePending]);
  const currency =
    mode === 'PERSON' && action === initialAction && personId === routePersonId
      ? params.currency
      : undefined;
  const selectedAccount = accounts.find(
    (item) => item.id === accountId && (mode === 'TRANSFER' || !isInvestmentAccount(item)),
  );
  const splitCurrency =
    mode === 'EXPENSE' && split.people.length ? selectedAccount?.currencyCode : undefined;
  const accountCurrency = reimbursement?.row.currencyCode ?? splitCurrency ?? currency;
  const account =
    !accountCurrency || selectedAccount?.currencyCode === accountCurrency
      ? selectedAccount
      : undefined;
  const currencyReason = accountCurrencyReason({
    expenseCurrency: reimbursement?.row.currencyCode,
    splitCurrency,
  });
  const person = shownPeople.find((item) => item.id === personId);
  const categoryScope: CategoryScope | undefined =
    categoryMode && account && !reimbursement
      ? { type: categoryMode, account, day: epochDay(date) }
      : undefined;
  usePrefetchCategoryEvidence(categoryScope);
  const destinations = accounts.filter((item) => item.id !== accountId);
  const incoming = isIncomingMovement(mode, action);
  const accountLabel = `${incoming ? 'Into' : 'From'} ${account?.name ?? 'an account'}`;
  const destination = destinations.find((item) => item.id === toId);
  const canPayDividend =
    mode === 'TRANSFER' &&
    !!account &&
    isInvestmentAccount(account) &&
    !!destination &&
    isDividendDestination(destination);
  const dividend = canPayDividend && dividendSelected;
  const dividendCategories = useQuery({ ...categoriesQuery('INCOME'), enabled: false });
  const lastCategory = useQuery({
    queryKey: ['last-dividend-category'],
    queryFn: lastDividendCategory,
    enabled: dividend && dividendCategory === undefined,
  });
  const selectedDividendCategory =
    dividendCategory === undefined ? lastCategory.data?.categoryId : dividendCategory;
  const dividendCategoryId = dividendCategories.data?.some(
    ({ id }) => id === selectedDividendCategory,
  )
    ? (selectedDividendCategory ?? null)
    : null;
  const saveAmount = dividend ? dividendAmount : amountMinor;
  const destinationLabel = `To ${destination?.name ?? 'another account'}`;
  const cross =
    !dividend &&
    mode === 'TRANSFER' &&
    destination &&
    destination.currencyCode !== account?.currencyCode;
  const validAmount =
    saveAmount !== undefined && saveAmount > 0 && (!cross || receivedAmountMinor !== undefined);
  let selectionReady = false;
  let saveLabel: string;
  switch (mode) {
    case 'TRANSFER':
      selectionReady =
        !!destination &&
        (!dividend ||
          dividendCategory !== undefined ||
          (!lastCategory.isPending && !dividendCategories.isPending));
      saveLabel = dividend ? 'Save dividend' : 'Save transfer';
      break;
    case 'PERSON':
      selectionReady = !!person;
      saveLabel = {
        LEND: 'Save lending',
        BORROW: 'Save borrowing',
        RECEIVE_REPAYMENT: 'Save repayment received',
        REPAY: 'Save repayment made',
      }[action];
      break;
    case 'INCOME':
    case 'EXPENSE':
      selectionReady = reimbursement
        ? payer !== undefined
        : categories.some((item) => item.id === categoryIds[mode]);
      saveLabel = mode === 'EXPENSE' ? 'Save expense' : 'Save income';
      if (reimbursement) saveLabel = 'Save reimbursement';
      break;
  }
  const canSave = validAmount && !!account && selectionReady && !creatingPerson && !saved;

  function addPerson(name: string, target: 'PERSON' | 'SPLIT') {
    const trimmed = name.trim();
    if (!trimmed || writeInFlight.current) return;
    writeInFlight.current = true;
    setError('');
    const person: Person = { id: nextPersonId(people), name: trimmed };
    if (target === 'PERSON') {
      setPersonId(person.id);
    } else {
      setSplit((current) => ({ ...current, people: [...current.people, person] }));
    }
    startCreatingPerson(async () => {
      showPendingPerson(person);
      try {
        includeCreatedPerson(client, await createPerson(person.name, person.id));
      } catch (cause) {
        setPersonId((current) => (current === person.id ? undefined : current));
        setSplit((current) => removeSplitPerson(current, person.id));
        setError(String(cause));
      } finally {
        writeInFlight.current = false;
      }
    });
  }

  function selectPayer(id: number | null | undefined, left?: number) {
    setPayer(id);
    if (left === undefined) return;
    amountDraft.reset(formatAmountMinor(left), false);
    setAmountMinor(left || undefined);
  }

  function selectExpense(expense: LinkableExpense) {
    setLinked(expense);
    setDate((current) =>
      epochDay(current) < expense.row.date ? dateFromEpochDay(expense.row.date) : current,
    );
    if (account && account.currencyCode !== expense.row.currencyCode) setAccountId(undefined);
    const { payer: defaultPayer, leftMinor } = defaultReimbursementPayer(expense.shares);
    selectPayer(defaultPayer, leftMinor);
    setError('');
  }

  function fillSuggestion({ amountMinor, categoryId, note, accountId }: AmountSuggestion) {
    setAccountId(accountId);
    amountDraft.reset(formatAmountMinor(amountMinor), false);
    setAmountMinor(amountMinor);
    if (categoryMode) setCategoryIds((ids) => ({ ...ids, [categoryMode]: categoryId }));
    if (note) setNote(note);
  }

  function save() {
    if (writeInFlight.current || !canSave || !account || saveAmount === undefined) return;
    writeInFlight.current = true;
    setError('');
    startSave(async () => {
      try {
        if (!Number.isFinite(date.getTime()) || epochDay(date) > epochDay(new Date()))
          throw new Error('Choose today or a past date.');
        const amountMinor = saveAmount;
        if (dividend && destination) {
          await addQuickTransaction(
            {
              type: 'INCOME',
              accountId: destination.id,
              investmentAccountId: account.id,
              amountMinor,
              categoryId: dividendCategoryId,
              date,
              note: note.trim() || null,
            },
            tagText,
          );
        } else if (mode === 'TRANSFER') {
          await addTransfer({
            amountMinor,
            receivedAmountMinor,
            fromAccountId: account.id,
            toAccountId: toId!,
            note,
            date,
            tagText,
          });
        } else if (mode === 'PERSON') {
          const draft = {
            personId: person!.id,
            kind: action,
            amountMinor,
            accountId: account.id,
            date: epochDay(date),
            note,
            tagText,
          };
          const result = await saveLendingEntry(draft);
          if (result.status === 'confirmation_required') {
            if (!(await confirmOverpayment(result.warnings))) return;
            await saveLendingEntry({ ...draft, confirmOverpayment: true });
          }
        } else {
          await addQuickTransaction(
            {
              type: mode,
              amountMinor,
              accountId: account.id,
              categoryId: reimbursement ? null : categoryIds[mode]!,
              ...(reimbursement && {
                reimbursement: { expenseId: reimbursement.row.id, personId: payer ?? null },
              }),
              ...(mode === 'EXPENSE' &&
                split.people.length > 0 && {
                  shares: splitDraftShares(split),
                }),
              ...(excluded && { excludeFromReport: true }),
              ...(!reimbursement && items.length > 0 && { lineItems: parseItems(items) }),
              date,
              note: note.trim() || null,
            },
            tagText,
          );
        }
        setSaved(true);
      } catch (cause) {
        setError(String(cause));
      } finally {
        writeInFlight.current = false;
      }
    });
  }

  const transferAmount = mode === 'TRANSFER' && !dividend;
  const AmountEntry = transferAmount ? TransferAmountInput : ControlledAmountInput;
  const changeSingleAmount = dividend ? setDividendAmount : setAmountMinor;
  return (
    <KeypadDeferredContext value={keypadPause}>
      <AmountEntry
        source={account}
        destination={destination}
        initialReceived={preset}
        initialPaid={preset === undefined ? amountMinor : undefined}
        key={dividend ? 'dividend' : 'entry'}
        draft={dividend ? dividendDraft : amountDraft}
        currency={dividend ? destination.currencyCode : account?.currencyCode}
        onRequestKeypad={endKeypadPause}
        disabled={saving}
        onChange={transferAmount ? onTransferAmounts : changeSingleAmount}
      >
        {({
          input,
          validationAlert,
          keypad,
          dismiss: dismissCalculator,
          editing,
          ...amountActions
        }) => (
          <KeyboardAvoidingView
            style={{ flex: 1 }}
            behavior={process.env.EXPO_OS === 'ios' ? 'padding' : 'height'}
            keyboardVerticalOffset={headerHeight}
          >
            <Stack.Screen
              options={{
                headerLeft: () => <CancelAction disabled={writePending} />,
                gestureEnabled: !writePending,
              }}
            />
            <ScrollView
              ref={formScroll.ref}
              onLayout={formScroll.onLayout}
              testID="quick-add-form"
              style={{ flex: 1 }}
              contentInsetAdjustmentBehavior="automatic"
              keyboardShouldPersistTaps="handled"
              onScrollBeginDrag={() => {
                dismissCalculator();
                endKeypadPause();
              }}
              contentContainerStyle={{ padding: 22, gap: 18, paddingBottom: 48 }}
            >
              {input}
              {validationAlert}
              <View
                style={{ gap: 18 }}
                onTouchStart={() => {
                  dismissCalculator();
                  endKeypadPause();
                }}
              >
                <JoinedChoice
                  key="mode"
                  value={mode}
                  options={modes}
                  disabled={saving}
                  onChange={(value) => {
                    if (mode === 'TRANSFER' && value !== 'TRANSFER') {
                      amountDraft.reset(
                        amountMinor === undefined ? '' : formatAmountMinor(amountMinor),
                        amountMinor === undefined,
                      );
                      setPreset(undefined);
                    }
                    if (mode !== value) endKeypadPause();
                    setMode(value);
                    setMoreOptions(false);
                    setDividendSelected(false);
                    setError('');
                  }}
                />
                <AccountsSection
                  pending={
                    <>
                      <AccountFieldSkeleton label={accountLabel} />
                      {mode === 'TRANSFER' && <AccountFieldSkeleton label={destinationLabel} />}
                    </>
                  }
                >
                  {(readyAccounts) => (
                    <>
                      <AccountField
                        accounts={
                          mode === 'TRANSFER'
                            ? readyAccounts
                            : readyAccounts.filter((item) => !isInvestmentAccount(item))
                        }
                        selectedId={accountId}
                        label={accountLabel}
                        incoming={incoming}
                        currency={accountCurrency}
                        currencyReason={currencyReason}
                        disabled={saving}
                        onSelect={({ id }) => {
                          setAccountId(id);
                          setAccountChosen(true);
                          setDividendSelected(false);
                          setToId((current) => (current !== id ? current : undefined));
                          setError('');
                        }}
                      />
                      {mode === 'TRANSFER' && (
                        <TransferDestinationField
                          accounts={readyAccounts}
                          sourceId={accountId}
                          selectedId={toId}
                          label={destinationLabel}
                          disabled={saving}
                          onSelect={(selected) => {
                            setToId(selected.id);
                            if (!isDividendDestination(selected)) setDividendSelected(false);
                          }}
                          onPreset={
                            'applyReceivedPreset' in amountActions
                              ? amountActions.applyReceivedPreset
                              : undefined
                          }
                        />
                      )}
                    </>
                  )}
                </AccountsSection>
                {canPayDividend && (
                  <JoinedChoice
                    value={dividend ? 'DIVIDEND' : 'CAPITAL'}
                    options={[
                      { value: 'CAPITAL', label: 'Capital withdrawal' },
                      { value: 'DIVIDEND', label: 'Dividend payout' },
                    ]}
                    onChange={(value) => setDividendSelected(value === 'DIVIDEND')}
                    disabled={saving}
                  />
                )}
                {dividend && (
                  <View style={{ gap: 8 }}>
                    <Label>Income category · optional</Label>
                    <ChoicesSection
                      options={categoriesQuery('INCOME')}
                      label="income categories"
                      pending={<CategoryChoicesSkeleton />}
                    >
                      {(categoryChoices) => (
                        <>
                          <QuickSelectCategory
                            categories={categoryChoices}
                            selectedId={dividendCategoryId ?? undefined}
                            onSelect={setDividendCategory}
                            disabled={saving}
                          />
                          <JoinedChoice
                            value={dividendCategoryId === null ? 'NONE' : ''}
                            options={[{ value: 'NONE', label: 'No category' }]}
                            disabled={saving}
                            onChange={() => setDividendCategory(null)}
                          />
                        </>
                      )}
                    </ChoicesSection>
                  </View>
                )}
                {mode === 'PERSON' && (
                  <>
                    <PersonBlock
                      name={person?.name}
                      personId={personId}
                      people={shownPeople}
                      query={personSearch}
                      onQuery={setPersonSearch}
                      currency={account?.currencyCode}
                      disabled={saving}
                      writePending={writePending}
                      onSelect={({ id }) => setPersonId(id)}
                      onAddPerson={(name) => addPerson(name, 'PERSON')}
                    />
                    <LendingActions
                      action={action}
                      incoming={incoming}
                      account={account}
                      disabled={saving}
                      onChange={setAction}
                    />
                  </>
                )}
                {mode === 'INCOME' && (
                  <ExpenseLink
                    key="expense-link"
                    expense={reimbursement}
                    payer={payer}
                    amountMinor={amountMinor ?? 0}
                    disabled={saving}
                    onSelectExpense={selectExpense}
                    onSelectPayer={selectPayer}
                    onRemove={() => {
                      setLinked(null);
                      setPayer(undefined);
                      setError('');
                    }}
                  />
                )}
                {categoryMode && !reimbursement && (
                  <CategoryBlock
                    kind={categoryMode}
                    scope={categoryScope}
                    amountMinor={amountMinor}
                    selectedId={categoryIds[categoryMode]}
                    disabled={saving}
                    onSelect={(id) => setCategoryIds((ids) => ({ ...ids, [categoryMode]: id }))}
                  />
                )}
                {mode === 'EXPENSE' && (
                  <SplitExpense
                    key="split"
                    draft={split}
                    amount={amountMinor ?? 0}
                    currency={account?.currencyCode}
                    disabled={saving}
                    people={shownPeople}
                    onChange={setSplit}
                    onAddPerson={(name) => addPerson(name, 'SPLIT')}
                  />
                )}
                <DateField
                  date={date}
                  disabled={saving}
                  minimumDate={reimbursement ? dateFromEpochDay(reimbursement.row.date) : undefined}
                  onChange={setDate}
                />
                <NoteField value={note} disabled={saving} onChange={setNote} />
                <TagsField value={tags} disabled={saving} form={formScroll} onChange={setTags} />
                {categoryMode && (
                  <View style={{ gap: 12 }}>
                    <Disclosure
                      label="More options"
                      expanded={moreOptions}
                      disabled={saving}
                      onPress={() => setMoreOptions(!moreOptions)}
                    />
                    {moreOptions && (
                      <>
                        {!reimbursement && (
                          <LineItemsBlock items={items} setItems={setItems} disabled={saving}>
                            <AddLineItemButton disabled={saving} setItems={setItems} />
                          </LineItemsBlock>
                        )}
                        <ReportExclusion
                          excluded={excluded}
                          inherited={!!reimbursement?.row.excludeFromReport}
                          disabled={saving}
                          onChange={setExcluded}
                        />
                      </>
                    )}
                  </View>
                )}
                {!!error && (
                  <Text
                    key="error"
                    selectable
                    accessibilityRole="alert"
                    style={{ color: c.warning }}
                  >
                    {error}
                  </Text>
                )}
                <FormButton
                  key="save"
                  label={saveLabel}
                  loading={saving}
                  disabled={writePending || !canSave || editing}
                  onPress={() => {
                    if (!editing) void save();
                  }}
                />
              </View>
            </ScrollView>
            {/*
            The row does not suspend on the Categories. When the Accounts, the Categories and
            this row suspend together on thrown promises, React 19.3 can retry them without end:
            https://github.com/react/react/issues/37556
            Remove this check when React fixes that issue.
          */}
            {categoryScope && categoryRead.data && (
              <AmountSuggestions
                scope={categoryScope}
                categories={categoryRead.data}
                accounts={accounts.filter((item) => !isInvestmentAccount(item))}
                accountChosen={accountChosen}
                keypadText={amountDraft.entry.amount}
                open={editing && !saving}
                onSelect={fillSuggestion}
              />
            )}
            {keypad}
          </KeyboardAvoidingView>
        )}
      </AmountEntry>
    </KeypadDeferredContext>
  );
}
