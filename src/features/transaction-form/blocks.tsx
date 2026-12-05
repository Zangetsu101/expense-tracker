import type { ReactNode } from 'react';
import { Host, Switch } from '@expo/ui';
import { Text, View } from 'react-native';
import { AccountChoices, AccountChoicesSkeleton } from '@/components/entry-choices';
import { FormInput, JoinedChoice } from '@/components/form-controls';
import { QuickAddDate } from '@/components/quick-add-date';
import { CategoryChoicesSkeleton } from '@/components/quick-select-category';
import { accountsQuery } from '@/lib/account-queries';
import type { ActiveAccount } from '@/lib/account-archive';
import type { Account } from '@/lib/database';
import type { LendingAction } from '@/lib/ledger';
import { theme } from '@/theme';
import { ChoicesSection } from './choices-section';
import { categoriesQuery, type CategoryScope } from './queries';
import { RankedCategoryChoices } from './ranked-category-choices';
import { TransferBillChoices } from './transfer-bill-choices';

const c = theme.colors;

export function Label({ children }: { children: string }) {
  return <Text style={{ color: c.muted, fontSize: 12 }}>{children}</Text>;
}

export function Hint({ children }: { children: ReactNode }) {
  return <Text style={{ color: c.muted }}>{children}</Text>;
}

export function AccountsSection({
  pending,
  children,
}: {
  pending?: ReactNode;
  children: (accounts: ActiveAccount[]) => ReactNode;
}) {
  return (
    <ChoicesSection
      options={accountsQuery()}
      label="accounts"
      pending={pending ?? <AccountChoicesSkeleton />}
    >
      {children}
    </ChoicesSection>
  );
}

export function AccountField({
  accounts,
  selectedId,
  label,
  incoming,
  currency,
  currencyReason,
  disabled,
  onSelect,
}: {
  accounts: ActiveAccount[];
  selectedId?: number;
  label: string;
  incoming: boolean;
  currency?: string;
  currencyReason?: string;
  disabled: boolean;
  onSelect: (account: ActiveAccount) => void;
}) {
  const eligible = currency ? accounts.filter((item) => item.currencyCode === currency) : accounts;
  return (
    <View
      accessibilityLabel={incoming ? 'Destination account' : 'Source account'}
      style={{ gap: 10 }}
    >
      <Label>{label}</Label>
      <AccountChoices>
        {eligible.map((account) => (
          <AccountChoices.Chip
            key={account.id}
            account={account}
            selected={account.id === selectedId}
            disabled={disabled}
            onPress={() => onSelect(account)}
          />
        ))}
      </AccountChoices>
      {!eligible.length && (
        <Hint>
          {currency
            ? `Create a ${currency} account in Accounts.`
            : 'Create an account in the Accounts tab before adding a transaction.'}
        </Hint>
      )}
      {!!currencyReason && <Hint>{currencyReason}</Hint>}
    </View>
  );
}

export function TransferDestinationField({
  accounts,
  sourceId,
  selectedId,
  label,
  disabled,
  onSelect,
  onPreset,
}: {
  accounts: ActiveAccount[];
  sourceId?: number;
  selectedId?: number;
  label: string;
  disabled: boolean;
  onSelect: (account: ActiveAccount) => void;
  onPreset?: (amount: number) => void;
}) {
  const destinations = accounts.filter((item) => item.id !== sourceId);
  return (
    <View accessibilityLabel="Transfer destination" style={{ gap: 10 }}>
      <Label>{label}</Label>
      <AccountChoices>
        {destinations.map((account) => (
          <AccountChoices.Chip
            key={account.id}
            account={account}
            selected={account.id === selectedId}
            disabled={disabled}
            onPress={() => onSelect(account)}
          />
        ))}
      </AccountChoices>
      {onPreset && (
        <TransferBillChoices
          destination={destinations.find((item) => item.id === selectedId)}
          disabled={disabled}
          onPreset={onPreset}
        />
      )}
      {!destinations.length && (
        <Hint>No other account. Create one in Accounts or choose a different source.</Hint>
      )}
    </View>
  );
}

export function AccountFieldSkeleton({ label }: { label: string }) {
  return (
    <View style={{ gap: 10 }}>
      <Label>{label}</Label>
      <AccountChoicesSkeleton />
    </View>
  );
}

export function CategoryBlock({
  kind,
  selectedId,
  selectedName,
  scope,
  amountMinor,
  disabled,
  onSelect,
}: {
  kind: 'EXPENSE' | 'INCOME';
  selectedId?: number;
  selectedName?: string | null;
  /** With a scope, the Categories of similar past amounts come first. */
  scope?: CategoryScope;
  amountMinor?: number;
  disabled: boolean;
  onSelect: (id: number) => void;
}) {
  const label = kind === 'EXPENSE' ? 'expense' : 'income';
  return (
    <ChoicesSection
      key={kind}
      pending={<CategoryChoicesSkeleton />}
      selection={selectedName && <Label>{`Category · ${selectedName}`}</Label>}
      options={categoriesQuery(kind)}
      label={`${label} categories`}
    >
      {(categories) => (
        <RankedCategoryChoices
          scope={scope}
          amountMinor={amountMinor}
          categories={categories}
          selectedId={selectedId}
          disabled={disabled}
          emptyMessage={`Create an ${label} category in Settings before saving.`}
          onSelect={onSelect}
        />
      )}
    </ChoicesSection>
  );
}

export const principalActions = [
  { value: 'LEND', label: 'Lend' },
  { value: 'BORROW', label: 'Borrow' },
] as const;
export const repaymentActions = [
  { value: 'RECEIVE_REPAYMENT', label: 'They paid back' },
  { value: 'REPAY', label: 'I paid back' },
] as const;

export function LendingActions({
  action,
  incoming,
  account,
  disabled,
  onChange,
}: {
  action: LendingAction;
  incoming: boolean;
  account?: Pick<Account, 'name'>;
  disabled: boolean;
  onChange: (action: LendingAction) => void;
}) {
  return (
    <View style={{ gap: 10 }}>
      <Label>What happened</Label>
      <JoinedChoice<LendingAction>
        value={action}
        options={principalActions}
        disabled={disabled}
        onChange={onChange}
      />
      <JoinedChoice<LendingAction>
        value={action}
        options={repaymentActions}
        disabled={disabled}
        onChange={onChange}
      />
      <Hint>
        {incoming ? 'Money into' : 'Money out of'} {account?.name ?? 'the selected account'}.
        Excluded from spending reports.
      </Hint>
    </View>
  );
}

export function isIncomingMovement(
  kind: 'EXPENSE' | 'INCOME' | 'REIMBURSEMENT' | 'TRANSFER' | 'LENDING' | 'WRITE_OFF' | 'PERSON',
  action?: LendingAction,
) {
  return (
    kind === 'INCOME' ||
    kind === 'REIMBURSEMENT' ||
    ((kind === 'LENDING' || kind === 'PERSON') &&
      (action === 'BORROW' || action === 'RECEIVE_REPAYMENT'))
  );
}

export function defaultReimbursementPayer(
  shares: readonly { personId: number; leftMinor: number }[],
): { payer: number | null | undefined; leftMinor?: number } {
  if (!shares.length) return { payer: null };
  const owing = shares.filter((share) => share.leftMinor > 0);
  if (owing.length === 1) return { payer: owing[0].personId, leftMinor: owing[0].leftMinor };
  return { payer: undefined };
}

export function accountCurrencyReason({
  expenseCurrency,
  splitCurrency,
  hasSavedSplit,
}: {
  expenseCurrency?: string;
  splitCurrency?: string;
  hasSavedSplit?: boolean;
}) {
  if (expenseCurrency) return `Accounts in ${expenseCurrency} match the linked expense.`;
  if (!splitCurrency) return undefined;
  return hasSavedSplit
    ? `Currency stays ${splitCurrency} for a split or reimbursed expense.`
    : `Currency stays ${splitCurrency} while this expense is split.`;
}

export function DateField({
  date,
  disabled,
  minimumDate,
  maximumDate,
  onChange,
}: {
  date: Date;
  disabled: boolean;
  minimumDate?: Date;
  maximumDate?: Date;
  onChange: (date: Date) => void;
}) {
  const bound = minimumDate ?? maximumDate;
  return (
    <View style={{ gap: 10 }}>
      <Label>Date</Label>
      <QuickAddDate
        value={date}
        onChange={onChange}
        disabled={disabled}
        minimumDate={minimumDate}
        maximumDate={maximumDate}
      />
      {bound && (
        <Hint>
          {minimumDate ? 'On or after' : 'On or before'}{' '}
          {bound.toLocaleDateString(undefined, { dateStyle: 'medium' })} (
          {minimumDate ? 'date of linked expense' : 'earliest linked reimbursement'}).
        </Hint>
      )}
    </View>
  );
}

export function NoteField({
  value,
  disabled,
  onChange,
}: {
  value: string;
  disabled: boolean;
  onChange: (note: string) => void;
}) {
  return (
    <View style={{ gap: 10 }}>
      <Label>Note · optional</Label>
      <FormInput
        accessibilityLabel="Note"
        placeholder="Add a note"
        value={value}
        onChangeText={onChange}
        editable={!disabled}
      />
    </View>
  );
}

export function TagsField({
  value,
  disabled,
  onChange,
}: {
  value: string;
  disabled: boolean;
  onChange: (tags: string) => void;
}) {
  return (
    <View style={{ gap: 10 }}>
      <Label>Tags · optional</Label>
      <FormInput
        accessibilityLabel="Tags, separated by commas"
        placeholder="Comma-separated tags"
        value={value}
        onChangeText={onChange}
        editable={!disabled}
      />
    </View>
  );
}

export function ReportExclusion({
  excluded,
  inherited,
  disabled,
  onChange,
}: {
  excluded: boolean;
  inherited: boolean;
  disabled: boolean;
  onChange: (excluded: boolean) => void;
}) {
  return (
    <View style={{ gap: 8 }}>
      <Host colorScheme="dark" style={{ width: '100%', height: 56 }}>
        <Switch
          label="Exclude from reports"
          value={inherited || excluded}
          onValueChange={onChange}
          disabled={disabled || inherited}
        />
      </Host>
      {inherited && <Hint>Excluded from reports, like the linked expense.</Hint>}
    </View>
  );
}
