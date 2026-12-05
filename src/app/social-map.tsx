import { useCatalogueData } from '@/lib/catalogue-provider';
import { useCallback, useState } from 'react';
import { View, useWindowDimensions } from 'react-native';
import { useLocalSearchParams } from 'expo-router';
import { EmptyNote, EmptyState, Screen, ScreenHeader, ScreenScroll } from '@/components/screen';
import { SocialEntry } from '@/components/social-entry';
import { ExpandableMap } from '@/components/expandable-map';
import { SocialMap } from '@/components/lazy-maps';
import { Text } from '@/components/ui/text';
import { Button } from '@/components/ui/button';
import { MenuListItem } from '@/components/ui/menu-list';
import { Icon } from '@/components/ui/icon';
import History from 'lucide-react-native/icons/rotate-ccw-clock';
import MapPin from 'lucide-react-native/icons/map-pin';
import { useTranslation } from '@/lib/language';
import { useStore } from '@/lib/store';
import { useNow } from '@/lib/use-now';
import { useSocial, useSocialQuery, useVisitJournal } from '@/lib/social-context';
import { journalVisits } from '@/lib/social-visit-journal';
import { socialMapPoints } from '@/lib/social-map-data';
import { api } from '../../convex/_generated/api';
import { useAppNavigation } from '@/lib/use-app-navigation';
import { Records } from '@/components/records';
import { Explored } from '@/components/explored';
export default function SocialMapPage() {
  const navigation = useAppNavigation();
  const { mode } = useLocalSearchParams<{ mode?: string }>(),
    { t } = useTranslation();
  const mine = mode === 'mine';
  return (
    <Screen>
      <ScreenHeader
        title={t(mine ? 'My places' : 'Friends map')}
        fallback={mine ? '/account' : '/community'}
        action={
          mine ? (
            <Button
              size="icon"
              variant="ghost"
              accessibilityLabel={t('Visit history')}
              onPress={() => navigation.open('/social-history')}
            >
              <Icon as={History} size={22} />
            </Button>
          ) : (
            <Button
              size="icon"
              variant="ghost"
              accessibilityLabel={t('My places')}
              onPress={() => navigation.open({ pathname: '/social-map', params: { mode: 'mine' } })}
            >
              <Icon as={MapPin} size={22} />
            </Button>
          )
        }
      />
      <ScreenScroll>
        {mine ? <FavouritePlaces /> : null}
        <SocialEntry requireName={!mine} allowOffline={mine}>
          {mine ? (
            <>
              <Records />
              <Explored />
              <MyPlaces />
            </>
          ) : (
            <FriendsMap />
          )}
        </SocialEntry>
      </ScreenScroll>
    </Screen>
  );
}
function useOpenPlace() {
  const { open } = useAppNavigation();
  return useCallback((id: string) => open({ pathname: '/venue/[id]', params: { id } }), [open]);
}
function FriendsMap() {
  const openPlace = useOpenPlace();
  const { t, locale } = useTranslation(),
    catalogue = useCatalogueData(),
    { height } = useWindowDimensions(),
    now = useNow();
  const presence = useSocialQuery(api.social.presence, {}),
    intents = useSocialQuery(api.social.friendIntents, {});
  const rows = [
    ...(presence.data || [])
      .filter((row) => row.expiresAt > now.getTime())
      .map((row) => ({ ...row, kind: 'visit' as const, occurredAt: row.checkedInAt })),
    ...(intents.data || [])
      .filter((row) => row.expiresAt > now.getTime())
      .map((row) => ({ ...row, kind: 'destination' as const })),
  ].sort((a, b) => b.occurredAt - a.occurredAt);
  const points = socialMapPoints(rows, catalogue.venues);
  return (
    <>
      {presence.error || intents.error ? (
        <Text accessibilityRole="alert">{t(presence.error || intents.error)}</Text>
      ) : null}
      {points.length ? (
        <ExpandableMap
          title={t('Friends map')}
          height={Math.max(320, Math.min(560, height * 0.6))}
          description={t('Purple: check-in · blue: destination')}
        >
          {(options) => <SocialMap points={points} onSelect={openPlace} {...options} />}
        </ExpandableMap>
      ) : null}
      {presence.data && intents.data && !rows.length ? (
        <EmptyNote>{t('No shared activity right now.')}</EmptyNote>
      ) : null}
      {rows.map((row) => {
        const subtitle =
          row.kind === 'visit'
            ? t('Checked in at %{v0}', {
                v0: new Date(row.occurredAt).toLocaleTimeString(locale, {
                  hour: 'numeric',
                  minute: '2-digit',
                }),
              })
            : row.venueName
              ? t('Heading to %{v0}', { v0: row.venueName })
              : t('Up for a beer tonight');
        return row.venueId ? (
          <MenuListItem
            divider

            key={`${row.personId}:${row.kind}`}
            title={
              row.kind === 'visit' && row.venueName
                ? `${row.displayName} · ${row.venueName}`
                : row.displayName
            }
            description={subtitle}
            onPress={() => openPlace(row.venueId!)}
          />
        ) : (
          <View key={`${row.personId}:${row.kind}`} className="gap-1 border-b border-border py-3">
            <Text className="font-semibold">{row.displayName}</Text>
            <Text className="text-sm text-muted-foreground">{subtitle}</Text>
          </View>
        );
      })}
    </>
  );
}
function MyPlaces() {
  const openPlace = useOpenPlace();
  const navigation = useAppNavigation();
  const { t, locale } = useTranslation(),
    catalogue = useCatalogueData(),
    favoritePlaces = useStore((state) => state.favoritePlaces);
  const [cursor, setCursor] = useState<string | null>(null);
  const places = useSocialQuery(api.social.places, { paginationOpts: { numItems: 100, cursor } });
  const { backend } = useSocial();
  const journal = useVisitJournal();
  const cached = new Map<
    string,
    { venueId: string; venueName: string; visits: number; lastVisitAt: number }
  >();
  for (const row of journalVisits(journal)) {
    const existing = cached.get(row.venueId);
    cached.set(row.venueId, {
      venueId: row.venueId,
      venueName: row.venueName,
      visits: (existing?.visits ?? 0) + 1,
      lastVisitAt: Math.max(existing?.lastVisitAt ?? 0, row.occurredAt),
    });
  }
  const cachedOnly = !backend || Boolean(places.error);
  const page = cachedOnly
    ? [...cached.values()].sort((a, b) => b.lastVisitAt - a.lastVisitAt).slice(0, 100)
    : (places.data?.page ?? []);

  const points = socialMapPoints(
    page.map((row) => ({ ...row, kind: 'visit' as const, count: row.visits })),
    catalogue.venues,
  );
  return (
    <>
      {cachedOnly ? <Text>{t('Offline · saved visits')}</Text> : null}
      {places.error ? <Text accessibilityRole="alert">{t(places.error)}</Text> : null}
      {points.length ? (
        <ExpandableMap title={t('My places')} description={t('Your visits')}>
          {(options) => <SocialMap points={points} onSelect={openPlace} {...options} />}
        </ExpandableMap>
      ) : null}
      {(cachedOnly || places.data) && !page.length && !favoritePlaces.length ? (
        <EmptyState
          title={t('No saved places yet')}
          description={t('Favourite a bar or check in, and it appears here.')}
          icon={<Icon as={MapPin} size={24} className="text-primary" />}
        >
          <Button onPress={() => navigation.open('/explore')}>
            <Text>{t('Find a bar')}</Text>
          </Button>
        </EmptyState>
      ) : null}
      {page.length ? (
        <Text accessibilityRole="header" className="font-semibold">
          {t('Your visits')}
        </Text>
      ) : null}
      {page.map((place) => (
        <MenuListItem
          divider

          key={place.venueId}
          title={place.venueName}
          description={`${t('%{v0} saved visits', { v0: place.visits })} · ${new Date(place.lastVisitAt).toLocaleDateString(locale)}${!catalogue.venues.some((venue) => venue.id === place.venueId) ? ` · ${t('Location unavailable')}` : ''}`}
          onPress={() => openPlace(place.venueId)}
        />
      ))}
      <View className="flex-row flex-wrap gap-2">
        {cursor ? (
          <Button variant="outline" onPress={() => setCursor(null)}>
            <Text>{t('Latest places')}</Text>
          </Button>
        ) : null}
        {places.data && !places.data.isDone ? (
          <Button variant="outline" onPress={() => setCursor(places.data!.continueCursor)}>
            <Text>{t('More places')}</Text>
          </Button>
        ) : null}
      </View>
    </>
  );
}

function FavouritePlaces() {
  const openPlace = useOpenPlace();
  const { t } = useTranslation(),
    catalogue = useCatalogueData(),
    favoritePlaces = useStore((state) => state.favoritePlaces),
    favoritesError = useStore((state) => state.favoritesError);
  const [offset, setOffset] = useState(0);
  const rows = favoritePlaces
    .slice(offset, offset + 100)
    .map((id) => ({ id, venue: catalogue.venues.find((venue) => venue.id === id) }));
  const points = socialMapPoints(
    rows.map((row) => ({
      venueId: row.id,
      venueName: row.venue?.name ?? row.id,
      kind: 'destination' as const,
    })),
    catalogue.venues,
  );
  if (!favoritePlaces.length && !favoritesError) return null;
  return (
    <View className="mb-5 gap-3">
      <Text className="text-lg font-semibold">{t('Favourites')}</Text>
      {favoritesError ? <Text accessibilityRole="alert">{t(favoritesError)}</Text> : null}
      {!!points.length && (
        <ExpandableMap title={t('Favourites')} description={t('Saved places')}>
          {(options) => <SocialMap points={points} onSelect={openPlace} {...options} />}
        </ExpandableMap>
      )}
      {rows.map((row) => (
        <MenuListItem
          divider

          key={row.id}
          title={row.venue?.name ?? t('Historical saved place · %{v0}', { v0: row.id })}
          onPress={() => openPlace(row.id)}
        />
      ))}
      {offset > 0 ? (
        <Button variant="outline" onPress={() => setOffset(Math.max(0, offset - 100))}>
          <Text>{t('Previous saved places')}</Text>
        </Button>
      ) : null}
      {offset + 100 < favoritePlaces.length ? (
        <Button variant="outline" onPress={() => setOffset(offset + 100)}>
          <Text>{t('More saved places')}</Text>
        </Button>
      ) : null}
    </View>
  );
}
