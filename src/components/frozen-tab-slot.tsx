import { cloneElement } from 'react';
import { TabSlot, defaultTabsSlotRender, type TabSlotProps } from 'expo-router/ui';
import type { ScreenProps } from 'react-native-screens';

const renderTab: NonNullable<TabSlotProps['renderFn']> = (descriptor, options) => {
  const screen = defaultTabsSlotRender(descriptor, options);
  // Freeze only activityState=0 siblings. The selected tab remains visible
  // underneath transparent stack sheets, even when its parent loses focus.
  return screen ? cloneElement<ScreenProps>(screen, { freezeOnBlur: true }) : screen;
};

export function FrozenTabSlot(props: Omit<TabSlotProps, 'renderFn'>) {
  return <TabSlot {...props} renderFn={renderTab} />;
}
