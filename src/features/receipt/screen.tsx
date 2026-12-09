import {
  useCallback,
  useEffect,
  useEffectEvent,
  useRef,
  useState,
  useTransition,
  type ReactNode,
  type TransitionStartFunction,
} from 'react';
import { useQueryClient, useSuspenseQuery } from '@tanstack/react-query';
import { Stack, useLocalSearchParams } from 'expo-router';
import { useHeaderHeight, useNavigation, usePreventRemove } from 'expo-router/react-navigation';
import {
  Alert,
  BackHandler,
  KeyboardAvoidingView,
  Pressable,
  ScrollView,
  Text,
  View,
} from 'react-native';
import { TransactionReceipt, TransferReceipt } from '@/components/transaction-receipt';
import { ExpenseReimbursementPanels, ReimbursedExpense } from '@/components/reimbursement-receipt';
import { EditForm } from './edit-form';
import { editKindNames } from './edit-submit';
import { deleteLendingEntry } from '@/lib/lending';
import { writeWithOverpaidCreditCheck } from '@/features/lending/view';
import { parseOpeningBalance } from '@/lib/accounts';
import { saveValuationEdit } from '@/lib/investments';
import { formatEpochDay, formatSignedMoney } from '@/lib/transaction-format';
import { FormButton, FormInput } from '@/components/form-controls';
import { deleteTransaction } from '@/lib/transaction-delete';
import type { EditableTransfer } from '@/lib/transfers';
import { theme } from '@/theme';
import {
  receiptQuery,
  writeOffReceiptQuery,
  type Receipt,
  type ValuationReceipt,
} from './queries.ts';
import { QueryBoundary } from '@/components/query-error-boundary';
import { NotFound, ReceiptError, ReceiptRefreshAlert, ReceiptSkeleton } from './view.tsx';

function PostedTransactionReceipt({
  transaction,
  children,
}: {
  transaction: Exclude<Receipt, EditableTransfer | ValuationReceipt>;
  children: ReactNode;
}) {
  const writeOff = transaction.type === 'WRITE_OFF';
  const reimbursement = writeOff ? undefined : transaction.reimbursementDetails;
  const reimbursedExpense = reimbursement?.expense;
  const showEmptyDetails = !writeOff && !transaction.lendingKind && !reimbursedExpense;

  return (
    <TransactionReceipt>
      <TransactionReceipt.Summary transaction={transaction} reimbursement={reimbursement} />
      {!writeOff && transaction.dividendInvestmentName && (
        <Text style={{ color: theme.colors.accent }}>
          Dividend from {transaction.dividendInvestmentName}
        </Text>
      )}
      {reimbursedExpense && <ReimbursedExpense expense={reimbursedExpense} />}
      {transaction.type === 'EXPENSE' && reimbursement && (
        <ExpenseReimbursementPanels
          details={reimbursement}
          amount={transaction.amountMinor}
          currency={transaction.currencyCode}
        />
      )}
      {!reimbursedExpense && !!transaction.personId && !!transaction.personName && (
        <TransactionReceipt.Person id={transaction.personId} name={transaction.personName} />
      )}
      <TransactionReceipt.Note note={transaction.note} />
      {!writeOff && (
        <>
          {(showEmptyDetails || !!transaction.tags.length) && (
            <TransactionReceipt.Tags tags={transaction.tags} />
          )}
          {(showEmptyDetails || !!transaction.lineItems.length) && (
            <TransactionReceipt.Items row={transaction} />
          )}
          <TransactionReceipt.Reports
            transaction={transaction}
            reimbursedExpense={reimbursedExpense}
          />
        </>
      )}
      {children}
    </TransactionReceipt>
  );
}

function deleteLabel(receipt: Receipt) {
  if (receipt.type === 'VALUATION') return 'Delete Valuation';
  const kind =
    receipt.type === 'TRANSFER' || receipt.type === 'WRITE_OFF' ? receipt.type : receipt.kind;
  return kind === 'LENDING' ? 'Delete lending transaction' : `Delete ${editKindNames[kind]}`;
}

function ReceiptSession({ id, writeOff }: { id: number; writeOff: boolean }) {
  const client = useQueryClient();
  const query = writeOff ? writeOffReceiptQuery(id) : receiptQuery(id);
  const { data, error, isFetching, refetch } = useSuspenseQuery(query);
  // The form edits this copy. Thus a refresh does not change an open form.
  const [snapshot, setSnapshot] = useState<Receipt>();
  const editing = snapshot !== undefined;
  // After a delete, the screen keeps the deleted receipt so that it never shows "Not found".
  // The screen stays mounted during goBack, and the refetch then returns null.
  const [deletedReceipt, setDeletedReceipt] = useState<Receipt>();
  const [dirty, setDirty] = useState(false);
  const navigation = useNavigation();
  const headerHeight = useHeaderHeight();
  const [saving, startSaving] = useTransition();
  const [deleting, startDeleting] = useTransition();
  const exitEditing = useCallback(() => {
    setSnapshot(undefined);
    setDirty(false);
  }, []);
  const confirming = useRef(false);
  const pendingNavigation = useRef<(() => void) | null>(null);
  const confirmDiscard = useCallback(
    (discard: () => void) => {
      if (saving || confirming.current) return;
      if (!dirty) {
        setDirty(false);
        discard();
        return;
      }
      confirming.current = true;
      Alert.alert(
        'Discard changes?',
        'Your unsaved edits will be lost.',
        [
          {
            text: 'Keep editing',
            style: 'cancel',
            onPress: () => {
              confirming.current = false;
            },
          },
          {
            text: 'Discard',
            style: 'destructive',
            onPress: () => {
              confirming.current = false;
              setDirty(false);
              discard();
            },
          },
        ],
        {
          cancelable: false,
          onDismiss: () => {
            confirming.current = false;
          },
        },
      );
    },
    [dirty, saving],
  );
  usePreventRemove(editing && (dirty || saving), ({ repeat }) => {
    confirmDiscard(() => {
      pendingNavigation.current = repeat;
      exitEditing();
    });
  });
  function runDelete(receipt: Receipt) {
    startDeleting(async () => {
      let deleted;
      try {
        deleted = await writeWithOverpaidCreditCheck(
          (confirmOverpayment) =>
            writeOff
              ? deleteLendingEntry(id, { confirmDelete: true, confirmOverpayment })
              : deleteTransaction(id, { confirmOverpayment }),
          'Delete',
        );
      } catch (cause) {
        Alert.alert('Could not delete', String(cause));
        return;
      }
      if (!deleted) return;
      // React does not keep updates after an await in the transition. Wrap them again.
      startDeleting(() => setDeletedReceipt(receipt));
    });
  }
  function confirmDelete(receipt: Receipt) {
    Alert.alert(
      writeOff ? 'Delete write-off?' : 'Delete transaction?',
      writeOff
        ? 'This changes the person’s balance. You cannot undo this.'
        : 'It will be removed from Account balances and reports. You cannot undo this.',
      [
        { text: 'Cancel', style: 'cancel' },
        { text: 'Delete', style: 'destructive', onPress: () => runDelete(receipt) },
      ],
    );
  }
  useEffect(() => {
    if (deletedReceipt) navigation.goBack();
  }, [deletedReceipt, navigation]);
  useEffect(() => {
    if (!editing && pendingNavigation.current) {
      const resume = pendingNavigation.current;
      pendingNavigation.current = null;
      resume();
    }
  }, [editing]);
  const onHardwareBack = useEffectEvent(() => {
    confirmDiscard(exitEditing);
    return true;
  });
  useEffect(() => {
    if (!editing) return;
    const subscription = BackHandler.addEventListener('hardwareBackPress', onHardwareBack);
    return () => subscription.remove();
  }, [editing]);
  // A committed save is never reported as a failed save. If this read fails,
  // the form stays locked and offers "Retry receipt".
  const onSaved = async () => {
    const refreshed = await client.fetchQuery(query);
    if (!refreshed) throw new Error('Transaction not found after saving');
    exitEditing();
  };
  const shown = data ?? deletedReceipt;
  if (!editing && !shown) return <NotFound />;
  const deleteStarted = deleting || !!deletedReceipt;
  const canEdit = !isFetching && !error && !deleteStarted;
  let content: ReactNode = null;
  if (snapshot?.type === 'VALUATION') {
    content = (
      <>
        <Stack.Screen
          options={{
            title: 'Edit Valuation',
            headerTitleAlign: 'center',
            headerStyle: { backgroundColor: theme.colors.background },
            headerTintColor: theme.colors.text,
            gestureEnabled: false,
            headerLeft: () => (
              <Pressable
                accessibilityRole="button"
                accessibilityState={{ disabled: saving }}
                disabled={saving}
                onPress={() => confirmDiscard(exitEditing)}
                style={{
                  minHeight: 44,
                  justifyContent: 'center',
                  paddingHorizontal: 8,
                  opacity: saving ? 0.45 : 1,
                }}
              >
                <Text style={{ color: theme.colors.accent, fontSize: 16 }}>Cancel</Text>
              </Pressable>
            ),
            headerRight: undefined,
          }}
        />
        <ValuationEditor
          valuation={snapshot}
          saving={saving}
          startSaving={startSaving}
          onDirtyChange={setDirty}
          onSaved={onSaved}
        />
      </>
    );
  } else if (snapshot) {
    content = (
      <EditForm
        receipt={snapshot}
        onDirtyChange={setDirty}
        saving={saving}
        startSaving={startSaving}
        onCancel={() => confirmDiscard(exitEditing)}
        onSaved={onSaved}
      />
    );
  } else if (shown) {
    content = (
      <>
        <Stack.Screen
          options={{
            title: 'Receipt',
            headerStyle: { backgroundColor: theme.colors.background },
            headerTintColor: theme.colors.text,
            gestureEnabled: true,
            headerLeft: undefined,
            headerRight: () => (
              <Pressable
                accessibilityRole="button"
                disabled={!canEdit}
                accessibilityState={{ disabled: !canEdit }}
                hitSlop={8}
                onPress={() => setSnapshot(shown)}
                style={{
                  minWidth: 48,
                  minHeight: 48,
                  alignItems: 'center',
                  justifyContent: 'center',
                  paddingHorizontal: 12,
                  opacity: canEdit ? 1 : 0.45,
                }}
              >
                <Text style={{ color: theme.colors.accent, fontSize: 16, fontWeight: '600' }}>
                  Edit
                </Text>
              </Pressable>
            ),
          }}
        />
        <ReceiptView
          receipt={shown}
          showRefreshAlert={!!error && !isFetching}
          onRetry={() => void refetch()}
        >
          <FormButton
            label={deleteStarted ? 'Deleting…' : deleteLabel(shown)}
            variant="danger"
            disabled={!canEdit}
            onPress={() => confirmDelete(shown)}
          />
        </ReceiptView>
      </>
    );
  }
  return (
    <KeyboardAvoidingView
      style={{ flex: 1 }}
      enabled={editing}
      behavior={process.env.EXPO_OS === 'ios' ? 'padding' : 'height'}
      keyboardVerticalOffset={headerHeight}
    >
      {content}
    </KeyboardAvoidingView>
  );
}

function ReceiptView({
  receipt,
  showRefreshAlert,
  onRetry,
  children,
}: {
  receipt: Receipt;
  showRefreshAlert: boolean;
  onRetry: () => void;
  children: ReactNode;
}) {
  let body;
  if (receipt.type === 'TRANSFER')
    body = (
      <TransferReceipt key={receipt.id} transfer={receipt}>
        {children}
      </TransferReceipt>
    );
  else if (receipt.type === 'VALUATION') {
    body = (
      <TransactionReceipt>
        <Text style={{ color: theme.colors.muted }}>Valuation · {receipt.accountName}</Text>
        <Text selectable style={{ color: theme.colors.accent, fontSize: 30, fontWeight: '700' }}>
          {formatSignedMoney(receipt.amountMinor, receipt.currencyCode)}
        </Text>
        <Text style={{ color: theme.colors.muted }}>{formatEpochDay(receipt.date)}</Text>
        {children}
      </TransactionReceipt>
    );
  } else
    body = (
      <PostedTransactionReceipt key={receipt.id} transaction={receipt}>
        {children}
      </PostedTransactionReceipt>
    );
  return (
    <View style={{ flex: 1, backgroundColor: theme.colors.background }}>
      {showRefreshAlert && <ReceiptRefreshAlert retry={onRetry} />}
      {body}
    </View>
  );
}

function ValuationEditor({
  valuation,
  saving,
  startSaving,
  onDirtyChange,
  onSaved,
}: {
  valuation: ValuationReceipt;
  saving: boolean;
  startSaving: TransitionStartFunction;
  onDirtyChange: (value: boolean) => void;
  onSaved: () => Promise<void>;
}) {
  const initial = (valuation.amountMinor / 100).toFixed(2);
  const [amount, setAmount] = useState(initial);
  const [committed, setCommitted] = useState(false);
  const [error, setError] = useState<string>();

  function save() {
    if (saving) return;
    setError(undefined);
    startSaving(async () => {
      let didCommit = committed;
      try {
        if (!didCommit) {
          await saveValuationEdit(valuation.id, valuation.amountMinor, parseOpeningBalance(amount));
          didCommit = true;
          setCommitted(true);
        }
        await onSaved();
      } catch (cause) {
        setError(didCommit ? 'Could not refresh the receipt.' : String(cause));
      }
    });
  }

  return (
    <ScrollView
      style={{ flex: 1, backgroundColor: theme.colors.background }}
      contentContainerStyle={{ padding: 20, gap: 16 }}
      keyboardShouldPersistTaps="handled"
    >
      <Text style={{ color: theme.colors.muted }}>Value change in {valuation.currencyCode}</Text>
      <FormInput
        accessibilityLabel="Value change"
        value={amount}
        onChangeText={(value) => {
          setAmount(value);
          onDirtyChange(value !== initial);
        }}
        editable={!saving && !committed}
        keyboardType="numbers-and-punctuation"
      />
      {error && (
        <Text accessibilityRole="alert" style={{ color: theme.colors.warning }}>
          {error}
        </Text>
      )}
      <FormButton
        label={committed ? 'Retry receipt' : 'Save Valuation'}
        loading={saving}
        disabled={saving || (!committed && amount === initial)}
        onPress={save}
      />
    </ScrollView>
  );
}
export default function TransactionScreen() {
  const { id, kind } = useLocalSearchParams<{ id: string; kind?: string }>();
  const writeOff = kind === 'write-off';
  const transactionId = Number(id);
  if (!id || !Number.isSafeInteger(transactionId) || transactionId <= 0) return <NotFound />;
  return (
    <QueryBoundary
      key={`${transactionId}:${writeOff}`}
      pending={<ReceiptSkeleton />}
      error={(retry) => <ReceiptError retry={retry} />}
    >
      <ReceiptSession id={transactionId} writeOff={writeOff} />
    </QueryBoundary>
  );
}
