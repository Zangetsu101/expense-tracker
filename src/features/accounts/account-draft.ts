import {
  cardSettings,
  withKind,
  type AccountKindName,
  type CreditCardSettings,
} from '../../lib/account-kind.ts';
import type { AccountInput, ManagedAccount } from '../../lib/accounts.ts';

export type AccountForm = { id?: number } & AccountInput;

function reverseAmountSign(value: string): string {
  const amount = value.trim();
  return amount.startsWith('-') ? amount.slice(1) : `-${amount.replace(/^\+/, '')}`;
}

export function formFromAccount(account: ManagedAccount): AccountForm {
  const card = cardSettings(account);
  const fields = {
    id: account.id,
    name: account.name,
    currencyCode: account.currencyCode,
    openingBalance: String(
      (card ? -account.openingBalanceMinor : account.openingBalanceMinor) / 100,
    ),
  };
  return withKind(fields, account.kind, card);
}

export function inputFromForm(form: AccountForm): AccountInput {
  return {
    ...form,
    openingBalance:
      form.kind === 'CREDIT_CARD' ? reverseAmountSign(form.openingBalance) : form.openingBalance,
  };
}

export function changeFormKind(
  form: AccountForm,
  kind: AccountKindName,
  card: CreditCardSettings | null = null,
): AccountForm {
  if (kind === form.kind) return form;
  // The opening balance is history, so a kind change on an existing Account must not change it.
  const crossesCard = (kind === 'CREDIT_CARD') !== (form.kind === 'CREDIT_CARD');
  const openingBalance =
    form.id !== undefined && crossesCard
      ? reverseAmountSign(form.openingBalance)
      : form.openingBalance;
  const fields = {
    ...(form.id !== undefined ? { id: form.id } : {}),
    name: form.name,
    currencyCode: form.currencyCode,
    openingBalance,
  };
  return withKind(fields, kind, card);
}
