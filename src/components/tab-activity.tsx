import { Activity, createContext, useContext, type ReactNode } from 'react';
import { Platform, View } from 'react-native';
import type { JSTabsProps } from 'expo-router/js-tabs';

const SelectedTabContext = createContext<string | undefined>(undefined);
const TabSelectedContext = createContext(true);

// Use this navigator's selection: inherited focus also blurs the selected tab
// when a transparent sheet opens above it, though the tab must remain visible.
export const tabActivityLayout: NonNullable<JSTabsProps['layout']> = ({ state, children }) => (
  <SelectedTabContext.Provider value={state.routes[state.index]?.key}>
    {children}
  </SelectedTabContext.Provider>
);

function TabSelection({
  route,
  children,
}: Parameters<NonNullable<JSTabsProps['screenLayout']>>[0]) {
  const selected = useContext(SelectedTabContext) === route.key;
  return <TabSelectedContext.Provider value={selected}>{children}</TabSelectedContext.Provider>;
}

// Scope suspension to resources that support effect reconnection. In RN 0.88,
// VirtualizedList clears its pending batch on unmount without resetting the
// timer marker, so hiding a whole list in Activity can strand its first batch.
export function TabActivity({ children }: { children: ReactNode }) {
  const selected = useContext(TabSelectedContext);
  // Web MapLibre owns its canvas in an effect. Keep that canvas through switches.
  // Unselected web tabs stay laid out behind the selected one, so the map keeps
  // its size; it skips its own work instead (see useTabSelected).
  if (Platform.OS === 'web') return children;
  return (
    <Activity mode={selected ? 'visible' : 'hidden'}>
      <View style={{ flex: 1 }}>{children}</View>
    </Activity>
  );
}

/** Whether this tab is the selected one; true outside tabs and beneath sheets. */
export function useTabSelected() {
  return useContext(TabSelectedContext);
}

export const tabScreenLayout: NonNullable<JSTabsProps['screenLayout']> = (props) => (
  <TabSelection {...props} />
);
