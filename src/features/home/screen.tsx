import { DisplayRateSheet } from '@/components/display-rate-sheet';
import { AppSheet } from '@/components/app-sheet';
import { Bills, CardsList } from './bills.tsx';
import { CardDatesSheet } from './card-dates-sheet.tsx';
import { isCreditCardAccount, isInvestmentAccount } from '@/lib/account-kind';
import { accountsQuery } from '@/lib/account-queries';
import { categoriesQuery, usePrefetchCategoryEvidence } from '@/features/transaction-form/queries';
import { tagCountsQuery } from '@/lib/tag-queries';
import type { DeckCreditCard, DeckAccount } from './deck';
import { use, useDeferredValue, useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import { FlatList, ScrollView, Text, View, useWindowDimensions } from 'react-native';
import { router } from 'expo-router';
import {
  QueryErrorResetBoundary,
  useMutation,
  usePrefetchQuery,
  useQueryClient,
  useSuspenseQuery,
} from '@tanstack/react-query';
import { QueryBoundary } from '@/components/query-error-boundary';
import { isCardPayer } from '@/lib/card-payer';
import { accountParams } from '@/lib/account-selection';
import { defaultCurrencyCode } from '@/lib/currency';
import { epochDay } from '@/lib/database';
import { QueryTimeContext } from '@/lib/query-time';
import { formatBalance } from '@/lib/transaction-format';
import { AccountSheet, AccountTitle } from '@/components/account-sheet';
import {
  Deck,
  DeckSkeleton,
  PageDots,
  RetryButton,
  type CardContext,
  type DeckItem,
} from './cards.tsx';
import { cardIndex, deckCards } from './deck.ts';
import { PeriodSheet } from './period-sheet.tsx';
import { homePeriod, periodKey, type PeriodSetting } from './period.ts';
import { cachePeriodSetting, homeDeckQuery, homeListQuery } from './queries.ts';
import { savePeriodSetting } from './read-home.ts';
import { HomeActivity } from './home-activity.tsx';
import { HomeLayout } from './view.tsx';
import { RefreshNotice } from '@/components/refresh-notice';
import { TransactionListSkeleton } from '@/components/transaction-list';
import { theme } from '@/theme';

const pageGutter = 20;
const cardPeek = 44;

function accountDetail(account: DeckAccount) {
  const { balanceMinor, currencyCode } = account;
  if (!isCreditCardAccount(account)) return formatBalance(balanceMinor, currencyCode);
  const { bill } = account;
  const label = bill.creditMinor ? 'Credit' : 'Bill';
  return `${label} · ${formatBalance(bill.creditMinor || bill.billMinor, currencyCode)}`;
}

function Home({ reset }: { reset: () => void }) {
  const now = useDeferredValue(use(QueryTimeContext));
  const client = useQueryClient();
  const { width } = useWindowDimensions();
  const { data: deck, error, refetch } = useSuspenseQuery(homeDeckQuery(now));
  const cards = deckCards(deck.accounts);
  const [selected, setSelected] = useState(() => cards[0].accountId);
  const [setting, setSetting] = useState(() => deck.period);
  const [sheet, setSheet] = useState<'period' | 'accounts' | 'cards' | 'displayRate' | null>(null);
  const deckRef = useRef<FlatList<DeckItem>>(null);
  const savePeriod = useMutation({
    mutationFn: savePeriodSetting,
    onSuccess: (_, saved) => cachePeriodSetting(client, now, saved),
  });

  const index = cardIndex(cards, selected);
  const deckOrder = cards.map((card) => card.accountId).join();
  const shownOrderRef = useRef(deckOrder);
  // A new order moves the card in view. The deck follows it and stays mounted, because the digits
  // of a new deck cannot roll from the old balance.
  useLayoutEffect(() => {
    if (shownOrderRef.current === deckOrder) return;
    shownOrderRef.current = deckOrder;
    deckRef.current?.scrollToIndex({ index, animated: false });
  }, [deckOrder, index]);
  const scope = cards[index].accountId;
  const shownSetting = useDeferredValue(setting);
  const favorite = deck.accounts.find((account) => account.isFavorite) ?? deck.accounts[0];
  const today = epochDay(now);
  const period = homePeriod(setting, today);
  const name = cards[index].account?.name ?? 'All accounts';

  const selectScope = (accountId: number | null) => {
    if (accountId === scope) return;
    // A failed read for this scope must fetch again when the deck returns to it.
    reset();
    void client.prefetchInfiniteQuery(
      homeListQuery(cards[cardIndex(cards, accountId)], setting, now),
    );
    setSelected(accountId);
  };
  const changePeriod = (next: PeriodSetting) => {
    reset();
    void client.prefetchInfiniteQuery(homeListQuery(cards[index], next, now));
    setSetting(next);
    savePeriod.mutate(next);
  };
  const showAccount = (accountId: number | null) => {
    selectScope(accountId);
    deckRef.current?.scrollToIndex({ index: cardIndex(cards, accountId), animated: true });
  };
  const quickAddAccountId = scope ?? favorite?.id ?? null;
  const quickAddAccount = deck.accounts.find(
    (account) => account.id === quickAddAccountId && !isInvestmentAccount(account),
  );
  usePrefetchQuery(accountsQuery());
  usePrefetchQuery(categoriesQuery('EXPENSE'));
  usePrefetchQuery(tagCountsQuery());
  usePrefetchCategoryEvidence(
    quickAddAccount ? { type: 'EXPENSE', account: quickAddAccount, day: today } : undefined,
  );
  const addTransaction = () =>
    router.push({
      pathname: '/quick-add',
      params: accountParams(quickAddAccountId),
    });
  const [datesCardId, setDatesCardId] = useState<number | null>(null);
  const datesCard = deck.accounts.filter(isCreditCardAccount).find(({ id }) => id === datesCardId);
  const [sheetCards, setSheetCards] = useState<DeckCreditCard[]>([]);
  const settle = (account: DeckAccount) => {
    setSheet(null);
    const bill = isCreditCardAccount(account) ? account.bill : undefined;
    const source =
      bill?.parentAccountId ?? deck.accounts.find((a) => isCardPayer(a) && a.id !== account.id)?.id;
    router.push({
      pathname: '/quick-add',
      params: {
        mode: 'TRANSFER',
        accountId: source ? String(source) : '',
        toId: String(account.id),
        amountMinor: String(bill?.billMinor || bill?.owedMinor || ''),
      },
    });
  };
  const context: CardContext = {
    accounts: deck.accounts,
    allCurrencies: deck.allCurrencies,
    displayRate: deck.displayRate,
    mainCurrency: favorite?.currencyCode ?? defaultCurrencyCode,
    now,
    period,
    shownSetting,
    selectedAccountId: scope,
    stale: periodKey(setting) !== periodKey(shownSetting),
    width: width - pageGutter - cardPeek,
    reset,
    onSettle: settle,
    onEditDates: (card) => setDatesCardId(card.id),
    onShowAccount: showAccount,
    onCards: (accounts) => {
      setSheetCards(accounts);
      setSheet('cards');
    },
    onOpenPeriod: () => setSheet('period'),
    onSetDisplayRate: () => setSheet('displayRate'),
  };
  return (
    <HomeLayout
      title={<AccountTitle name={name} onPress={() => setSheet('accounts')} />}
      notice={
        <RefreshNotice
          failed={!!error}
          onRetry={() => void refetch()}
          message="Couldn’t refresh accounts"
        />
      }
      quickAddAccountId={quickAddAccountId}
      accountsReady
    >
      <HomeActivity
        scope={cards[index]}
        scopeName={name}
        setting={setting}
        now={now}
        accounts={deck.accounts}
        onShowAccount={showAccount}
        onAdd={addTransaction}
        header={
          <View style={{ gap: 8 }}>
            <Deck
              initialIndex={index}
              cards={cards}
              context={context}
              listRef={deckRef}
              onScopeChange={selectScope}
              onAddAccount={() => router.push('/accounts')}
            />
            <PageDots count={cards.length} index={index} />
            {scope === null && <Bills accounts={deck.accounts} onSettle={settle} />}
          </View>
        }
      />
      {datesCard && (
        <CardDatesSheet card={datesCard} today={today} onDismiss={() => setDatesCardId(null)} />
      )}
      {sheet === 'cards' && (
        <AppSheet pending={false} onDismiss={() => setSheet(null)}>
          <ScrollView accessibilityLabel="Cards list" style={{ width, maxHeight: 500 }}>
            <CardsList cards={sheetCards} onSettle={settle} />
          </ScrollView>
        </AppSheet>
      )}
      {sheet === 'displayRate' && (
        <DisplayRateSheet
          currencies={deck.allCurrencies}
          mainCurrency={context.mainCurrency}
          rate={deck.displayRate}
          onClose={() => setSheet(null)}
        />
      )}
      {sheet === 'period' && (
        <PeriodSheet
          setting={setting}
          label={period.label}
          onChange={changePeriod}
          onDismiss={() => setSheet(null)}
        />
      )}
      {sheet === 'accounts' && (
        <AccountSheet
          onAddAccount={() => {
            setSheet(null);
            router.push('/accounts');
          }}
          onDismiss={() => setSheet(null)}
        >
          {cards.map(({ accountId, account }) => (
            <AccountSheet.Option
              key={String(accountId)}
              name={account?.name ?? 'All accounts'}
              favorite={!!account?.isFavorite}
              detail={account ? accountDetail(account) : undefined}
              selected={accountId === scope}
              onPress={() => {
                setSheet(null);
                showAccount(accountId);
              }}
            />
          ))}
        </AccountSheet>
      )}
    </HomeLayout>
  );
}

function HomeScreenFallback({ children }: { children?: ReactNode }) {
  const { width } = useWindowDimensions();
  return (
    <HomeLayout quickAddAccountId={null} accountsReady={false}>
      <View style={{ gap: 8 }}>
        <DeckSkeleton width={width - pageGutter - cardPeek}>{children}</DeckSkeleton>
        <View style={{ paddingHorizontal: pageGutter, paddingTop: 20 }}>
          <View style={{ height: 48, borderRadius: 24, backgroundColor: theme.colors.surface }} />
        </View>
        {!children && <TransactionListSkeleton label="Loading activity" />}
      </View>
    </HomeLayout>
  );
}

function HomeScreenError({ retry }: { retry: () => void }) {
  return (
    <HomeScreenFallback>
      <View style={{ alignItems: 'center', gap: 12 }}>
        <Text accessibilityRole="alert" style={{ color: theme.colors.muted }}>
          Couldn’t load Home
        </Text>
        <RetryButton onPress={retry} />
      </View>
    </HomeScreenFallback>
  );
}

export default function HomeScreen() {
  return (
    <QueryErrorResetBoundary>
      {({ reset }) => (
        <QueryBoundary
          reset={reset}
          pending={<HomeScreenFallback />}
          error={(retry) => <HomeScreenError retry={retry} />}
        >
          <Home reset={reset} />
        </QueryBoundary>
      )}
    </QueryErrorResetBoundary>
  );
}
