import { Tabs, TabList, TabTrigger } from 'expo-router/ui';
import { View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { AppTabButton } from '@/components/app-tab-bar';
import { TAB_PATHS } from '@/lib/navigation';
import { FrozenTabSlot } from '@/components/frozen-tab-slot';

export default function TabLayout() {
  const insets = useSafeAreaInsets();
  return (
    <Tabs
      options={{ backBehavior: 'history' }}
      style={{ flex: 1, minHeight: 0, height: '100%', overflow: 'hidden' }}
    >
      <FrozenTabSlot
        style={{
          flexGrow: 1,
          flexShrink: 1,
          flexBasis: 0,
          height: 0,
          minHeight: 0,
          overflow: 'hidden',
        }}
      />
      <TabList asChild>
        <View
          className="w-full flex-row self-center border-t border-border bg-card"
          style={{
            paddingLeft: insets.left + 8,
            paddingRight: insets.right + 8,
            paddingTop: 4,
            paddingBottom: insets.bottom + 4,
            flexShrink: 0,
          }}
        >
          <View className="hidden flex-1 md:flex" />
          {(['map', 'list', 'tonight'] as const).map((tab) => (
            <TabTrigger key={tab} name={tab} href={TAB_PATHS[tab]} asChild>
              <AppTabButton tab={tab} />
            </TabTrigger>
          ))}
          <View className="hidden flex-1 md:flex" />
        </View>
      </TabList>
    </Tabs>
  );
}
