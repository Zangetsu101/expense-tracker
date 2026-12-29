import type { ReactNode } from 'react';
import { Text, View } from 'react-native';
import { FormButton } from '@/components/form-controls';
import { billSummary, dateInSentence, type BillSummary } from '@/lib/credit-cards';
import { formatBalance } from '@/lib/transaction-format';
import { theme } from '@/theme';
import { isCreditCardAccount } from '@/lib/account-kind';
import type { DeckCreditCard, DeckAccount } from './deck';
import { shortDay } from '@/lib/periods';

function SettleList({
  title,
  cards,
  onSettle,
  row,
}: {
  title: string;
  cards: DeckCreditCard[];
  onSettle: (card: DeckCreditCard) => void;
  row: (card: DeckCreditCard) => ReactNode;
}) {
  return (
    <View style={{ gap: 12, padding: 20 }}>
      <Text
        accessibilityRole="header"
        style={{ color: theme.colors.text, fontSize: 18, fontWeight: '700' }}
      >
        {title}
      </Text>
      {cards.map((card) => (
        <View key={card.id} style={{ flexDirection: 'row', alignItems: 'center', gap: 12 }}>
          <View style={{ flex: 1, gap: 4 }}>{row(card)}</View>
          <FormButton
            label="Settle"
            accessibilityLabel={`Settle ${card.name}`}
            variant="secondary"
            onPress={() => onSettle(card)}
          />
        </View>
      ))}
    </View>
  );
}

const toneWeight = (tone: BillSummary['tone']) => (tone === 'overdue' ? '700' : '400');

function BillToSettle({ card: { name, currencyCode, bill } }: { card: DeckCreditCard }) {
  const { date, tone } = billSummary(bill);
  return (
    <>
      <Text style={{ color: theme.colors.text }}>
        {name} · {formatBalance(bill.billMinor, currencyCode)}
      </Text>
      {date && (
        <Text
          style={{
            color: tone === 'overdue' ? theme.colors.warning : theme.colors.muted,
            fontWeight: toneWeight(tone),
          }}
        >
          {date.label} {shortDay(date.day)}
        </Text>
      )}
    </>
  );
}

export function Bills({
  accounts,
  onSettle,
}: {
  accounts: DeckAccount[];
  onSettle: (card: DeckCreditCard) => void;
}) {
  const cards = accounts.filter(isCreditCardAccount).filter((card) => card.bill.billMinor > 0);
  if (!cards.length) return null;
  return (
    <SettleList
      title="Bills to settle"
      cards={cards}
      onSettle={onSettle}
      row={(card) => <BillToSettle card={card} />}
    />
  );
}

function BillLine({ card: { bill, currencyCode } }: { card: DeckCreditCard }) {
  const { phase, status, statementDate, date, tone } = billSummary(bill);
  let text = `Bill ${formatBalance(bill.billMinor, currencyCode)}`;
  if (phase === 'none-yet') text = 'No Bill yet';
  else if (phase === 'settled') text = `Bill ${shortDay(statementDate)} ${status.toLowerCase()} ✓`;
  else if (date) text += ` ${dateInSentence(date)}`;
  return (
    <Text
      style={{
        color: tone === 'nothing-to-pay' ? theme.colors.muted : theme.colors.warning,
        fontWeight: toneWeight(tone),
      }}
    >
      {text}
    </Text>
  );
}

/** Each Credit Card that the user owes money on, with its Bill and its spending not billed yet. */
export function CardsList({
  cards,
  onSettle,
}: {
  cards: DeckCreditCard[];
  onSettle: (card: DeckCreditCard) => void;
}) {
  return (
    <SettleList
      title="Cards"
      cards={cards}
      onSettle={onSettle}
      row={(card) => (
        <>
          <Text style={{ color: theme.colors.text, fontWeight: '700' }}>
            {card.name} · {formatBalance(card.bill.owedMinor, card.currencyCode)} owed
          </Text>
          <BillLine card={card} />
          {card.bill.statements && (
            <Text style={{ color: theme.colors.muted }}>
              {formatBalance(card.bill.unbilledMinor, card.currencyCode)} not billed yet · statement{' '}
              {shortDay(card.bill.statements.next.statementDate)}
            </Text>
          )}
        </>
      )}
    />
  );
}
