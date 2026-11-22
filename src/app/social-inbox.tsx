import { JoinRequests } from '@/components/open-evenings';
import { GroupFriendInvitations } from '@/components/group-friend-invites';
import Settings from 'lucide-react-native/icons/settings';
import InboxIcon from 'lucide-react-native/icons/inbox';
import { Icon } from '@/components/ui/icon';
import { activityTime } from '@/lib/activity-time';
import { useNow } from '@/lib/use-now';
import { useState } from 'react';
import { View } from 'react-native';
import { useSocial, useSocialQuery } from '@/lib/social-context';
import { useTranslation } from '@/lib/language';
import { EmptyState, Screen, ScreenHeader, ScreenScroll } from '@/components/screen';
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
        fallback="/activity"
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
        <View className="gap-6">
          <GroupActivity />
          <SocialEntry requireName={false}>
            <Inbox />
          </SocialEntry>
        </View>
      </ScreenScroll>
    </Screen>
  );
}
function Inbox() {
  const navigation = useAppNavigation();
  const { backend } = useSocial(),
    { t, locale } = useTranslation();
  const now = useNow();
  const hasGroupActivity = useStore(
    (state) => state.shared && !state.readonly && state.groupNotifications.length > 0,
  );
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
      {inbox.data?.length === 0 && !inbox.error && !hasGroupActivity ? (
        <EmptyState
          title={t('No updates yet')}
          description={t('Invitations and updates from friends will appear here.')}
          icon={<Icon as={InboxIcon} size={22} className="text-primary" />}
        />
      ) : null}
      {hasGroupActivity && !!inbox.data?.length ? (
        <Text accessibilityRole="header" className="text-lg font-semibold">
          {t('Friends and plans')}
        </Text>
      ) : null}
      <GroupFriendInvitations />
      <JoinRequests />
      {inbox.data
        ?.filter((item) => !item.groupInvitation && item.kind !== 'join-request')
        .map((item) => (
          <MenuListItem
            divider

            key={item.id}
            unread={!item.read}
            title={t(
              // Each row is a sentence about a person, in the app's plan vocabulary.
              item.kind === 'friend-accepted'
                ? '%{v0} accepted your friend invitation'
                : item.kind === 'event-invite'
                  ? '%{v0} invited you to a plan'
                  : item.kind === 'check-in'
                    ? '%{v0} checked in'
                    : item.kind === 'event-reminder'
                      ? 'Reminder for %{v0}’s plan'
                      : item.kind === 'event-response'
                        ? '%{v0} replied to your plan'
                        : item.kind === 'join-approved'
                          ? '%{v0} accepted your request to join'
                          : item.kind === 'join-declined'
                            ? 'Request not accepted'
                            : item.kind === 'cheer'
                              ? '%{v0} cheered your evening'
                              : '%{v0} updated a plan',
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
              else if (item.kind === 'cheer') navigation.open('/activity');
              else if (item.kind === 'join-approved' || item.kind === 'join-declined')
                navigation.open({ pathname: '/community', params: { section: 'events' } });
              else navigation.open('/community');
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
    <View className="gap-1">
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
    </View>
  );
}
