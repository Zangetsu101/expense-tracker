import { createContext, use, type ReactNode } from 'react';
import { useIsFocused } from 'expo-router';

/** Whether the enclosing tab screen is focused. Defaults to true outside navigation (e.g. unit tests). */
const ScreenFocusContext = createContext(true);

export function useScreenFocused() {
  return use(ScreenFocusContext);
}

export function TabFocusProvider({ children }: { children: ReactNode }) {
  const focused = useIsFocused();
  return <ScreenFocusContext value={focused}>{children}</ScreenFocusContext>;
}
