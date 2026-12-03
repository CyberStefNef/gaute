import { EmptyState } from './screen';
import { friendRows, socialActivity, type ActivityItem } from '@/lib/social-activity';
import Map from 'lucide-react-native/icons/map';
import UserRoundPlus from 'lucide-react-native/icons/user-round-plus';
import { useAppTheme } from '@/lib/appearance';
import { useRef } from 'react';
import { Pressable, View, type ViewInstance } from 'react-native';
import ChevronRight from 'lucide-react-native/icons/chevron-right';
import MapPin from 'lucide-react-native/icons/map-pin';
import type { LucideIcon } from 'lucide-react-native';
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
import { useTourTarget } from './use-tour-target';

export function FriendsHub() {
  return (
    <SocialEntry>
      <FriendActivity />
    </SocialEntry>
  );
}
function FriendActivity() {
  const navigation = useAppNavigation();
  const { t, locale } = useTranslation();
  const { colors } = useAppTheme();
  const friends = useSocialQuery(api.social.friends, {});
  const presence = useSocialQuery(api.social.presence, {});
  const intents = useSocialQuery(api.social.friendIntents, {});
  const now = useNow();
  const rows = friendRows(
    socialActivity(
      { presence: presence.data ?? [], intents: intents.data ?? [], inbox: [] },
      now.getTime(),
    ),
  );
  const status = useRef<ViewInstance>(null),
    manage = useRef<ViewInstance>(null),
    map = useRef<ViewInstance>(null);
  useTourTarget('friends-status', status);
  useTourTarget('manage-friends', manage);
  useTourTarget('friends-map', map);
  const errors = [friends.error, presence.error, intents.error].filter(Boolean);
  const loading = [friends, presence, intents].some(
    (query) => query.data === undefined && !query.error,
  );
  return (
    <View className="gap-0">
      <View ref={status} collapsable={false}>
        <SocialIntent />
      </View>
      {/* Named tools, in the same quiet row Tonight uses for its tools. */}
      <View className="mt-1 flex-row items-center gap-4">
        <Button
          ref={manage}
          variant="ghost"
          size="sm"
          className="min-w-0 flex-1 gap-2 px-0"
          onPress={() => navigation.open('/manage-friends')}
        >
          <UserRoundPlus size={18} color={colors.mutedForeground} />
          <Text>{t('Manage friends')}</Text>
        </Button>
        <Button
          ref={map}
          variant="ghost"
          size="sm"
          className="min-w-0 flex-1 gap-2 px-0"
          onPress={() => navigation.open('/social-map')}
        >
          <Map size={18} color={colors.mutedForeground} />
          <Text>{t('Friends map')}</Text>
        </Button>
      </View>
      {errors.map((error, index) => (
        <Text key={index} accessibilityRole="alert">
          {t(error!)}
        </Text>
      ))}
      {loading ? (
        <Text className="text-sm text-muted-foreground">{t('Loading…')}</Text>
      ) : friends.data?.length === 0 && !errors.length ? (
        <EmptyState title={t('No friends yet')} />
      ) : null}
      {!loading &&
        friends.data?.map((friend) => {
          const row = rows.find((item) => item.personId === friend.id);
          return (
            <View key={friend.id} className="flex-row gap-3 border-b border-border py-3">
              <PersonAvatar name={friend.displayName} />
              <View className="min-w-0 flex-1">
                <View className="flex-row items-center gap-2">
                  <Text numberOfLines={1} className="min-w-0 flex-1 font-semibold">
                    {friend.displayName}
                  </Text>
                  {row && (
                    <Text className="text-xs text-muted-foreground">
                      {activityTime(row.at, now.getTime(), locale)}
                    </Text>
                  )}
                </View>
                {row ? (
                  <ActivityDetail item={row.latest} personId={friend.id} now={now.getTime()} />
                ) : (
                  <Text className="text-sm text-muted-foreground">{t('No shared status')}</Text>
                )}
              </View>
            </View>
          );
        })}
    </View>
  );
}
export function ActivityDetail({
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
      <DetailLink
        label={t(
          item.update === 'event-invite'
            ? 'Invited you to a plan'
            : item.update === 'event-response'
              ? 'Replied to your plan'
              : item.update === 'event-reminder'
                ? 'Plan reminder'
                : 'Updated a plan',
        )}
        hint={t('View plan')}
        onPress={() => navigation.open({ pathname: '/event/[id]', params: { id: item.eventId } })}
      />
    );
  if (item.kind === 'friend')
    return <Text className="text-sm">{t('Friend invitation accepted')}</Text>;
  const sentence =
    item.kind === 'check-in'
      ? t(item.active ? 'Checked in at %{v0}' : 'Shared visit at %{v0}', { v0: item.venueName })
      : item.status === 'available'
        ? t('Up for a beer tonight')
        : t('Heading to %{v0}', { v0: item.venueName || t('Decide later') });
  return (
    <View className="flex-row items-center gap-2">
      {/* The update itself opens the place; one quiet action remains for meeting up. */}
      <View className="min-w-0 flex-1">
        {item.venueId ? (
          <DetailLink
            label={sentence}
            icon={MapPin}
            hint={t('Open place')}
            onPress={() =>
              navigation.open({ pathname: '/venue/[id]', params: { id: item.venueId! } })
            }
          />
        ) : (
          <View className="min-h-11 justify-center">
            <Text className="text-sm">{sentence}</Text>
          </View>
        )}
        {item.kind === 'intent' && item.eta && item.eta < now ? (
          <Text className="text-sm text-muted-foreground">{t('Arrival estimate passed')}</Text>
        ) : null}
      </View>
      <Button
        variant="outline"
        size="sm"
        className="shrink-0"
        onPress={() =>
          navigation.open({
            pathname: '/ask-friends',
            params: { personId, ...(item.venueId ? { venueId: item.venueId } : {}) },
          })
        }
      >
        <Text>{t('Meet up')}</Text>
      </Button>
    </View>
  );
}

/** A tappable update line: the sentence names where it leads. */
export function DetailLink({
  label,
  hint,
  icon: Icon,
  onPress,
}: {
  label: string;
  hint: string;
  icon?: LucideIcon;
  onPress: () => void;
}) {
  const { colors } = useAppTheme();
  return (
    <Pressable
      accessibilityRole="link"
      accessibilityLabel={label}
      accessibilityHint={hint}
      onPress={onPress}
      className="min-h-11 flex-row items-center gap-1.5 self-start active:opacity-70"
    >
      {Icon ? <Icon size={15} color={colors.primary} /> : null}
      <Text className="shrink text-sm font-medium text-primary">{label}</Text>
      <ChevronRight size={15} color={colors.primary} />
    </Pressable>
  );
}
