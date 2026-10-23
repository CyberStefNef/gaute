import { useShallow } from 'zustand/react/shallow';
import { useCatalogueData } from '@/lib/catalogue-provider';
import { useAppNavigation } from '@/lib/use-app-navigation';
import { useTranslation } from '@/lib/language';
import { Card } from '@/components/ui/card';
import React, { useEffect, useMemo, useState } from 'react';
import { ActivityIndicator, View } from 'react-native';
import { Screen, ScreenHeader, ScreenScroll } from '@/components/screen';
import MapPin from 'lucide-react-native/icons/map-pin';
import RefreshCw from 'lucide-react-native/icons/refresh-cw';
import { Text } from '@/components/ui/text';
import { Button } from '@/components/ui/button';
import QueueRouteMap from '@/components/queue-route-map';
import { ExpandableMap } from '@/components/expandable-map';
import { useStore } from '@/lib/store';
import { plannedBars } from '@/lib/tonight';
import { cityAtPosition } from '@/lib/cities';
import { useCitiesRevision } from '@/lib/use-cities-revision';
import {
  queueVisits,
  queueRouteKey,
  queueRoutePoints,
  walkQueue,
  type QueueVisit,
} from '@/lib/queue-route';
import { walkingClient, type RoutePlace, type WalkingRoute } from '@/lib/routes';

export default function QueueMapScreen() {
  const citiesRevision = useCitiesRevision();
  const appNavigation = useAppNavigation();
  const { t } = useTranslation();
  const { plan, ready, groupCurrentVenueId, groupCurrentVenueName, groupTravel, shared } = useStore(
    useShallow((state) => ({
      plan: state.plan,
      ready: state.ready,
      groupCurrentVenueId: state.groupCurrentVenueId,
      groupCurrentVenueName: state.groupCurrentVenueName,
      groupTravel: state.groupTravel,
      shared: state.shared,
    })),
  );
  const catalogue = useCatalogueData();
  const visits = useMemo(() => {
    void citiesRevision;
    return queueVisits(
      plannedBars(plan).map((entry) => ({ ...entry.bar, done: entry.done })),
      catalogue.venues,
    );
  }, [plan, catalogue.venues, citiesRevision]);
  const signature = queueRouteKey(visits),
    points = useMemo(() => queueRoutePoints(signature), [signature]);
  const [retry, setRetry] = useState(0);
  const open = (visit: QueueVisit) =>
    appNavigation.open({ pathname: '/venue/[id]', params: { id: visit.venueId } });
  return (
    <Screen>
      <ScreenHeader title={t('Queue map')} fallback="/tonight" backLabel={t('Back')} />
      {!ready ? (
        <ActivityIndicator accessibilityLabel={t('Loading queue')} color="#6A0DAD" />
      ) : (
        <ScreenScroll>
          {shared && (
            <Button
              variant="outline"
              className="mb-3 h-auto min-h-14 justify-start"
              accessibilityLabel={t('View tonight’s stops')}
              onPress={() =>
                appNavigation.open({ pathname: '/tonight', params: { section: 'plan' } })
              }
            >
              <Text>
                {groupTravel
                  ? t('On the way to %{venue}', { venue: groupTravel.venueName })
                  : groupCurrentVenueName
                    ? t('Here now') + ' · ' + groupCurrentVenueName
                    : t('Tonight’s journey')}
              </Text>
            </Button>
          )}
          {!visits.length ? (
            <View className="items-center rounded-2xl border border-dashed border-border p-8">
              <MapPin size={32} color="#75647D" />
              <Text className="mt-3 font-semibold">{t('No bars in Tonight')}</Text>
              <Button className="mt-4" onPress={() => appNavigation.open('/tonight', 'replace')}>
                <Text>{t('Back')}</Text>
              </Button>
            </View>
          ) : (
            <>
              <Text className="mb-2 text-sm text-muted-foreground">
                {t('barVisitCount', { count: visits.length })}
              </Text>
              {points.length ? (
                <QueueWalk
                  key={signature + '-' + retry}
                  points={points}
                  visits={visits}
                  currentVenueId={groupTravel ? undefined : groupCurrentVenueId}
                  onVisit={open}
                  onRetry={() => setRetry((n) => n + 1)}
                />
              ) : (
                <Text className="mb-2 text-sm text-muted-foreground">
                  {t('No locations are available for these bars.')}
                </Text>
              )}
              {visits.some((v) => v.latitude === null) && (
                <Text className="my-4 text-sm leading-6 text-muted-foreground">
                  {t('missingLocationCount', {
                    count: visits.filter((v) => v.latitude === null).length,
                  })}
                </Text>
              )}
              {visits.map((visit) => {
                const done = visit.beers.filter((b) => b.done).length;
                return (
                  <Card
                    key={visit.key}
                    className={
                      'gap-0 ' +
                      ('mt-3 rounded-2xl border bg-card p-4 ' +
                        (!groupTravel && visit.venueId === groupCurrentVenueId
                          ? 'border-amber-500'
                          : 'border-border'))
                    }
                  >
                    <View className="flex-row items-start gap-3">
                      <View
                        className={
                          'h-9 w-9 items-center justify-center rounded-full ' +
                          (done === visit.beers.length ? 'bg-muted' : 'bg-primary')
                        }
                      >
                        <Text
                          className={
                            done === visit.beers.length
                              ? 'font-bold'
                              : 'font-bold text-primary-foreground'
                          }
                        >
                          {visit.number}
                        </Text>
                      </View>
                      <View className="flex-1">
                        <Button
                          variant="ghost"
                          className="h-auto min-h-11 items-start justify-start px-0 py-2"
                          onPress={() => open(visit)}
                        >
                          <Text className="font-semibold">{visit.name}</Text>
                        </Button>
                        {!groupTravel && visit.venueId === groupCurrentVenueId && (
                          <View className="mt-2 self-start rounded-full bg-accent px-2 py-1">
                            <Text className="text-xs font-semibold text-primary">
                              {t('Here now')}
                            </Text>
                          </View>
                        )}
                        {!!visit.address && (
                          <Text className="mt-1 text-xs text-muted-foreground">
                            {visit.address}
                          </Text>
                        )}
                        <Text className="mt-2 text-xs text-muted-foreground">
                          {done === visit.beers.length ? t('Visited') : t('Planned')}
                          {visit.latitude === null ? t(' · No location') : ''}
                        </Text>
                      </View>
                    </View>
                  </Card>
                );
              })}
              <Text className="mt-5 text-xs text-muted-foreground">
                {t('Walking time excludes stops')}
              </Text>
            </>
          )}
        </ScreenScroll>
      )}
    </Screen>
  );
}
function QueueWalk({
  points,
  visits,
  currentVenueId,
  onVisit,
  onRetry,
}: {
  points: RoutePlace[];
  visits: QueueVisit[];
  currentVenueId?: string;
  onVisit: (visit: QueueVisit) => void;
  onRetry: () => void;
}) {
  const { t, number } = useTranslation();
  const citiesRevision = useCitiesRevision();
  const [result, setResult] = useState<{
    walk?: WalkingRoute;
    error?: string;
    loading: boolean;
  }>({ loading: points.length > 1 });
  useEffect(() => {
    void citiesRevision;
    const controller = new AbortController();
    void walkQueue(points, walkingClient, controller.signal)
      .then((walk) => {
        if (!controller.signal.aborted) setResult({ walk, loading: false });
      })
      .catch((error) => {
        if (!controller.signal.aborted)
          setResult({
            error: error instanceof Error ? error.message : 'Walking directions are unavailable.',
            loading: false,
          });
      });
    return () => controller.abort();
  }, [points, citiesRevision]);
  const mixedCities =
    new Set(points.map((point) => point.city ?? cityAtPosition(point)?.id)).size > 1;
  return (
    <>
      <ExpandableMap title={t('Queue map')}>
        {({ expanded, close }) => (
          <QueueRouteMap
            expanded={expanded}
            visits={visits}
            currentVenueId={currentVenueId}
            walk={result.walk}
            onVisit={(visit) => {
              close();
              onVisit(visit);
            }}
          />
        )}
      </ExpandableMap>
      {result.loading && (
        <View className="mt-3 flex-row items-center gap-2">
          <ActivityIndicator size="small" color="#6A0DAD" />
          <Text className="text-sm text-muted-foreground">
            {t('Finding the walk in queue order…')}
          </Text>
        </View>
      )}
      {result.walk && (
        <Text className="mt-3 font-semibold">
          {number(result.walk.distance / 1000)} km · {Math.ceil(result.walk.duration / 60)}{' '}
          {t('min walking')}
        </Text>
      )}
      {points.length === 1 && (
        <Text className="mt-3 text-sm text-muted-foreground">
          {t('One mapped bar. Add another bar for walking directions.')}
        </Text>
      )}
      {!!result.error && (
        <View className="mt-3">
          <Text className="text-sm text-muted-foreground">
            {mixedCities ? t(result.error) : t('Route unavailable. Showing bar locations.')}
          </Text>
          {!mixedCities && (
            <Button variant="outline" className="mt-3 self-start" onPress={onRetry}>
              <RefreshCw size={16} color="#6A0DAD" />
              <Text>{t('Retry walking directions')}</Text>
            </Button>
          )}
        </View>
      )}
    </>
  );
}
