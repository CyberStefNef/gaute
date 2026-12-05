import { useState } from 'react';
import { View } from 'react-native';
import { useShallow } from 'zustand/react/shallow';
import type { FunctionReturnType } from 'convex/server';
import { api } from '../../convex/_generated/api';
import { useCatalogueData } from '@/lib/catalogue-provider';
import type { Catalogue } from '@/lib/domain';
import { useTranslation } from '@/lib/language';
import { useSocial, useSocialQuery } from '@/lib/social-context';
import { useStore } from '@/lib/store';
import { useAppNavigation } from '@/lib/use-app-navigation';
import { StopStrip } from './stop-strip';
import { Button } from './ui/button';
import { Card } from './ui/card';
import { Text } from './ui/text';

type PopularRoute = FunctionReturnType<typeof api.community.popularRoutes>[number];
const selectVenues = (catalogue: Catalogue) => catalogue.venues;

/** Popular routes in the selected city, above the group's saved routes. */
export function PopularRoutes() {
  const { t } = useTranslation();
  const { backend } = useSocial();
  const city = useStore((state) => state.city);
  const routes = useSocialQuery(api.community.popularRoutes, { city }, Boolean(backend));
  if (!backend || routes.error) return null;
  const local = routes.data ?? [];
  return (
    <View className="gap-2">
      <Text accessibilityRole="header" className="text-base font-semibold">
        {t('Popular routes')}
      </Text>
      {routes.data === undefined ? (
        <Text className="text-sm text-muted-foreground">{t('Loading…')}</Text>
      ) : !local.length ? (
        <Text className="text-sm text-muted-foreground">
          {t('Popular routes appear once enough people share their evenings.')}
        </Text>
      ) : (
        local.map((route) => <PopularRouteCard key={route.routeKey} route={route} />)
      )}
    </View>
  );
}

function PopularRouteCard({ route }: { route: PopularRoute }) {
  const { t } = useTranslation();
  const navigation = useAppNavigation();
  const venues = useCatalogueData(selectVenues);
  const { plan, add, remove, readonly, remainingSlots, shared } = useStore(
    useShallow((state) => ({
      shared: state.shared,
      plan: state.plan,
      add: state.add,
      remove: state.remove,
      readonly: state.readonly,
      remainingSlots: state.remainingSlots,
    })),
  );
  const [confirming, setConfirming] = useState(false);
  const [message, setMessage] = useState('');
  const stops = route.venueIds.map((id) => venues.find((venue) => venue.id === id));
  const available = stops.every(Boolean);
  function start(replace: boolean) {
    setConfirming(false);
    // Stops already visited tonight stay: they are the evening so far.
    const replaced = replace ? plan.filter((item) => !item.done) : [];
    for (const item of replaced) remove(item.id);
    const room = remainingSlots + replaced.length;
    if (route.venueIds.length > room) {
      setMessage(
        t('This group has room for %{v0} more beers. Start a new group to add this route.', {
          v0: room,
        }),
      );
      return;
    }
    let added = false;
    try {
      added = stops.every((venue) => add(venue!));
    } catch {
      // The saved plan may still be loading.
    }
    if (added) navigation.open('/tonight');
    else setMessage(t('Some stops could not be added.'));
  }
  return (
    <Card className="gap-3 rounded-2xl border p-3">
      <StopStrip
        stops={route.venueNames.map((name, index) => ({ key: route.venueIds[index], name }))}
      />
      <Text className="text-xs text-muted-foreground">{t(route.label)}</Text>
      {confirming ? (
        <View className="gap-2">
          <Text className="text-sm">
            {t(shared ? 'Your group already has stops.' : 'Your evening already has stops.')}
          </Text>
          <View className="flex-row flex-wrap gap-2">
            <Button size="sm" onPress={() => start(false)}>
              <Text>{t(shared ? 'Add to the group’s stops' : 'Add to my stops')}</Text>
            </Button>
            {/* Replacing would remove everyone's stops, so a group can only add. */}
            {shared ? null : (
              <Button size="sm" variant="outline" onPress={() => start(true)}>
                <Text>{t('Replace my stops')}</Text>
              </Button>
            )}
            <Button size="sm" variant="ghost" onPress={() => setConfirming(false)}>
              <Text>{t('Cancel')}</Text>
            </Button>
          </View>
        </View>
      ) : (
        <Button
          size="sm"
          variant="secondary"
          className="self-start"
          disabled={readonly || !available}
          onPress={() => (plan.length ? setConfirming(true) : start(false))}
        >
          <Text>{t('Start evening with these stops')}</Text>
        </Button>
      )}
      {!available ? (
        <Text className="text-xs text-muted-foreground">{t('Loading venues…')}</Text>
      ) : null}
      {message ? (
        <Text accessibilityRole="alert" className="text-sm text-destructive">
          {message}
        </Text>
      ) : null}
    </Card>
  );
}
