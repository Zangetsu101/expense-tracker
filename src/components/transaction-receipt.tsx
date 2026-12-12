import { savedTransferRate, formatTransferRate } from '@/lib/transfer-amounts';
import { useState, type ReactNode } from 'react';
import { Link, router } from 'expo-router';
import type { WriteOffEntry } from '@/lib/lending';
import { lendingKindLabels } from '@/lib/lending-labels';
import { Pressable, ScrollView, Text, View } from 'react-native';
import type { EditableTransaction } from '@/lib/transaction-edit';
import type { EditableTransfer } from '@/lib/transfers';
import {
  formatEpochDay,
  formatActivityDay,
  formatBalance,
  formatMoney,
  formatTransactionAmount,
  transactionTitle,
} from '@/lib/transaction-format';
import { formatLineItemAmount } from '@/lib/line-item-amount';
import { categoryPath, type ListRow } from '@/lib/transaction-list';
import { reimbursementTitle } from '@/lib/reimbursements';
import { type ReimbursementDetails } from './reimbursement-receipt';
import { theme } from '@/theme';

const color = { ...theme.colors, panel: theme.colors.surface, ink: theme.colors.text };
type Props = {
  transaction: EditableTransaction | WriteOffEntry;
  reimbursement?: ReimbursementDetails;
};
function Label({ children }: { children: string }) {
  return (
    <Text
      style={{ color: color.muted, fontSize: 12, letterSpacing: 1, textTransform: 'uppercase' }}
    >
      {children}
    </Text>
  );
}
function Value({ children, muted = false }: { children: string; muted?: boolean }) {
  return (
    <Text selectable style={{ color: muted ? color.muted : color.ink, fontSize: 16 }}>
      {children}
    </Text>
  );
}
function ItemRows({ row, limit }: { row: EditableTransaction; limit?: number }) {
  return (
    <View style={{ gap: 12 }}>
      {row.lineItems.slice(0, limit).map((item, index) => (
        <View
          key={item.id ?? index}
          style={{
            flexDirection: 'row',
            justifyContent: 'space-between',
            gap: 12,
            paddingBottom: 10,
            borderBottomWidth: 1,
            borderColor: color.line,
          }}
        >
          <Text selectable style={{ color: color.ink, flex: 1 }}>
            {item.name}
            {item.quantity != null ? ` × ${item.quantity}` : ''}
          </Text>
          <Text selectable style={{ color: color.ink, fontVariant: ['tabular-nums'] }}>
            {formatLineItemAmount(item.amountMinor)} {row.currencyCode}
          </Text>
        </View>
      ))}
    </View>
  );
}
function ItemSection({ row }: { row: EditableTransaction }) {
  const [open, setOpen] = useState(false);
  const count = row.lineItems.length;
  return (
    <View style={{ backgroundColor: color.panel, borderRadius: 16, padding: 18, gap: 14 }}>
      <Label>{`Line Items · ${count}`}</Label>
      {!count ? (
        <Value muted>No line items</Value>
      ) : (
        <>
          <ItemRows row={row} limit={open ? undefined : 2} />
          {count > 2 && (
            <Pressable
              accessibilityRole="button"
              accessibilityLabel={open ? 'Show fewer line items' : `Show all ${count} line items`}
              accessibilityState={{ expanded: open }}
              onPress={() => setOpen(!open)}
              style={{ paddingVertical: 10 }}
            >
              <Text style={{ color: color.accent, fontWeight: '600' }}>
                {open ? 'Show fewer' : `Show all ${count} items`}
              </Text>
            </Pressable>
          )}
        </>
      )}
      <Text style={{ color: color.muted, fontSize: 12 }}>
        Line Items do not change the Transaction amount.
      </Text>
    </View>
  );
}
const receiptMonth = new Intl.DateTimeFormat('en', {
  month: 'long',
  year: 'numeric',
  timeZone: 'UTC',
});
const receiptNumber = new Intl.NumberFormat(undefined, {
  minimumFractionDigits: 2,
  maximumFractionDigits: 2,
});

function receiptAmount(row: Props['transaction'], reimbursement: Props['reimbursement']) {
  if (row.type === 'WRITE_OFF') return formatBalance(row.amountMinor, row.currencyCode);
  if (reimbursement?.expense) return `+${receiptNumber.format(row.amountMinor / 100)}`;
  const format =
    row.lendingKind || reimbursement?.shares.length ? formatMoney : formatTransactionAmount;
  return format(row.type, row.amountMinor, row.currencyCode);
}
export function TransactionReceipt({ children }: { children: ReactNode }) {
  return (
    <ScrollView
      contentInsetAdjustmentBehavior="automatic"
      style={{ flex: 1, backgroundColor: color.background }}
      contentContainerStyle={{ paddingHorizontal: 20, paddingTop: 24, paddingBottom: 32, gap: 24 }}
    >
      {children}
    </ScrollView>
  );
}

function TransactionSummary({ transaction: row, reimbursement }: Props) {
  const reimbursedExpense = reimbursement?.expense;
  const writeOff = row.type === 'WRITE_OFF';
  let amountColor: string = color.ink;
  if (writeOff) amountColor = color.muted;
  else if (row.type === 'INCOME') amountColor = color.accent;
  const kind = writeOff ? row.kind : row.lendingKind;
  let label = row.type === 'EXPENSE' ? 'Expense' : 'Income';
  let title: string;
  if (writeOff) {
    label = 'Write-off';
    title =
      row.kind === 'WRITE_OFF_LENT'
        ? `Wrote off what ${row.personName} owes`
        : `Wrote off what you owe ${row.personName}`;
  } else if (reimbursedExpense) {
    label = 'Reimbursement';
    title = reimbursementTitle(reimbursement.payer);
  } else {
    if (kind) label = lendingKindLabels[kind];
    title = transactionTitle(row);
  }
  return (
    <View style={{ backgroundColor: color.panel, borderRadius: 18, padding: 22, gap: 16 }}>
      <Label>{`${label} · ${row.currencyCode}`}</Label>
      <Text
        selectable
        style={{
          color: amountColor,
          fontSize: 40,
          fontWeight: '300',
          fontVariant: ['tabular-nums'],
        }}
      >
        {receiptAmount(row, reimbursement)}
      </Text>
      <Text selectable style={{ color: color.ink, fontSize: 20, fontWeight: '700' }}>
        {title}
      </Text>
      <View style={{ height: 1, backgroundColor: color.line }} />
      <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 20 }}>
        <View style={{ gap: 8 }}>
          <Label>Account</Label>
          <Value muted={writeOff}>{row.accountName ?? 'No Account movement'}</Value>
        </View>
        <View style={{ gap: 8 }}>
          <Label>Date</Label>
          <Value>{kind ? formatActivityDay(row.date) : formatEpochDay(row.date)}</Value>
        </View>
      </View>
    </View>
  );
}

function ReceiptPerson({ id, name }: { id: number; name: string }) {
  return (
    <View style={{ gap: 8 }}>
      <Label>Person</Label>
      <Link
        href={{ pathname: '/person', params: { id, name } }}
        style={{ color: color.accent, fontSize: 16 }}
      >
        {name} ›
      </Link>
    </View>
  );
}

function ReceiptNote({ note }: { note: string | null }) {
  return (
    <View style={{ gap: 8 }}>
      <Label>Note</Label>
      <Value muted={!note}>{note || 'No note'}</Value>
    </View>
  );
}

/** Opens the Transactions screen with only this tag as its filter. */
const showTag = (tagId: number) =>
  router.push({ pathname: '/transactions', params: { tagId: String(tagId) } });

/** Each tag is a chip that opens the Transactions with that tag. */
function ReceiptTags({ tags }: { tags: EditableTransaction['tags'] }) {
  return (
    <View style={{ gap: 8 }}>
      <Label>Tags</Label>
      {tags.length ? (
        <>
          <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}>
            {tags.map((tag) => (
              <Pressable
                key={tag.id}
                accessibilityRole="button"
                accessibilityLabel={`#${tag.name}`}
                accessibilityHint="Shows all the Transactions with this tag"
                onPress={() => showTag(tag.id)}
                style={({ pressed }) => ({
                  minHeight: 32,
                  maxWidth: '100%',
                  justifyContent: 'center',
                  paddingHorizontal: 11,
                  paddingVertical: 5,
                  borderRadius: 14,
                  backgroundColor: color.raised,
                  opacity: pressed ? 0.65 : 1,
                })}
                hitSlop={6}
              >
                <Text style={{ color: color.ink, fontSize: 14 }}>
                  <Text style={{ color: color.muted }}>#</Text>
                  {tag.name}
                </Text>
              </Pressable>
            ))}
          </View>
          <Text style={{ color: color.muted, fontSize: 12 }}>
            Tap a tag to see all its Transactions.
          </Text>
        </>
      ) : (
        <Value muted>No tags</Value>
      )}
    </View>
  );
}

function ReceiptReports({
  transaction,
  reimbursedExpense,
}: {
  transaction: EditableTransaction;
  reimbursedExpense?: ListRow | null;
}) {
  let status = 'Included in reports';
  if (
    transaction.excludeFromReport ||
    transaction.reportExclusionLocked ||
    reimbursedExpense?.excludeFromReport
  )
    status = 'Excluded from reports';
  else if (reimbursedExpense)
    status = `Lowers ${categoryPath(reimbursedExpense)} in ${receiptMonth.format(transaction.date * 86400000)}`;
  return (
    <View style={{ gap: 8 }}>
      <Label>Reports</Label>
      <Value>{status}</Value>
    </View>
  );
}

TransactionReceipt.Summary = TransactionSummary;
TransactionReceipt.Person = ReceiptPerson;
TransactionReceipt.Note = ReceiptNote;
TransactionReceipt.Tags = ReceiptTags;
TransactionReceipt.Items = ItemSection;
TransactionReceipt.Reports = ReceiptReports;

export function TransferReceipt({
  transfer: row,
  children,
}: {
  transfer: EditableTransfer;
  children?: ReactNode;
}) {
  const cross = row.currencyCode !== row.destinationCurrencyCode;
  const received = row.receivedAmountMinor ?? row.amountMinor;
  const rate = cross
    ? savedTransferRate({
        paid: row.amountMinor,
        received,
        source: row.currencyCode,
        destination: row.destinationCurrencyCode,
      })
    : null;
  return (
    <TransactionReceipt>
      <View style={{ backgroundColor: color.panel, borderRadius: 18, padding: 22, gap: 16 }}>
        <Label>{`Transfer · ${row.currencyCode}${cross ? ` → ${row.destinationCurrencyCode}` : ''}`}</Label>
        <Text
          selectable
          style={{
            color: color.ink,
            fontSize: 40,
            fontWeight: '300',
            fontVariant: ['tabular-nums'],
          }}
        >
          {formatTransactionAmount('TRANSFER', row.amountMinor, row.currencyCode)}
        </Text>
        {cross && (
          <Text selectable style={{ color: color.ink, fontSize: 20 }}>
            {formatTransactionAmount('TRANSFER', received, row.destinationCurrencyCode)} received
          </Text>
        )}
        <Text
          selectable
          style={{ color: color.ink, fontSize: 20, fontWeight: '700' }}
        >{`${row.fromAccountName} → ${row.toAccountName}`}</Text>
        <View style={{ height: 1, backgroundColor: color.line }} />
        <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 20 }}>
          <View style={{ gap: 8 }}>
            <Label>From</Label>
            <Value>{row.fromAccountName}</Value>
          </View>
          <View style={{ gap: 8 }}>
            <Label>To</Label>
            <Value>{row.toAccountName}</Value>
          </View>
          {rate && (
            <View style={{ gap: 8 }}>
              <Label>Rate</Label>
              <Value>{`1 ${rate.base} = ${formatTransferRate(rate.rate)} ${rate.quote}`}</Value>
            </View>
          )}
          <View style={{ gap: 8 }}>
            <Label>Date</Label>
            <Value>{formatEpochDay(row.date)}</Value>
          </View>
        </View>
      </View>
      <TransactionReceipt.Note note={row.note} />
      <TransactionReceipt.Tags tags={row.tags} />
      {children}
    </TransactionReceipt>
  );
}
