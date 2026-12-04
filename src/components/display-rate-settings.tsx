import { useState, type ReactNode } from 'react';
import { queryOptions, useSuspenseQuery } from '@tanstack/react-query';
import { listManagedAccounts } from '@/lib/accounts';
import { byMainCurrency, mainCurrencyOf } from '@/lib/currency';
import { displayRateSetting, formatDisplayRate } from '@/lib/display-rate';
import { getDisplayRate } from '@/lib/display-rate-store';
import { DisplayRateSheet } from './display-rate-sheet';
import { QueryBoundary } from './query-error-boundary';
import { SettingsGroup, SettingsRow } from './settings-controls';

const label = 'Display Rate';

function displayRateSettingQuery() {
  return queryOptions({
    queryKey: ['settings', 'displayRate'],
    queryFn: async () => {
      const [allAccounts, rate] = await Promise.all([listManagedAccounts(), getDisplayRate()]);
      const accounts = allAccounts.filter((account) => !account.archived);
      const mainCurrency = mainCurrencyOf(accounts);
      const currencies = [...new Set(accounts.map((account) => account.currencyCode))].sort(
        byMainCurrency(mainCurrency),
      );
      return { currencies, mainCurrency, rate };
    },
  });
}

function CurrenciesGroup({ children }: { children: ReactNode }) {
  return <SettingsGroup title="Currencies">{children}</SettingsGroup>;
}

export function DisplayRateSettings() {
  return (
    <QueryBoundary
      pending={
        <CurrenciesGroup>
          <SettingsRow first label={label} pendingValue disabled onPress={() => {}} />
        </CurrenciesGroup>
      }
      error={(retry) => (
        <CurrenciesGroup>
          <SettingsRow
            first
            label={label}
            description="Could not read the rate."
            value="Retry"
            warning
            onPress={retry}
          />
        </CurrenciesGroup>
      )}
    >
      <DisplayRateRow />
    </QueryBoundary>
  );
}

function DisplayRateRow() {
  const { currencies, mainCurrency, rate } = useSuspenseQuery(displayRateSettingQuery()).data;
  const [open, setOpen] = useState(false);
  const setting = displayRateSetting(currencies, mainCurrency, rate);
  if (setting.kind === 'hidden') return null;
  const unused = setting.kind === 'active' && currencies.length === 2 ? setting.unused : [];
  let description = `Combines ${currencies.join(' and ')} totals`;
  if (setting.kind === 'disabled')
    description = `Home combines two Currencies only. Your accounts use ${currencies.join(', ')}.`;
  else if (currencies.length < 2)
    description = 'Your accounts use one Currency. Home does not use this rate.';
  else if (unused.length) description = `No account uses ${unused.join(', ')}`;
  return (
    <CurrenciesGroup>
      <SettingsRow
        first
        label={label}
        description={description}
        value={rate ? formatDisplayRate(rate) : 'Not set'}
        warning={unused.length > 0}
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
    </CurrenciesGroup>
  );
}
