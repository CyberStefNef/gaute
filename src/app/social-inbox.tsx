import { JoinRequests } from '@/components/open-evenings';
import { GroupFriendInvitations } from '@/components/group-friend-invites';
import Settings from 'lucide-react-native/icons/settings';
import InboxIcon from 'lucide-react-native/icons/inbox';
import { Icon } from '@/components/ui/icon';
import { activityTime } from '@/lib/activity-time';
import { useNow } from '@/lib/use-now';
import { useCallback, useState } from 'react';
import { useFocusEffect } from 'expo-router';
import { useAppActive } from '@/lib/use-app-active';
import type { Id } from '../../convex/_generated/dataModel';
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
  // Viewing the inbox reads what it shows: the header badge clears, while rows
  // that were new keep their marker until opened or until the inbox closes.
  const unreadIds = inbox.data?.filter((item) => !item.read).map((item) => item.id) ?? [];
  const [newOnOpen, setNewOnOpen] = useState<ReadonlySet<string>>(() => new Set());
  const [opened, setOpened] = useState<ReadonlySet<string>>(() => new Set());
  if (unreadIds.some((id) => !newOnOpen.has(id)))
    setNewOnOpen(new Set([...newOnOpen, ...unreadIds]));
  const unreadKey = unreadIds.join();
  const active = useAppActive();
  // The stack keeps the inbox mounted beneath screens opened from it, so it
  // reads only while focused in a visible app.
  useFocusEffect(
    useCallback(() => {
      if (!active || !unreadKey || !backend) return;
      backend
        .mutation(api.social.readInboxItems, {
          ids: unreadKey.split(',') as Id<'socialInbox'>[],
        })
        .catch((value: Error) => setError(value.message));
    }, [active, unreadKey, backend]),
  );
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
            unread={(!item.read || newOnOpen.has(item.id)) && !opened.has(item.id)}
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
              setOpened(new Set([...opened, item.id]));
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
  // As with personal updates, viewing the inbox reads the group activity it
  // shows, and rows that were new keep their marker until the inbox closes.
  const unreadIds = s.items.filter((n) => n.revision > s.read).map((n) => n.id);
  const [newOnOpen, setNewOnOpen] = useState<ReadonlySet<string>>(() => new Set());
  if (unreadIds.some((id) => !newOnOpen.has(id)))
    setNewOnOpen(new Set([...newOnOpen, ...unreadIds]));
  const latest = s.items.reduce((max, n) => Math.max(max, n.revision), 0);
  const { readNotifications } = s;
  const canRead = s.shared && !s.readonly;
  const active = useAppActive();
  useFocusEffect(
    useCallback(() => {
      if (!active || !canRead || latest <= s.read) return;
      readNotifications(latest).catch((e: unknown) => {
        setError(e instanceof Error ? e.message : 'Could not update notifications. Try again.');
      });
    }, [active, canRead, latest, s.read, readNotifications]),
  );
  if (!s.shared || s.readonly || !s.items.length) return null;
  return (
    <View className="gap-1">
      <Text accessibilityRole="header" className="text-lg font-semibold">
        {t('Group activity')}
      </Text>
      {!!error && <Text accessibilityRole="alert">{t(error)}</Text>}
      {[...s.items].reverse().map((n) => (
        <MenuListItem
          divider
          key={n.id}
          unread={n.revision > s.read || newOnOpen.has(n.id)}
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
