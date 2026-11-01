import { useLocalSearchParams } from 'expo-router';
import { useTranslation } from '@/lib/language';
import { Screen, ScreenHeader, ScreenScroll } from '@/components/screen';
import { SocialEntry } from '@/components/social-entry';
import { EventDetails } from '@/components/event-details';
import type { Id } from '../../../convex/_generated/dataModel';

export default function EventPage() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const { t } = useTranslation();
  return (
    <Screen>
      <ScreenHeader title={t('Plan')} />
      <ScreenScroll>
        <SocialEntry>
          <EventDetails key={id} id={id as Id<'privateEvents'>} />
        </SocialEntry>
      </ScreenScroll>
    </Screen>
  );
}
