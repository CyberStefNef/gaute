import { View } from 'react-native';
import Footprints from 'lucide-react-native/icons/footprints';
import { useShallow } from 'zustand/react/shallow';
import { publishedActivity } from '@/lib/social-activity';
import { useSocialQuery } from '@/lib/social-context';
import { useStore } from '@/lib/store';
import { useNow } from '@/lib/use-now';
import { useTranslation } from '@/lib/language';
import { useAppNavigation } from '@/lib/use-app-navigation';
import { useAppTheme } from '@/lib/appearance';
import { activityTime } from '@/lib/activity-time';
import { api } from '../../convex/_generated/api';
import { PersonAvatar } from './person-avatar';
import { EmptyState } from './screen';
import { ActivityDetail } from './friends-hub';
import { Text } from './ui/text';
import { Button } from './ui/button';

export function ActivityFeed() {
  const { t, locale } = useTranslation();
  const { colors } = useAppTheme();
  const navigation = useAppNavigation();
  const now = useNow();
  const presence = useSocialQuery(api.social.presence, {});
  const inbox = useSocialQuery(api.social.inbox, {});
  const { sharedRoutes, groupMembers } = useStore(
    useShallow((state) => ({ sharedRoutes: state.sharedRoutes, groupMembers: state.groupMembers })),
  );
  const visits = publishedActivity(
    { presence: presence.data ?? [], inbox: inbox.data ?? [] },
    now.getTime(),
  );
  const feed = [
    ...visits.map((visit) => ({
      kind: 'visit' as const,
      key: 'visit:' + visit.key,
      at: visit.at,
      visit,
    })),
    ...sharedRoutes.map((route) => ({
      kind: 'route' as const,
      key: 'route:' + route.id,
      at: Date.parse(route.createdAt),
      route,
    })),
  ].sort((a, b) => b.at - a.at || a.key.localeCompare(b.key));
  const errors = [presence.error, inbox.error].filter(Boolean);
  const loading = [presence, inbox].some((value) => value.data === undefined && !value.error);
  return (
    <View>
      {errors.map((error, index) => (
        <Text key={index} accessibilityRole="alert">
          {t(error!)}
        </Text>
      ))}
      {loading ? (
        <Text className="text-sm text-muted-foreground">{t('Loading…')}</Text>
      ) : !feed.length && !errors.length ? (
        <EmptyState
          title={t('No shared activity yet')}
          description={t('Shared visits and routes will appear here.')}
        >
          <Button variant="secondary" size="sm" onPress={() => navigation.open('/community')}>
            <Text>{t('Find friends')}</Text>
          </Button>
        </EmptyState>
      ) : null}
      {!loading &&
        feed.map((item) => {
          const name =
            item.kind === 'visit'
              ? item.visit.displayName
              : groupMembers.find((member) => member.id === item.route.createdByMemberId)?.name ||
                t('Your group');
          return (
            <View key={item.key} className="flex-row gap-3 border-b border-border py-3">
              <PersonAvatar name={name} />
              <View className="min-w-0 flex-1 gap-2">
                <View className="flex-row items-center gap-2">
                  <Text numberOfLines={1} className="min-w-0 flex-1 font-semibold">
                    {name}
                  </Text>
                  <Text className="text-xs text-muted-foreground">
                    {activityTime(item.at, now.getTime(), locale)}
                  </Text>
                </View>
                {item.kind === 'visit' ? (
                  <ActivityDetail
                    item={item.visit.items[0]}
                    personId={item.visit.personId}
                    now={now.getTime()}
                  />
                ) : (
                  <>
                    <Text className="text-sm text-muted-foreground">
                      {t('Shared a route with your group')}
                    </Text>
                    <Button
                      variant="outline"
                      className="h-auto justify-start py-3"
                      onPress={() =>
                        navigation.open({ pathname: '/route', params: { saved: item.route.id } })
                      }
                    >
                      <Footprints size={18} color={colors.primary} />
                      <Text className="min-w-0 flex-1 text-left">{item.route.name}</Text>
                    </Button>
                  </>
                )}
              </View>
            </View>
          );
        })}
    </View>
  );
}
