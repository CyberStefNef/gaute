import { socialActivity, type ActivityItem } from '@/lib/social-activity';
import UserRoundPlus from 'lucide-react-native/icons/user-round-plus';
import { useAppTheme } from '@/lib/appearance';
import { View } from 'react-native';
import { router } from 'expo-router';
import { useSocialQuery } from '@/lib/social-context';
import { useTranslation } from '@/lib/language';
import { useNow } from '@/lib/use-now';
import { api } from '../../convex/_generated/api';
import { SocialIntent } from './social-intent';
import { SocialEntry } from './social-entry';
import { Button } from './ui/button';
import { Card } from './ui/card';
import { Text } from './ui/text';

export function FriendsHub() {
  return (
    <View className="gap-4">
      <SocialEntry>
        <FriendActivity />
      </SocialEntry>
    </View>
  );
}
function FriendActivity() {
  const { t, locale } = useTranslation();
  const { colors } = useAppTheme();
  const presence = useSocialQuery(api.social.presence, {});
  const intents = useSocialQuery(api.social.friendIntents, {});
  const inbox = useSocialQuery(api.social.inbox, {});
  const now = useNow();
  const loading = [presence, intents, inbox].some(
    (query) => query.data === undefined && !query.error,
  );
  const activity = socialActivity(
    {
      presence: presence.data ?? [],
      intents: intents.data ?? [],
      inbox: inbox.data ?? [],
    },
    now.getTime(),
  );
  const errors = [presence.error, intents.error, inbox.error].filter(Boolean);
  return (
    <>
      <SocialIntent />
      <Button
        variant="ghost"
        size="sm"
        className="self-start"
        onPress={() => router.push('/manage-friends')}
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
      ) : !activity.length ? (
        <Text className="min-h-12">{t('No shared activity yet.')}</Text>
      ) : null}
      {!loading &&
        activity.map((group) => (
          <Card key={group.key} className="gap-3 p-4">
            <Text className="font-semibold">{group.displayName}</Text>
            <Text className="text-xs text-muted-foreground">
              {new Date(group.at).toLocaleString(locale)}
            </Text>
            {group.items.map((item) => (
              <ActivityDetail
                key={item.kind}
                item={item}
                personId={group.personId}
                now={now.getTime()}
              />
            ))}
          </Card>
        ))}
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
  const { t } = useTranslation();
  if (item.kind === 'event')
    return (
      <Button
        variant="ghost"
        className="justify-start"
        onPress={() => router.push({ pathname: '/event/[id]', params: { id: item.eventId } })}
      >
        <Text>
          {t(
            item.update === 'event-invite'
              ? 'Private event invitation'
              : item.update === 'event-response'
                ? 'Event response'
                : item.update === 'event-reminder'
                  ? 'Event reminder'
                  : 'Event updated',
          )}
        </Text>
      </Button>
    );
  if (item.kind === 'friend') return <Text>{t('Friend invitation accepted')}</Text>;
  return (
    <View className="gap-2">
      <Text>
        {item.kind === 'check-in'
          ? t(item.active ? 'Checked in at %{v0}' : 'Shared visit at %{v0}', { v0: item.venueName })
          : item.status === 'available'
            ? t('Up for a beer tonight')
            : t('Heading to %{v0}', { v0: item.venueName || t('Decide later') })}
      </Text>
      {item.kind === 'intent' && item.eta && item.eta < now ? (
        <Text>{t('Arrival estimate passed')}</Text>
      ) : null}
      {item.venueId ? (
        <Button
          variant="ghost"
          className="self-start"
          size="sm"
          onPress={() => router.push({ pathname: '/venue/[id]', params: { id: item.venueId! } })}
        >
          <Text>{t('Open place')}</Text>
        </Button>
      ) : null}
      <Button
        variant="ghost"
        className="justify-start"
        onPress={() =>
          router.push({
            pathname: '/ask-friends',
            params: { personId, ...(item.venueId ? { venueId: item.venueId } : {}) },
          })
        }
      >
        <Text>{t('Invite to meet')}</Text>
      </Button>
    </View>
  );
}
