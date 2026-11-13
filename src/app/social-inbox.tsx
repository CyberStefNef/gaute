import { GroupFriendInvitations } from '@/components/group-friend-invites';
import Settings from 'lucide-react-native/icons/settings';
import InboxIcon from 'lucide-react-native/icons/inbox';
import { Icon } from '@/components/ui/icon';
import { activityTime } from '@/lib/activity-time';
import { useNow } from '@/lib/use-now';
import { useEffect, useState } from 'react';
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
  // Opening the inbox reads it: the header badge clears, while rows that were
  // new on arrival keep their marker for the rest of this visit.
  const unreadIds = inbox.data?.filter((item) => !item.read).map((item) => item.id) ?? [];
  const [newOnOpen, setNewOnOpen] = useState<ReadonlySet<string>>(() => new Set());
  if (unreadIds.some((id) => !newOnOpen.has(id)))
    setNewOnOpen(new Set([...newOnOpen, ...unreadIds]));
  const unreadKey = unreadIds.join();
  useEffect(() => {
    if (!unreadKey || !backend) return;
    backend.mutation(api.social.readAllInbox, {}).catch((value: Error) => setError(value.message));
  }, [unreadKey, backend]);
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
      {inbox.data
        ?.filter((item) => !item.groupInvitation)
        .map((item) => (
          <MenuListItem
            divider

            key={item.id}
            unread={!item.read || newOnOpen.has(item.id)}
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
  // As with personal updates, opening the inbox reads group activity; rows keep
  // their unread marker against the revision that was read on arrival.
  const [readOnOpen] = useState(s.read);
  const latest = s.items.reduce((max, n) => Math.max(max, n.revision), 0);
  const { readNotifications } = s;
  const canRead = s.shared && !s.readonly;
  useEffect(() => {
    if (!canRead || latest <= s.read) return;
    readNotifications(latest).catch((e: unknown) => {
      setError(e instanceof Error ? e.message : 'Could not update notifications. Try again.');
    });
  }, [canRead, latest, s.read, readNotifications]);
  if (!s.shared || s.readonly || !s.items.length) return null;
  const isNew = (revision: number) => revision > Math.min(readOnOpen, s.read);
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
          unread={isNew(n.revision)}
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
