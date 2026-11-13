import { Tabs } from 'expo-router/js-tabs';
import { tabActivityLayout, tabScreenLayout } from '@/components/tab-activity';

// AppPrimaryNavigation renders the bar at the root so it stays on detail screens.
export default function TabLayout() {
  return (
    <Tabs
      layout={tabActivityLayout}
      screenLayout={tabScreenLayout}
      backBehavior="history"
      screenOptions={{ headerShown: false, animation: 'none', lazy: true }}
      tabBar={() => null}
    >
      <Tabs.Screen name="explore" />
      <Tabs.Screen name="prices" />
      <Tabs.Screen name="tonight" />
      <Tabs.Screen name="activity" />
      <Tabs.Screen name="community" />
    </Tabs>
  );
}
