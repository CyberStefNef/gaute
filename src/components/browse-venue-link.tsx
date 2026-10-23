import { useShallow } from 'zustand/react/shallow';
import { useTranslation } from '@/lib/language';
import { useEffect } from 'react';
import { router, useIsFocused, useLocalSearchParams } from 'expo-router';
import { View } from 'react-native';
import { useBrowse } from '@/lib/browse-context';
import { cityForVenue } from '@/lib/cities';
import { DEFAULT_MAP_FILTERS } from '@/lib/map-filters';
import { useAppNavigation } from '@/lib/use-app-navigation';
import { useLinkedVenue } from '@/lib/use-linked-venue';
import { useStore } from '@/lib/store';
import { visibleVenue } from '@/lib/venue-access';
import { Button } from './ui/button';
import { Text } from './ui/text';

/** Handle map deep links locally without subscribing the shared browse data to routing. */
export function BrowseVenueLink() {
  const focused = useIsFocused();
  const params = useLocalSearchParams<{ venue?: string }>();
  const id = focused ? params.venue : undefined;
  const linkedVenue = useLinkedVenue(id);
  const navigation = useAppNavigation();
  const { showRestrictedVenues, setCity } = useStore(
    useShallow((state) => ({
      showRestrictedVenues: state.showRestrictedVenues,
      setCity: state.setCity,
    })),
  );
  const { t } = useTranslation();
  const {
    setSelected,
    setMapTarget,
    setQuery,
    setFilters,
    setFocus,
    setLocationMessage,
    interactWithMap,
  } = useBrowse(
    useShallow((state) => ({
      setSelected: state.setSelected,
      setMapTarget: state.setMapTarget,
      setQuery: state.setQuery,
      setFilters: state.setFilters,
      setFocus: state.setFocus,
      setLocationMessage: state.setLocationMessage,
      interactWithMap: state.interactWithMap,
    })),
  );
  useEffect(() => {
    if (!id || (!linkedVenue.venue && linkedVenue.status !== 'missing')) return;
    const timer = setTimeout(() => {
      interactWithMap();
      const venue = linkedVenue.venue;
      if (venue && !visibleVenue(venue, showRestrictedVenues)) {
        router.setParams({ venue: undefined });
        navigation.open({ pathname: '/venue/[id]', params: { id: venue.id } }, 'replace');
        return;
      }
      setLocationMessage(venue ? '' : 'This place is currently unavailable.');
      if (venue) setCity(cityForVenue(venue).id);
      setSelected(venue?.id || id);
      setMapTarget(venue);
      setQuery('');
      setFilters(DEFAULT_MAP_FILTERS);
      if (venue?.latitude != null && venue.longitude != null)
        setFocus({ latitude: venue.latitude, longitude: venue.longitude });
      router.setParams({ venue: undefined });
    }, 0);
    return () => clearTimeout(timer);
  }, [
    id,
    linkedVenue.venue,
    linkedVenue.status,
    showRestrictedVenues,
    navigation,
    setCity,
    setSelected,
    setMapTarget,
    setQuery,
    setFilters,
    setFocus,
    setLocationMessage,
    interactWithMap,
  ]);
  if (!id || (linkedVenue.status !== 'loading' && linkedVenue.status !== 'failed')) return null;
  return (
    <View className="gap-2 bg-card px-4 py-2">
      <Text accessibilityLiveRegion="polite" className="text-sm text-muted-foreground">
        {t(
          linkedVenue.status === 'loading'
            ? 'Loading prices…'
            : 'Connect to the internet to download prices. They will be saved for offline use.',
        )}
      </Text>
      {linkedVenue.status === 'failed' && (
        <Button variant="outline" size="sm" onPress={() => void linkedVenue.retry()}>
          <Text>{t('Retry')}</Text>
        </Button>
      )}
    </View>
  );
}
