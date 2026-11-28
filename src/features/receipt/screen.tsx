import { useCallback, useEffect, useRef, useState, useTransition } from 'react';
import { useQueryClient, useSuspenseQuery } from '@tanstack/react-query';
import { Stack, useLocalSearchParams } from 'expo-router';
import { useHeaderHeight, useNavigation, usePreventRemove } from 'expo-router/react-navigation';
import { Alert, BackHandler, KeyboardAvoidingView, Pressable, Text, View } from 'react-native';
import { TransactionReceipt, TransferReceipt } from '@/components/transaction-receipt';
import { ExpenseReimbursementPanels, ReimbursedExpense } from '@/components/reimbursement-receipt';
import { EditForm } from './edit-form';
import { deleteLendingEntry } from '@/lib/lending';
import { writeWithOverpaidCreditCheck } from '@/features/lending/view';
import { deleteTransaction } from '@/lib/transaction-delete';
import type { EditableTransfer } from '@/lib/transfers';
import { theme } from '@/theme';
import { receiptQuery, writeOffReceiptQuery, type Receipt } from './queries.ts';
import { QueryBoundary } from '@/components/query-error-boundary';
import { NotFound, ReceiptError, ReceiptRefreshAlert, ReceiptSkeleton } from './view.tsx';

function PostedTransactionReceipt({
  transaction,
}: {
  transaction: Exclude<Receipt, EditableTransfer>;
}) {
  const writeOff = transaction.type === 'WRITE_OFF';
  const reimbursement = writeOff ? undefined : transaction.reimbursementDetails;
  const reimbursedExpense = reimbursement?.expense;
  const showEmptyDetails = !writeOff && !transaction.lendingKind && !reimbursedExpense;

  return (
    <TransactionReceipt>
      <TransactionReceipt.Summary transaction={transaction} reimbursement={reimbursement} />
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
    </TransactionReceipt>
  );
}

function ReceiptSession({ id, writeOff }: { id: number; writeOff: boolean }) {
  const client = useQueryClient();
  const query = writeOff ? writeOffReceiptQuery(id) : receiptQuery(id);
  const { data, error, isFetching, refetch } = useSuspenseQuery(query);
  // The form edits this copy. Thus a refresh does not change an open form.
  const [snapshot, setSnapshot] = useState<Receipt>();
  const editing = snapshot !== undefined;
  // After a delete the screen closes. It keeps the form so that it never shows "Not found".
  const [closing, setClosing] = useState(false);
  const [dirty, setDirty] = useState(false);
  const navigation = useNavigation();
  const headerHeight = useHeaderHeight();
  const [saving, setSaving] = useState(false);
  const [deleting, startDeleting] = useTransition();
  const savingRef = useRef(false);
  const onSavingChange = useCallback((value: boolean) => {
    savingRef.current = value;
    setSaving(value);
  }, []);
  const exitEditing = useCallback(() => {
    setSnapshot(undefined);
    setDirty(false);
  }, []);
  const confirming = useRef(false);
  const pendingNavigation = useRef<(() => void) | null>(null);
  const confirmDiscard = useCallback(
    (discard: () => void) => {
      if (savingRef.current || deleting || confirming.current) return;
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
    [dirty, deleting],
  );
  usePreventRemove(editing && !closing && (dirty || saving || deleting), ({ repeat }) => {
    confirmDiscard(() => {
      pendingNavigation.current = repeat;
      exitEditing();
    });
  });
  function runDelete() {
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
      startDeleting(() => {
        setDirty(false);
        setClosing(true);
      });
    });
  }
  function confirmDelete() {
    if (savingRef.current || deleting) return;
    Alert.alert(
      writeOff ? 'Delete write-off?' : 'Delete transaction?',
      writeOff
        ? 'This changes the person’s balance. You cannot undo this.'
        : 'It will be removed from Account balances and reports. You cannot undo this.',
      [
        { text: 'Cancel', style: 'cancel' },
        { text: 'Delete', style: 'destructive', onPress: runDelete },
      ],
    );
  }
  useEffect(() => {
    if (closing) navigation.goBack();
  }, [closing, navigation]);
  useEffect(() => {
    if (!editing && pendingNavigation.current) {
      const resume = pendingNavigation.current;
      pendingNavigation.current = null;
      resume();
    }
  }, [editing]);
  useEffect(() => {
    if (!editing) return;
    const subscription = BackHandler.addEventListener('hardwareBackPress', () => {
      confirmDiscard(exitEditing);
      return true;
    });
    return () => subscription.remove();
  }, [editing, confirmDiscard, exitEditing]);
  // A committed save is never reported as a failed save. If this read fails,
  // the form stays locked and offers "Retry receipt".
  const onSaved = async () => {
    const refreshed = await client.fetchQuery(query);
    if (!refreshed) throw new Error('Transaction not found after saving');
    exitEditing();
  };
  if (!editing && !data) return <NotFound />;
  const canEdit = !isFetching && !error;
  return (
    <KeyboardAvoidingView
      style={{ flex: 1 }}
      enabled={editing}
      behavior={process.env.EXPO_OS === 'ios' ? 'padding' : 'height'}
      keyboardVerticalOffset={headerHeight}
    >
      {snapshot ? (
        <EditForm
          receipt={snapshot}
          deleting={deleting || closing}
          onDirtyChange={setDirty}
          onSavingChange={onSavingChange}
          onCancel={() => confirmDiscard(exitEditing)}
          onDelete={confirmDelete}
          onSaved={onSaved}
        />
      ) : (
        data && (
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
                    onPress={() => setSnapshot(data)}
                    style={{ opacity: canEdit ? 1 : 0.45 }}
                  >
                    <Text style={{ color: theme.colors.accent, fontSize: 16, fontWeight: '600' }}>
                      Edit
                    </Text>
                  </Pressable>
                ),
              }}
            />
            <ReceiptView
              receipt={data}
              showRefreshAlert={!!error && !isFetching}
              onRetry={() => void refetch()}
            />
          </>
        )
      )}
    </KeyboardAvoidingView>
  );
}

function ReceiptView({
  receipt,
  showRefreshAlert,
  onRetry,
}: {
  receipt: Receipt;
  showRefreshAlert: boolean;
  onRetry: () => void;
}) {
  return (
    <View style={{ flex: 1, backgroundColor: theme.colors.background }}>
      {showRefreshAlert && <ReceiptRefreshAlert retry={onRetry} />}
      {receipt.type === 'TRANSFER' ? (
        <TransferReceipt key={receipt.id} transfer={receipt} />
      ) : (
        <PostedTransactionReceipt key={receipt.id} transaction={receipt} />
      )}
    </View>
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
