import { TabFocusProvider } from '@/lib/screen-focus';
import { ReportsScreen } from '@/features/reports';

export default function ReportsTab() {
  return (
    <TabFocusProvider>
      <ReportsScreen />
    </TabFocusProvider>
  );
}
