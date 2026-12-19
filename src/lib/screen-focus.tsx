import { createContext, use, type ReactNode } from 'react';
import { useIsFocused } from 'expo-router';

const ScreenFocusContext = createContext(true);

export function useScreenFocused() {
  return use(ScreenFocusContext);
}

export function TabFocusProvider({ children }: { children: ReactNode }) {
  const focused = useIsFocused();
  return <ScreenFocusContext value={focused}>{children}</ScreenFocusContext>;
}
