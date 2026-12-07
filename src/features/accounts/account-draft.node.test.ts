import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { ManagedAccount } from '../../lib/accounts.ts';
import {
  changeFormKind,
  formFromAccount,
  inputFromForm,
  type AccountForm,
} from './account-draft.ts';

const baseAccount = {
  id: 1,
  name: 'Cash',
  currencyCode: 'USD',
  openingBalanceMinor: 0,
  isFavorite: 0,
  archived: false,
};

test('formFromAccount reverses the opening balance sign only for a Credit Card', () => {
  const liquid: ManagedAccount = { ...baseAccount, openingBalanceMinor: -2550, kind: 'LIQUID' };
  assert.deepEqual(formFromAccount(liquid), {
    id: 1,
    name: 'Cash',
    currencyCode: 'USD',
    openingBalance: '-25.5',
    kind: 'LIQUID',
  });

  const card: ManagedAccount = {
    ...baseAccount,
    id: 2,
    name: 'Visa',
    openingBalanceMinor: -2550,
    kind: 'CREDIT_CARD',
    card: { parentAccountId: 1, statementDay: 20, dueDay: 5 },
  };
  assert.deepEqual(formFromAccount(card), {
    id: 2,
    name: 'Visa',
    currencyCode: 'USD',
    openingBalance: '25.5',
    kind: 'CREDIT_CARD',
    card: { parentAccountId: 1, statementDay: 20, dueDay: 5 },
  });

  const creditOnCard: ManagedAccount = { ...card, openingBalanceMinor: 500 };
  assert.equal(formFromAccount(creditOnCard).openingBalance, '-5');

  const zeroCard: ManagedAccount = { ...card, openingBalanceMinor: 0 };
  assert.equal(formFromAccount(zeroCard).openingBalance, '0');

  const investment: ManagedAccount = {
    ...baseAccount,
    id: 3,
    name: 'Stocks',
    openingBalanceMinor: 10025,
    kind: 'INVESTMENT',
  };
  assert.deepEqual(formFromAccount(investment), {
    id: 3,
    name: 'Stocks',
    currencyCode: 'USD',
    openingBalance: '100.25',
    kind: 'INVESTMENT',
  });
});

test('inputFromForm reverses trimmed sign text only for a Credit Card and keeps text unparsed', () => {
  const cardForm = (openingBalance: string): AccountForm => ({
    name: 'Visa',
    currencyCode: 'USD',
    openingBalance,
    kind: 'CREDIT_CARD',
    card: { parentAccountId: 1, statementDay: 20, dueDay: 5 },
  });

  assert.equal(inputFromForm(cardForm('25.50')).openingBalance, '-25.50');
  assert.equal(inputFromForm(cardForm('-25.50')).openingBalance, '25.50');
  assert.equal(inputFromForm(cardForm('+25.50')).openingBalance, '-25.50');
  assert.equal(inputFromForm(cardForm('  7  ')).openingBalance, '-7');
  assert.equal(inputFromForm(cardForm('  -7  ')).openingBalance, '7');
  assert.equal(inputFromForm(cardForm('0')).openingBalance, '-0');
  assert.equal(inputFromForm(cardForm('abc')).openingBalance, '-abc');

  const liquidInput = inputFromForm({
    name: 'Cash',
    currencyCode: 'USD',
    openingBalance: '25.50',
    kind: 'LIQUID',
  });
  assert.equal(liquidInput.openingBalance, '25.50');

  const investmentInput = inputFromForm({
    name: 'Stocks',
    currencyCode: 'USD',
    openingBalance: '100.25',
    kind: 'INVESTMENT',
  });
  assert.equal(investmentInput.openingBalance, '100.25');
});

test('inputFromForm(formFromAccount(account)) keeps the stored opening balance for each kind', () => {
  const cases: [ManagedAccount, string][] = [
    [{ ...baseAccount, openingBalanceMinor: 2550, kind: 'LIQUID' }, '25.5'],
    [{ ...baseAccount, openingBalanceMinor: -2550, kind: 'LIQUID' }, '-25.5'],
    [{ ...baseAccount, openingBalanceMinor: 0, kind: 'LIQUID' }, '0'],
    [
      {
        ...baseAccount,
        id: 2,
        name: 'Visa',
        openingBalanceMinor: -2550,
        kind: 'CREDIT_CARD',
        card: { parentAccountId: 1, statementDay: 20, dueDay: 5 },
      },
      '-25.5',
    ],
    [
      {
        ...baseAccount,
        id: 3,
        name: 'Credit Card with credit',
        openingBalanceMinor: 500,
        kind: 'CREDIT_CARD',
        card: { parentAccountId: null, statementDay: null, dueDay: null },
      },
      '5',
    ],
    [
      {
        ...baseAccount,
        id: 4,
        name: 'Empty Card',
        openingBalanceMinor: 0,
        kind: 'CREDIT_CARD',
        card: { parentAccountId: null, statementDay: null, dueDay: null },
      },
      '-0',
    ],
    [
      { ...baseAccount, id: 5, name: 'Stocks', openingBalanceMinor: 10025, kind: 'INVESTMENT' },
      '100.25',
    ],
    [{ ...baseAccount, id: 6, name: 'Loss', openingBalanceMinor: -300, kind: 'INVESTMENT' }, '-3'],
    [{ ...baseAccount, id: 7, name: 'Zero Inv', openingBalanceMinor: 0, kind: 'INVESTMENT' }, '0'],
  ];

  for (const [account, expectedOpeningBalance] of cases) {
    const roundTrip = inputFromForm(formFromAccount(account));
    assert.equal(roundTrip.openingBalance, expectedOpeningBalance);
    assert.equal(roundTrip.kind, account.kind);
  }
});

test('changeFormKind reverses the sign for an existing Account only when moving to or from Credit Card', () => {
  const rememberedCard = { parentAccountId: null, statementDay: 20, dueDay: 5 };
  const liquid: AccountForm = {
    id: 2,
    name: 'Bank',
    currencyCode: 'USD',
    openingBalance: '-25',
    kind: 'LIQUID',
  };

  const asCard = changeFormKind(liquid, 'CREDIT_CARD', rememberedCard);
  assert.deepEqual(asCard, {
    id: 2,
    name: 'Bank',
    currencyCode: 'USD',
    openingBalance: '25',
    kind: 'CREDIT_CARD',
    card: rememberedCard,
  });
  assert.equal(inputFromForm(asCard).openingBalance, '-25');

  const backToLiquid = changeFormKind(asCard, 'LIQUID', rememberedCard);
  assert.deepEqual(backToLiquid, {
    id: 2,
    name: 'Bank',
    currencyCode: 'USD',
    openingBalance: '-25',
    kind: 'LIQUID',
  });
  assert.equal(inputFromForm(backToLiquid).openingBalance, '-25');

  const asInvestment = changeFormKind(liquid, 'INVESTMENT', rememberedCard);
  assert.deepEqual(asInvestment, {
    id: 2,
    name: 'Bank',
    currencyCode: 'USD',
    openingBalance: '-25',
    kind: 'INVESTMENT',
  });

  const investmentToCard = changeFormKind(asInvestment, 'CREDIT_CARD', rememberedCard);
  assert.equal(investmentToCard.openingBalance, '25');
  assert.equal(
    changeFormKind(investmentToCard, 'INVESTMENT', rememberedCard).openingBalance,
    '-25',
  );
  assert.equal(changeFormKind(asCard, 'CREDIT_CARD', null), asCard);
});

test('changeFormKind keeps typed opening balance text for a new Account', () => {
  const rememberedCard = { parentAccountId: null, statementDay: 15, dueDay: 1 };
  const draft: AccountForm = {
    name: 'Visa',
    currencyCode: 'BDT',
    openingBalance: '25.50',
    kind: 'LIQUID',
  };

  const asCard = changeFormKind(draft, 'CREDIT_CARD', rememberedCard);
  assert.deepEqual(asCard, {
    name: 'Visa',
    currencyCode: 'BDT',
    openingBalance: '25.50',
    kind: 'CREDIT_CARD',
    card: rememberedCard,
  });

  const backToLiquid = changeFormKind(asCard, 'LIQUID', rememberedCard);
  assert.deepEqual(backToLiquid, {
    name: 'Visa',
    currencyCode: 'BDT',
    openingBalance: '25.50',
    kind: 'LIQUID',
  });

  const asInvestment = changeFormKind(backToLiquid, 'INVESTMENT', rememberedCard);
  assert.equal(asInvestment.openingBalance, '25.50');
});
