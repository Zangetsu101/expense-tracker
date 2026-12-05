import type { ReactNode } from 'react';
import { Text, View } from 'react-native';
import { FormButton } from '@/components/form-controls';
import { billPhase } from '@/lib/credit-cards';
import { formatBalance } from '@/lib/transaction-format';
import { theme } from '@/theme';
import { isCreditCard, type CreditCardAccount, type DeckAccount } from './deck';
import { shortDay } from './period.ts';

function SettleList({
  title,
  cards,
  onSettle,
  row,
}: {
  title: string;
  cards: CreditCardAccount[];
  onSettle: (account: DeckAccount) => void;
  row: (card: CreditCardAccount) => ReactNode;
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

export function Bills({
  accounts,
  onSettle,
}: {
  accounts: DeckAccount[];
  onSettle: (account: DeckAccount) => void;
}) {
  const cards = accounts.filter(isCreditCard).filter((card) => card.card.billMinor > 0);
  if (!cards.length) return null;
  return (
    <SettleList
      title="Bills to settle"
      cards={cards}
      onSettle={onSettle}
      row={({ name, currencyCode, card: bill }) => (
        <>
          <Text style={{ color: theme.colors.text }}>
            {name} · {formatBalance(bill.billMinor, currencyCode)}
          </Text>
          {bill.dueDate !== null && (
            <Text
              style={{
                color: bill.overdue ? theme.colors.warning : theme.colors.muted,
                fontWeight: bill.overdue ? '700' : '400',
              }}
            >
              {bill.overdue ? 'Overdue' : 'Due'} {shortDay(bill.dueDate)}
            </Text>
          )}
        </>
      )}
    />
  );
}

function billLine({ card: bill, currencyCode }: CreditCardAccount) {
  const phase = billPhase(bill);
  if (phase.phase === 'none-yet') return 'No Bill yet';
  if (phase.phase === 'settled') return `Bill ${shortDay(phase.statementDate)} settled ✓`;
  const amount = `Bill ${formatBalance(bill.billMinor, currencyCode)}`;
  if (bill.dueDate === null) return amount;
  return `${amount} ${bill.overdue ? 'overdue since' : 'due'} ${shortDay(bill.dueDate)}`;
}

/** Each Credit Card that the user owes money on, with its Bill and its spending not billed yet. */
export function CardsList({
  cards,
  onSettle,
}: {
  cards: CreditCardAccount[];
  onSettle: (account: DeckAccount) => void;
}) {
  return (
    <SettleList
      title="Cards"
      cards={cards}
      onSettle={onSettle}
      row={(creditCard) => (
        <>
          <Text style={{ color: theme.colors.text, fontWeight: '700' }}>
            {creditCard.name} · {formatBalance(creditCard.card.owedMinor, creditCard.currencyCode)}{' '}
            owed
          </Text>
          <Text
            style={{
              color: creditCard.card.billMinor > 0 ? theme.colors.warning : theme.colors.muted,
              fontWeight: creditCard.card.overdue ? '700' : '400',
            }}
          >
            {billLine(creditCard)}
          </Text>
          {creditCard.card.nextStatementDate !== null && (
            <Text style={{ color: theme.colors.muted }}>
              {formatBalance(creditCard.card.unbilledMinor, creditCard.currencyCode)} not billed yet
              · statement {shortDay(creditCard.card.nextStatementDate)}
            </Text>
          )}
        </>
      )}
    />
  );
}
