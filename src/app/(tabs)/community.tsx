import { useRef } from 'react';
import { View, type ViewInstance } from 'react-native';
import { useLocalSearchParams, useRouter } from 'expo-router';
import { Screen, ScreenScroll } from '@/components/screen';
import { SocialTabHeader } from '@/components/social-tab-header';
import { FriendsHub } from '@/components/friends-hub';
import { SocialHub } from '@/components/social-hub';
import { ToggleGroup, ToggleGroupItem } from '@/components/ui/toggle-group';
import { Text } from '@/components/ui/text';
import { ActivityFeed } from '@/components/activity-feed';
import { SocialEntry } from '@/components/social-entry';
import { useTranslation } from '@/lib/language';
import { useTourTarget } from '@/components/use-tour-target';

export default function Community() {
  const { section } = useLocalSearchParams<{ section?: string }>();
  const router = useRouter();
  const { t } = useTranslation();
  const sections = useRef<ViewInstance>(null);
  useTourTarget('community-sections', sections);
  // Saved routes moved into Activity; old `routes` links land there.
  const selected =
    section === 'events'
      ? 'events'
      : section === 'activity' || section === 'routes'
        ? 'activity'
        : 'friends';
  return (
    <Screen scope="community">
      <SocialTabHeader title="Community" />
      <ScreenScroll companionScope="community" contentContainerStyle={{ paddingTop: 0 }}>
        <View ref={sections} collapsable={false} className="mb-2">
          <ToggleGroup
            type="single"
            variant="default"
            size="lg"
            className="w-full rounded-none border-b border-border"
            value={selected}
            onValueChange={(value) => {
              if (value) router.setParams({ section: value });
            }}
          >
            {(['friends', 'activity', 'events'] as const).map((value) => (
              <ToggleGroupItem
                key={value}
                value={value}
                className={`h-11 flex-1 rounded-none border-b-2 bg-transparent active:bg-secondary web:hover:bg-secondary ${selected === value ? 'border-primary' : 'border-transparent'}`}
              >
                <Text className={selected === value ? 'text-primary' : 'text-muted-foreground'}>
                  {t(
                    value === 'friends' ? 'Friends' : value === 'activity' ? 'Activity' : 'Events',
                  )}
                </Text>
              </ToggleGroupItem>
            ))}
          </ToggleGroup>
        </View>
        {selected === 'events' ? (
          <SocialHub />
        ) : selected === 'activity' ? (
          <SocialEntry requireName={false}>
            <ActivityFeed />
          </SocialEntry>
        ) : (
          <FriendsHub />
        )}
      </ScreenScroll>
    </Screen>
  );
}
