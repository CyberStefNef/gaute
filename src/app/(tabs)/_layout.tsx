import { Tabs } from 'expo-router/js-tabs';
import { AppTabBar } from '@/components/app-tab-bar';
import { tabActivityLayout, tabScreenLayout } from '@/components/tab-activity';

export default function TabLayout() {
  return (
    <Tabs
      layout={tabActivityLayout}
      screenLayout={tabScreenLayout}
      backBehavior="history"
      screenOptions={{ headerShown: false, animation: 'none', lazy: true }}
      tabBar={(props) => <AppTabBar {...props} />}
    >
      <Tabs.Screen name="explore" />
      <Tabs.Screen name="prices" />
      <Tabs.Screen name="tonight" />
    </Tabs>
  );
}
