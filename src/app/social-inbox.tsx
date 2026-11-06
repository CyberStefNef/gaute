import Settings from 'lucide-react-native/icons/settings';
import { Icon } from '@/components/ui/icon';
import { activityTime } from '@/lib/activity-time';
import { useNow } from '@/lib/use-now';
import { useState } from 'react';
import { router } from 'expo-router';
import { useSocial, useSocialQuery } from '@/lib/social-context';
import { useTranslation } from '@/lib/language';
import { EmptyNote, Screen, ScreenHeader, ScreenScroll } from '@/components/screen';
import { SocialEntry } from '@/components/social-entry';
import { Text } from '@/components/ui/text';
import { Button } from '@/components/ui/button';
import { MenuListItem } from '@/components/ui/menu-list';
import { api } from '../../convex/_generated/api';

export default function SocialInbox() {
  const { t } = useTranslation();
  return (
    <Screen>
      <ScreenHeader
        title={t('Inbox')}
        fallback="/friends"
        action={
          <Button
            variant="ghost"
            size="icon"
            accessibilityLabel={t('Friends notification settings')}
            onPress={() => router.push('/social-notifications')}
          >
            <Icon as={Settings} size={20} />
          </Button>
        }
      />
      <ScreenScroll>
        <SocialEntry>
          <Inbox />
        </SocialEntry>
      </ScreenScroll>
    </Screen>
  );
}
function Inbox() {
  const { backend } = useSocial(),
    { t, locale } = useTranslation();
  const now = useNow();
  const inbox = useSocialQuery(api.social.inbox, {}),
    [error, setError] = useState('');
  return (
    <>
      {error || inbox.error ? (
        <Text accessibilityRole="alert">{t(error || inbox.error)}</Text>
      ) : null}
      {inbox.data === undefined && !inbox.error ? (
        <Text accessibilityLiveRegion="polite" className="text-sm text-muted-foreground">
          {t('Loading…')}
        </Text>
      ) : null}
      {inbox.data?.length === 0 && !inbox.error ? (
        <EmptyNote>{t('No updates yet.')}</EmptyNote>
      ) : null}
      {inbox.data?.map((item) => (
        <MenuListItem
          divider

          key={item.id}
          unread={!item.read}
          title={t(
            item.kind === 'friend-accepted'
              ? '%{v0} accepted your friend invitation'
              : item.kind === 'event-invite'
                ? 'Private event invitation from %{v0}'
                : item.kind === 'check-in'
                  ? 'Shared check-in from %{v0}'
                  : item.kind === 'event-reminder'
                    ? 'Private event reminder from %{v0}'
                    : item.kind === 'event-response'
                      ? 'Event response from %{v0}'
                      : 'Event update from %{v0}',
            { v0: item.displayName },
          )}
          description={activityTime(item.createdAt, now.getTime(), locale)}
          onPress={() => {
            void backend!
              .mutation(api.social.readInbox, { id: item.id })
              .catch((value) => setError(value.message));
            if (item.eventId)
              router.push({ pathname: '/event/[id]', params: { id: item.eventId } });
            else if (item.venueId)
              router.push({ pathname: '/venue/[id]', params: { id: item.venueId } });
            else router.push('/friends');
          }}
        />
      ))}
    </>
  );
}
