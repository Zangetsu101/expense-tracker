import { TabFocusProvider } from '@/lib/screen-focus';
import { AccountsScreen } from '@/features/accounts';

export default function AccountsTab() {
  return (
    <TabFocusProvider>
      <AccountsScreen />
    </TabFocusProvider>
  );
}
