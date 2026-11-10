import { GroupFriendInvitations } from '@/components/group-friend-invites';
import Settings from 'lucide-react-native/icons/settings';
import { Icon } from '@/components/ui/icon';
import { activityTime } from '@/lib/activity-time';
import { useNow } from '@/lib/use-now';
import { useState } from 'react';
import { View } from 'react-native';
import { useSocial, useSocialQuery } from '@/lib/social-context';
import { useTranslation } from '@/lib/language';
import { EmptyNote, Screen, ScreenHeader, ScreenScroll } from '@/components/screen';
import { SocialEntry } from '@/components/social-entry';
import { Text } from '@/components/ui/text';
import { Button } from '@/components/ui/button';
import { MenuListItem } from '@/components/ui/menu-list';
import { api } from '../../convex/_generated/api';
import { useAppNavigation } from '@/lib/use-app-navigation';
import { useStore } from '@/lib/store';
import { useShallow } from 'zustand/react/shallow';

export default function SocialInbox() {
  const navigation = useAppNavigation();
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
            accessibilityLabel={t('Notification settings')}
            onPress={() => navigation.open('/social-notifications')}
          >
            <Icon as={Settings} size={20} />
          </Button>
        }
      />
      <ScreenScroll>
        <GroupActivity />
        <SocialEntry>
          <Inbox />
        </SocialEntry>
      </ScreenScroll>
    </Screen>
  );
}
function Inbox() {
  const navigation = useAppNavigation();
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
      <GroupFriendInvitations />
      {inbox.data
        ?.filter((item) => !item.groupInvitation)
        .map((item) => (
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
                navigation.open({
                  pathname: '/event/[id]',
                  params: { id: item.eventId },
                });
              else if (item.venueId)
                navigation.open({
                  pathname: '/venue/[id]',
                  params: { id: item.venueId },
                });
              else navigation.open('/friends');
            }}
          />
        ))}
    </>
  );
}

/** Updates from the group you are in, shown with the personal updates below. */
function GroupActivity() {
  const navigation = useAppNavigation();
  const { t, locale } = useTranslation();
  const s = useStore(
    useShallow((state) => ({
      items: state.groupNotifications,
      read: state.notificationsReadRevision,
      readNotifications: state.readNotifications,
      shared: state.shared,
      readonly: state.readonly,
    })),
  );
  const [error, setError] = useState('');
  if (!s.shared || s.readonly || !s.items.length) return null;
  const unread = s.items.filter((n) => n.revision > s.read).length;
  const markRead = (revision: number) =>
    s.readNotifications(revision).catch((e: unknown) => {
      setError(e instanceof Error ? e.message : 'Could not update notifications. Try again.');
    });
  return (
    <>
      <View className="flex-row items-center gap-2">
        <Text accessibilityRole="header" className="min-w-0 flex-1 text-lg font-semibold">
          {t('Group activity')}
        </Text>
        {!!unread && (
          <Button
            variant="ghost"
            size="sm"
            onPress={() => void markRead(Math.max(...s.items.map((n) => n.revision)))}
          >
            <Text>{t('Mark all read')}</Text>
          </Button>
        )}
      </View>
      {!!error && <Text accessibilityRole="alert">{t(error)}</Text>}
      {[...s.items].reverse().map((n) => (
        <MenuListItem
          divider
          key={n.id}
          unread={n.revision > s.read}
          title={t(
            n.kind === 'come-here'
              ? '%{name} wants you to join them at %{venue}.'
              : '%{name} checked in at %{venue}.',
            { name: n.memberName, venue: n.venueName },
          )}
          description={new Date(n.createdAt).toLocaleString(locale, {
            month: 'short',
            day: 'numeric',
            hour: '2-digit',
            minute: '2-digit',
          })}
          onPress={() => {
            if (n.revision > s.read) void markRead(n.revision);
            navigation.open({
              pathname: '/explore',
              params: { venue: n.venueId },
            });
          }}
        />
      ))}
    </>
  );
}
