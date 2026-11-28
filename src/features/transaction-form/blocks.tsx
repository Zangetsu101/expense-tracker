import type { ReactNode } from 'react';
import { Host, Switch } from '@expo/ui';
import { Text, View } from 'react-native';
import { AccountChoices, AccountChoicesSkeleton } from '@/components/entry-choices';
import { FormInput, JoinedChoice } from '@/components/form-controls';
import { QuickAddDate } from '@/components/quick-add-date';
import { CategoryChoicesSkeleton, QuickSelectCategory } from '@/components/quick-select-category';
import { accountsQuery } from '@/lib/account-queries';
import type { Account } from '@/lib/database';
import type { LendingAction } from '@/lib/ledger';
import { theme } from '@/theme';
import { ChoicesSection } from './choices-section';
import { categoriesQuery } from './queries';
import { TransferBillChoices } from './transfer-bill-choices';

const c = theme.colors;

export function Label({ children }: { children: string }) {
  return <Text style={{ color: c.muted, fontSize: 12 }}>{children}</Text>;
}

export function Hint({ children }: { children: ReactNode }) {
  return <Text style={{ color: c.muted }}>{children}</Text>;
}

type AccountSelection = {
  label: string;
  id?: number;
  onSelect: (account: Account) => void;
};

export function AccountBlock({
  account,
  destination,
  incoming,
  currency,
  currencyReason,
  disabled,
  onPreset,
}: {
  account: AccountSelection;
  destination?: AccountSelection;
  incoming: boolean;
  currency?: string;
  currencyReason?: string;
  disabled: boolean;
  onPreset?: (amount: number) => void;
}) {
  return (
    <View style={{ gap: 10 }}>
      <Label>{account.label}</Label>
      <ChoicesSection
        options={accountsQuery()}
        label="accounts"
        pending={
          <>
            <AccountChoicesSkeleton />
            {destination && (
              <>
                <Label>{destination.label}</Label>
                <AccountChoicesSkeleton />
              </>
            )}
          </>
        }
      >
        {(accounts) => {
          const eligible = currency
            ? accounts.filter((item) => item.currencyCode === currency)
            : accounts;
          const destinations = accounts.filter((item) => item.id !== account.id);
          return (
            <>
              <View
                accessibilityLabel={incoming ? 'Destination account' : 'Source account'}
                style={{ gap: 10 }}
              >
                <AccountChoices
                  accounts={eligible}
                  selectedId={account.id}
                  disabled={disabled}
                  onSelect={(id) => {
                    const selected = eligible.find((item) => item.id === id);
                    if (selected) account.onSelect(selected);
                  }}
                />
                {!eligible.length && (
                  <Hint>
                    {currency
                      ? `Create a ${currency} account in Accounts.`
                      : 'Create an account in the Accounts tab before adding a transaction.'}
                  </Hint>
                )}
              </View>
              {destination && (
                <View accessibilityLabel="Transfer destination" style={{ gap: 10 }}>
                  <Label>{destination.label}</Label>
                  <AccountChoices
                    accounts={destinations}
                    selectedId={destination.id}
                    disabled={disabled}
                    onSelect={(id) => {
                      const selected = destinations.find((item) => item.id === id);
                      if (selected) destination.onSelect(selected);
                    }}
                  />
                  {onPreset && (
                    <TransferBillChoices
                      destination={destinations.find((item) => item.id === destination.id)}
                      disabled={disabled}
                      onPreset={onPreset}
                    />
                  )}
                  {!destinations.length && (
                    <Hint>
                      No other account. Create one in Accounts or choose a different source.
                    </Hint>
                  )}
                </View>
              )}
            </>
          );
        }}
      </ChoicesSection>
      {!!currencyReason && <Hint>{currencyReason}</Hint>}
    </View>
  );
}

export function CategoryBlock({
  kind,
  selectedId,
  selectedName,
  orderedIds,
  disabled,
  onSelect,
}: {
  kind: 'EXPENSE' | 'INCOME';
  selectedId?: number;
  selectedName?: string | null;
  orderedIds?: number[];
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
        <QuickSelectCategory
          categories={categories}
          orderedIds={orderedIds}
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
  account?: Account;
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

export function DetailsBlock({
  date,
  note,
  tags,
  disabled,
  minimumDate,
  maximumDate,
  onDate,
  onNote,
  onTags,
}: {
  date: Date;
  note: string;
  tags?: string;
  disabled: boolean;
  minimumDate?: Date;
  maximumDate?: Date;
  onDate: (date: Date) => void;
  onNote: (note: string) => void;
  onTags?: (tags: string) => void;
}) {
  const bound = minimumDate ?? maximumDate;
  return (
    <View style={{ gap: 12 }}>
      <Label>Date</Label>
      <QuickAddDate
        value={date}
        onChange={onDate}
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
      <Label>Note · optional</Label>
      <FormInput
        accessibilityLabel="Note"
        placeholder="Add a note"
        value={note}
        onChangeText={onNote}
        editable={!disabled}
      />
      {onTags && (
        <>
          <Label>Tags · optional</Label>
          <FormInput
            accessibilityLabel="Tags, separated by commas"
            placeholder="Comma-separated tags"
            value={tags}
            onChangeText={onTags}
            editable={!disabled}
          />
        </>
      )}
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
