import { useState } from 'react';
import { Host, ModalBottomSheet, RNHostView } from '@expo/ui/jetpack-compose';
import { animateContentSize } from '@expo/ui/jetpack-compose/modifiers';
import type { AppSheetProps } from './app-sheet';
import { theme } from '../theme';

// Critically damped spring (Spring.DampingRatioNoBouncy = 1.0); stiffness sits
// between Compose's animateContentSize default (400) and ModifierRegistry's (1500).
const animateSizeModifiers = [animateContentSize(1, 800)];

export function AppSheet({ children, pending, onDismiss }: AppSheetProps) {
  // RNHostView.kt initializes childSizeState to IntSize.Zero before Yoga's first
  // layout pass and applies caller modifiers outside sizingModifier. Enabling
  // animateContentSize only after the first non-zero layout avoids an unwanted
  // 0 -> initialHeight animation when the sheet opens.
  const [laidOut, setLaidOut] = useState(false);

  return (
    <Host style={{ position: 'absolute' }} pointerEvents="none">
      <ModalBottomSheet
        onDismissRequest={onDismiss}
        skipPartiallyExpanded
        sheetGesturesEnabled={!pending}
        properties={{ shouldDismissOnBackPress: !pending, shouldDismissOnClickOutside: !pending }}
        containerColor={theme.colors.surface}
      >
        <RNHostView
          matchContents
          modifiers={laidOut ? animateSizeModifiers : undefined}
          onLayout={(event) => {
            if (
              !laidOut &&
              event.nativeEvent.layout.width > 0 &&
              event.nativeEvent.layout.height > 0
            ) {
              setLaidOut(true);
            }
          }}
        >
          {children}
        </RNHostView>
      </ModalBottomSheet>
    </Host>
  );
}
