declare module 'react-native/Libraries/Components/ScrollView/ScrollViewStickyHeader' {
  import type { ComponentType } from 'react';
  import type { ScrollViewProps } from 'react-native';

  type StickyHeader = NonNullable<ScrollViewProps['StickyHeaderComponent']>;
  const ScrollViewStickyHeader: StickyHeader extends ComponentType<infer Props>
    ? ComponentType<Props>
    : never;
  export default ScrollViewStickyHeader;
}
