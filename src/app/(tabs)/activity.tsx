import { Screen, ScreenScroll } from '@/components/screen';
import { SocialTabHeader } from '@/components/social-tab-header';
import { SocialEntry } from '@/components/social-entry';
import { ActivityFeed } from '@/components/activity-feed';

export default function Activity() {
  return (
    <Screen scope="activity">
      <SocialTabHeader title="Activity" />
      <ScreenScroll companionScope="activity" contentContainerStyle={{ paddingTop: 4 }}>
        <SocialEntry requireName={false}>
          <ActivityFeed />
        </SocialEntry>
      </ScreenScroll>
    </Screen>
  );
}
