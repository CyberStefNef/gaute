import { PendingInvitationsNotice } from './group-friend-invites';
import { EmptyNote } from './screen';
import { friendRows, socialActivity, type ActivityItem } from '@/lib/social-activity';
import UserRoundPlus from 'lucide-react-native/icons/user-round-plus';
import { useAppTheme } from '@/lib/appearance';
import { View } from 'react-native';
import { useSocialQuery } from '@/lib/social-context';
import { useTranslation } from '@/lib/language';
import { useNow } from '@/lib/use-now';
import { api } from '../../convex/_generated/api';
import { SocialIntent } from './social-intent';
import { SocialEntry } from './social-entry';
import { Button } from './ui/button';
import { PersonAvatar } from './person-avatar';
import { activityTime } from '@/lib/activity-time';
import { Text } from './ui/text';
import { useAppNavigation } from '@/lib/use-app-navigation';

export function FriendsHub() {
  return (
    <View className="gap-4">
      <SocialEntry>
        <PendingInvitationsNotice />
        <FriendActivity />
      </SocialEntry>
    </View>
  );
}
function FriendActivity() {
  const navigation = useAppNavigation();
  const { t, locale } = useTranslation();
  const { colors } = useAppTheme();
  const presence = useSocialQuery(api.social.presence, {});
  const intents = useSocialQuery(api.social.friendIntents, {});
  const inbox = useSocialQuery(api.social.inbox, {});
  const now = useNow();
  const loading = [presence, intents, inbox].some(
    (query) => query.data === undefined && !query.error,
  );
  const rows = friendRows(
    socialActivity(
      {
        presence: presence.data ?? [],
        intents: intents.data ?? [],
        inbox: inbox.data ?? [],
      },
      now.getTime(),
    ),
  );
  const errors = [presence.error, intents.error, inbox.error].filter(Boolean);
  return (
    <>
      <SocialIntent />
      <Button
        variant="ghost"
        size="sm"
        className="self-start"
        onPress={() => navigation.open('/manage-friends')}
      >
        <UserRoundPlus size={18} color={colors.primary} />
        <Text>{t('Manage friends')}</Text>
      </Button>
      {errors.map((error, index) => (
        <Text key={index} accessibilityRole="alert">
          {t(error!)}
        </Text>
      ))}
      {loading ? (
        <Text accessibilityLiveRegion="polite" className="min-h-12 text-sm text-muted-foreground">
          {t('Loading…')}
        </Text>
      ) : !rows.length ? (
        <EmptyNote>{t('No shared activity yet.')}</EmptyNote>
      ) : null}
      {/* Plain rows, one per friend: the feed is a list of people, not a stack of cards. */}
      {!loading && rows.length ? (
        <View>
          {rows.map((row) => (
            <View key={row.personId} className="flex-row gap-3 border-b border-border py-3">
              <PersonAvatar name={row.displayName} />
              <View className="min-w-0 flex-1 gap-1">
                <View className="flex-row items-center gap-2">
                  <Text numberOfLines={1} className="min-w-0 flex-1 font-semibold">
                    {row.displayName}
                  </Text>
                  <Text className="text-xs text-muted-foreground">
                    {activityTime(row.at, now.getTime(), locale)}
                  </Text>
                </View>
                <ActivityDetail item={row.latest} personId={row.personId} now={now.getTime()} />
                {row.earlier > 0 ? (
                  <Button
                    variant="link"
                    size="sm"
                    className="h-auto self-start px-0 py-1"
                    onPress={() => navigation.open('/social-inbox')}
                  >
                    <Text className="text-xs">{t('Earlier updates')}</Text>
                  </Button>
                ) : null}
              </View>
            </View>
          ))}
        </View>
      ) : null}
    </>
  );
}
function ActivityDetail({
  item,
  personId,
  now,
}: {
  item: ActivityItem;
  personId: string;
  now: number;
}) {
  const navigation = useAppNavigation();
  const { t } = useTranslation();
  if (item.kind === 'event')
    return (
      <View className="gap-2">
        <Text className="text-sm">
          {t(
            item.update === 'event-invite'
              ? 'Invited you to a plan'
              : item.update === 'event-response'
                ? 'Replied to your plan'
                : item.update === 'event-reminder'
                  ? 'Plan reminder'
                  : 'Updated a plan',
          )}
        </Text>
        <Button
          variant="secondary"
          size="sm"
          className="self-start"
          onPress={() => navigation.open({ pathname: '/event/[id]', params: { id: item.eventId } })}
        >
          <Text>{t('View plan')}</Text>
        </Button>
      </View>
    );
  if (item.kind === 'friend')
    return <Text className="text-sm">{t('Friend invitation accepted')}</Text>;
  return (
    <View className="gap-2">
      <Text className="text-sm">
        {item.kind === 'check-in'
          ? t(item.active ? 'Checked in at %{v0}' : 'Shared visit at %{v0}', { v0: item.venueName })
          : item.status === 'available'
            ? t('Up for a beer tonight')
            : t('Heading to %{v0}', { v0: item.venueName || t('Decide later') })}
      </Text>
      {item.kind === 'intent' && item.eta && item.eta < now ? (
        <Text className="text-sm text-muted-foreground">{t('Arrival estimate passed')}</Text>
      ) : null}
      <View className="flex-row flex-wrap gap-2">
        {item.venueId ? (
          <Button
            variant="secondary"
            size="sm"
            onPress={() =>
              navigation.open({ pathname: '/venue/[id]', params: { id: item.venueId! } })
            }
          >
            <Text>{t('Open place')}</Text>
          </Button>
        ) : null}
        <Button
          variant="secondary"
          size="sm"
          onPress={() =>
            navigation.open({
              pathname: '/ask-friends',
              params: { personId, ...(item.venueId ? { venueId: item.venueId } : {}) },
            })
          }
        >
          <Text>{t('Invite to meet')}</Text>
        </Button>
      </View>
    </View>
  );
}
