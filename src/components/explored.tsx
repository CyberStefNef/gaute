import { useEffect, useMemo, useState } from 'react';
import { View } from 'react-native';
import { api } from '../../convex/_generated/api';
import { useCatalogueData } from '@/lib/catalogue-provider';
import { CITIES } from '@/lib/cities';
import type { Catalogue } from '@/lib/domain';
import { exploredByCity, nearestUntried, untriedRows, visitedSet } from '@/lib/explored';
import { useTranslation } from '@/lib/language';
import { getPositionIfGranted } from '@/lib/location';
import { socialMapPoints } from '@/lib/social-map-data';
import { useSocialQuery } from '@/lib/social-context';
import { useAppNavigation } from '@/lib/use-app-navigation';
import { ExpandableMap } from './expandable-map';
import { SocialMap } from './lazy-maps';
import { SettingToggle } from './setting-toggle';
import { Button } from './ui/button';
import { Text } from './ui/text';

const selectVenues = (catalogue: Catalogue) => catalogue.venues;
const cityName = (id: string) =>
  Object.hasOwn(CITIES, id) ? CITIES[id as keyof typeof CITIES].localName : id;

/**
 * How many of each city's bars you have tried, and where the untried ones are.
 * Private, and a plain count: no score, no streak.
 */
export function Explored() {
  const { t, number } = useTranslation();
  const navigation = useAppNavigation();
  const venues = useCatalogueData(selectVenues);
  const ids = useSocialQuery(api.social.visitedVenues, {});
  const [showUntried, setShowUntried] = useState(false);
  const [here, setHere] = useState<{ latitude: number; longitude: number } | null>(null);
  useEffect(() => {
    let live = true;
    // Never asks for permission: only uses location already granted.
    void getPositionIfGranted()
      .then((position) => live && setHere(position))
      .catch(() => undefined);
    return () => {
      live = false;
    };
  }, []);
  const visited = useMemo(() => visitedSet(ids.data ?? []), [ids.data]);
  const cities = useMemo(() => exploredByCity(visited, venues), [visited, venues]);
  const nearest = useMemo(
    () => (here ? nearestUntried(venues, visited, here) : null),
    [here, venues, visited],
  );
  const points = useMemo(
    () =>
      showUntried
        ? socialMapPoints(
            [
              ...untriedRows(venues, visited, new Set(cities.map((row) => row.city))),
              ...[...visited].map((venueId) => ({
                venueId,
                venueName: null,
                kind: 'visit' as const,
              })),
            ],
            venues,
          )
        : [],
    [showUntried, venues, visited, cities],
  );
  if (!cities.length) return null;
  const legend = t('Purple: your places · grey: not tried yet');
  return (
    <View className="gap-2 border-b border-border py-3">
      <Text accessibilityRole="header" className="font-semibold">
        {t('Explored')}
      </Text>
      {cities.map((row) => (
        <View key={row.city} className="gap-1">
          <Text className="text-sm">
            {t('%{v0}: %{v1} of %{v2} bars', {
              v0: cityName(row.city),
              v1: number(row.visited),
              v2: number(row.total),
            })}
          </Text>
          <View
            className="h-1.5 overflow-hidden rounded-full bg-muted"
            accessibilityElementsHidden
            importantForAccessibility="no-hide-descendants"
          >
            <View
              className="h-full rounded-full bg-primary"
              style={{ width: `${Math.max(2, (row.visited / row.total) * 100)}%` }}
            />
          </View>
        </View>
      ))}
      {nearest ? (
        <Button
          variant="outline"
          size="sm"
          className="h-auto self-start py-2"
          onPress={() =>
            navigation.open({ pathname: '/venue/[id]', params: { id: nearest.venue.id } })
          }
        >
          <Text className="shrink">
            {t('Nearest bar you haven’t tried: %{v0}', { v0: nearest.venue.name })}
          </Text>
        </Button>
      ) : null}
      <SettingToggle
        label={t('Show bars you haven’t tried')}
        checked={showUntried}
        onPress={() => setShowUntried((value) => !value)}
      />
      {showUntried && points.length ? (
        <ExpandableMap title={t('Explored')} description={legend}>
          {(options) => (
            <SocialMap
              points={points}
              cluster={false}
              onSelect={(id) => navigation.open({ pathname: '/venue/[id]', params: { id } })}
              {...options}
            />
          )}
        </ExpandableMap>
      ) : null}
      {/* The compact map has no header, so its legend sits beneath it. */}
      {showUntried && points.length ? (
        <Text className="text-xs text-muted-foreground">{legend}</Text>
      ) : null}
      <Text className="text-xs text-muted-foreground">{t('Only you can see this.')}</Text>
    </View>
  );
}
