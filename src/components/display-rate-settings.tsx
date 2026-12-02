import { useState } from 'react';
import { queryOptions, useQuery } from '@tanstack/react-query';
import { listManagedAccounts } from '@/lib/accounts';
import { byMainCurrency, defaultCurrencyCode } from '@/lib/currency';
import { displayRateSetting, formatDisplayRate } from '@/lib/display-rate';
import { getDisplayRate } from '@/lib/display-rate-store';
import { DisplayRateSheet } from './display-rate-sheet';
import { SettingsGroup, SettingsRow } from './settings-controls';

const label = 'Display Rate';

function displayRateSettingQuery() {
  return queryOptions({
    queryKey: ['settings', 'displayRate'],
    queryFn: async () => {
      const [accounts, rate] = await Promise.all([listManagedAccounts(), getDisplayRate()]);
      const favorite = accounts.find((account) => account.isFavorite) ?? accounts[0];
      const mainCurrency = favorite?.currencyCode ?? defaultCurrencyCode;
      const currencies = [...new Set(accounts.map((account) => account.currencyCode))].sort(
        byMainCurrency(mainCurrency),
      );
      return { currencies, mainCurrency, rate };
    },
  });
}

/** The "Currencies" group of Settings. Its row opens the Display Rate sheet. */
export function DisplayRateSettings() {
  const { data, isError, refetch } = useQuery(displayRateSettingQuery());
  const [open, setOpen] = useState(false);
  if (!data)
    return (
      <SettingsGroup title="Currencies">
        <SettingsRow
          first
          label={label}
          description={isError ? 'Could not read the rate.' : undefined}
          value={isError ? 'Retry' : undefined}
          warning={isError}
          pendingValue={!isError}
          disabled={!isError}
          onPress={() => void refetch()}
        />
      </SettingsGroup>
    );
  const { currencies, mainCurrency, rate } = data;
  const setting = displayRateSetting(currencies, mainCurrency, rate);
  if (setting.kind === 'hidden') return null;
  let description = `Combines ${currencies.join(' and ')} totals`;
  if (setting.kind === 'disabled')
    description = `Home combines two Currencies only. Your accounts use ${currencies.join(', ')}.`;
  else if (setting.unused.length) description = `No account uses ${setting.unused.join(', ')}`;
  else if (currencies.length === 1)
    description = 'Your accounts use one Currency. Home does not use this rate.';
  return (
    <SettingsGroup title="Currencies">
      <SettingsRow
        first
        label={label}
        description={description}
        value={rate ? formatDisplayRate(rate) : 'Not set'}
        warning={setting.kind === 'active' && setting.unused.length > 0}
        disabled={setting.kind === 'disabled'}
        onPress={() => setOpen(true)}
      />
      {open && (
        <DisplayRateSheet
          currencies={currencies}
          mainCurrency={mainCurrency}
          rate={rate}
          onClose={() => setOpen(false)}
        />
      )}
    </SettingsGroup>
  );
}
