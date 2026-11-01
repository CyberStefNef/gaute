import { Tabs, TabList, TabSlot, TabTrigger } from 'expo-router/ui';
import { TAB_ORDER, TAB_PATHS } from '@/lib/navigation';
import { useSocial } from '@/lib/social-context';

export default function TabLayout() {
  const { enabled } = useSocial();
  return (
    <Tabs
      options={{ backBehavior: 'history' }}
      style={{ flex: 1, minHeight: 0, height: '100%', overflow: 'hidden' }}
    >
      <TabSlot
        style={{
          flexGrow: 1,
          flexShrink: 1,
          flexBasis: 0,
          height: 0,
          minHeight: 0,
          overflow: 'hidden',
        }}
      />
      <TabList style={{ display: 'none' }}>
        {TAB_ORDER.filter((tab) => tab !== 'friends' || enabled).map((tab) => (
          <TabTrigger key={tab} name={tab} href={TAB_PATHS[tab]} />
        ))}
      </TabList>
    </Tabs>
  );
}
