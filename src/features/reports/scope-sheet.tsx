import { router } from 'expo-router';
import { AccountSheet } from '@/components/account-sheet';
import { isActiveAccount } from '@/lib/account-archive';
import type { ManagedAccount } from '@/lib/accounts';
import { SegmentedSwitch } from './view.tsx';

/** The account picker of a Reports page: "All accounts", then each active Account. */
export function ScopeSheet({
  accounts,
  accountId,
  onSelect,
  onDismiss,
}: {
  accounts: ManagedAccount[];
  accountId: number | undefined;
  onSelect: (accountId: number | undefined) => void;
  onDismiss: () => void;
}) {
  return (
    <AccountSheet
      onAddAccount={() => {
        onDismiss();
        router.push('/accounts');
      }}
      onDismiss={onDismiss}
    >
      <AccountSheet.Option
        name="All accounts"
        selected={accountId === undefined}
        onPress={() => onSelect(undefined)}
      />
      {accounts.filter(isActiveAccount).map((item) => (
        <AccountSheet.Option
          key={item.id}
          name={item.name}
          detail={item.currencyCode}
          favorite={!!item.isFavorite}
          selected={accountId === item.id}
          onPress={() => onSelect(item.id)}
        />
      ))}
    </AccountSheet>
  );
}

/** The switch between the Currencies of the scope. It shows only when the scope has two or more. */
export function ScopeCurrencySwitch({
  currencies,
  currency,
  onSelect,
}: {
  currencies: string[];
  currency: string;
  onSelect: (currency: string) => void;
}) {
  if (currencies.length < 2) return null;
  return (
    <SegmentedSwitch
      options={currencies.map((code) => ({ value: code, text: code, label: `Show ${code}` }))}
      selected={currency}
      onSelect={onSelect}
    />
  );
}
