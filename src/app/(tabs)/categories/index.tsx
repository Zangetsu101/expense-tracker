import { TabFocusProvider } from '@/lib/screen-focus';
import { CategoriesScreen } from '@/features/categories';

export default function CategoriesTab() {
  return (
    <TabFocusProvider>
      <CategoriesScreen />
    </TabFocusProvider>
  );
}
