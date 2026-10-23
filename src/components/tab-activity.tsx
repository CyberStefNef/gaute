import { Activity, createContext, useContext } from 'react';
import { Platform, View } from 'react-native';
import type { JSTabsProps } from 'expo-router/js-tabs';

const SelectedTabContext = createContext<string | undefined>(undefined);

// Use this navigator's selection: inherited focus also blurs the selected tab
// when a transparent sheet opens above it, though the tab must remain visible.
export const tabActivityLayout: NonNullable<JSTabsProps['layout']> = ({ state, children }) => (
  <SelectedTabContext.Provider value={state.routes[state.index]?.key}>
    {children}
  </SelectedTabContext.Provider>
);

function TabActivity({ route, children }: Parameters<NonNullable<JSTabsProps['screenLayout']>>[0]) {
  const selected = useContext(SelectedTabContext) === route.key;
  // Web MapLibre owns its canvas in an effect. Keep that canvas through switches.
  if (Platform.OS === 'web') return children;
  return (
    <Activity mode={selected ? 'visible' : 'hidden'}>
      <View style={{ flex: 1 }}>{children}</View>
    </Activity>
  );
}

export const tabScreenLayout: NonNullable<JSTabsProps['screenLayout']> = (props) => (
  <TabActivity {...props} />
);
