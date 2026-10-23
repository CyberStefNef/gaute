import React, { useState, useMemo, useEffect } from 'react';
import { router, usePathname, useGlobalSearchParams } from 'expo-router';
import { useMapStartup } from './use-map-startup';
import { locationMapFocus, type MapFocus } from './map-startup';
import { beerOptionsInBackground, type BeerOption } from './beers';
import { useBackgroundValue } from './use-background-value';
import {
  activeMapFilterCount,
  DEFAULT_MAP_FILTERS,
  filterOfferDate,
  type MapFilterValues,
} from './map-filters';
import { displayPrice } from './currency';
import { useCurrency } from './currency-context';
import { useTranslation } from './language';
import { useAppTheme } from './appearance';
import { getPosition, type Position } from './location';
import { approximatePosition } from './location-accuracy';
import { useStore } from './store';
import type { Venue } from './domain';
import { searchVenuesInBackground, searchClusterVenues, type VenueResult } from './venue-search';
import { mapPointsForResults } from './map-points';
import { cityAtPosition, cityForVenue, CITIES } from './cities';
import { TAB_PATHS, type AppTab } from './navigation';
import { useAppNavigation } from './use-app-navigation';
import { useCitiesRevision } from './use-cities-revision';
import { useLinkedVenue } from './use-linked-venue';
import { visibleVenue } from './venue-access';
function useBrowseModel() {
  const citiesRevision = useCitiesRevision();
  const { t, number: money } = useTranslation();
  const { format, price, preference: currencyPreference, currency, rates } = useCurrency();
  const { colors } = useAppTheme();
  const {
    catalogue,
    visibleVenues,
    showRestrictedVenues,
    city,
    setCity,
    plan,
    ready,
    refreshing,
    refresh,
    message,
    sharedError,
    readonly,
  } = useStore();
  const path = usePathname();
  const navigation = useAppNavigation();
  const params = useGlobalSearchParams<{
    venue?: string;
    section?: string;
  }>();
  const linkedVenue = useLinkedVenue(path === '/explore' ? params.venue : undefined);
  const [initialMapView] = useState(() => !params.venue && (path === '/explore' || path === '/'));
  const [locating, setLocating] = useState(false),
    [focus, setFocus] = useState<MapFocus>(),
    [mapTarget, setMapTarget] = useState<Venue>();
  const [filters, setFilters] = useState<MapFilterValues>(DEFAULT_MAP_FILTERS);
  const [searchFocused, setSearchFocused] = useState(false);
  const [overview, setOverview] = useState(0);
  const [clusterVenues, setClusterVenues] = useState<Venue[]>([]);
  const [clusterQuery, setClusterQuery] = useState('');
  const tonightPanel: 'plan' | 'people' | 'ratings' =
    params.section === 'people' || params.section === 'ratings' ? params.section : 'plan';
  const [query, setQuery] = useState(''),
    [sort, setSort] = useState<'price' | 'nearby'>('price'),
    [selected, setSelected] = useState<string>(),
    [position, setPosition] = useState<Position>(),
    [locationMessage, setLocationMessage] = useState(''),
    [clock, setClock] = useState(() => Date.now());
  const startup = useMapStartup({
    automatic: initialMapView,
    setCity,
    setFocus,
    setPosition,
  });
  const { interact: interactWithMap } = startup;
  useEffect(() => {
    const t = setInterval(() => setClock(Date.now()), 60000);
    return () => clearInterval(t);
  }, []);
  const date = useMemo(() => {
    void citiesRevision;
    return filterOfferDate(filters.time, new Date(clock), CITIES[city].timeZone);
  }, [clock, filters.time, city, citiesRevision]);
  const filterPrice = React.useCallback(
    (amount: number, source: string) =>
      filters.budget
        ? displayPrice(amount, source, filters.budget.currency, rates).amount
        : price(amount, source).amount,
    [filters.budget, rates, price],
  );
  const {
    value: results,
    pending: resultsUpdating,
    error: resultsError,
    retry: retryResults,
  } = useBackgroundValue(
    React.useCallback(
      (signal: AbortSignal) =>
        searchVenuesInBackground(
          catalogue.venues,
          {
            query,
            date,
            regular: filters.regular,
            beerId: filters.beerId,
            max: filters.budget?.amount ?? Infinity,
            position,
            sort,
            preferredCity: city,
            priceAmount: filterPrice,
            showRestrictedVenues,
          },
          signal,
        ),
      [catalogue, date, filters, query, position, sort, city, filterPrice, showRestrictedVenues],
    ),
    [] as VenueResult[],
  );
  const { value: beers } = useBackgroundValue(
    React.useCallback(
      (signal: AbortSignal) =>
        beerOptionsInBackground(visibleVenues, catalogue.beerTypes ?? [], signal),
      [visibleVenues, catalogue.beerTypes],
    ),
    [] as BeerOption[],
  );
  const points = useMemo(() => mapPointsForResults(results, date, false), [results, date]);
  const unpricedVenues = useMemo(
    () =>
      results
        .filter((result) => !result.offer || result.offer.priceEstimate)
        .map((result) => result.venue),
    [results],
  );
  const matchingOffers = useMemo(
    () => new Map(points.map((point) => [point.venue.id, point.offer])),
    [points],
  );
  const clusterMatches = useMemo(
    () => searchClusterVenues(clusterVenues, results, clusterQuery, matchingOffers),
    [clusterVenues, clusterQuery, matchingOffers, results],
  );
  const active = points.find((p) => p.venue.id === selected);
  const unpricedTarget =
    mapTarget &&
    mapTarget.id === selected &&
    !active &&
    visibleVenues.some((venue) => venue.id === mapTarget.id)
      ? mapTarget
      : undefined;
  const searchCity = useMemo(() => {
    const cities = new Set(results.map((result) => cityForVenue(result.venue).id));
    return cities.size === 1 ? [...cities][0] : undefined;
  }, [results]);
  useEffect(() => {
    if (!query.trim() || !searchCity) return;
    const timer = setTimeout(() => setOverview((value) => value + 1), 450);
    return () => clearTimeout(timer);
  }, [query, searchCity]);
  useEffect(() => {
    if (!params.venue || path !== '/explore') return;
    if (!linkedVenue.venue && linkedVenue.status !== 'missing') return;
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
      setSelected(venue?.id || params.venue);
      setMapTarget(venue);
      setQuery('');
      setFilters(DEFAULT_MAP_FILTERS);
      if (venue?.latitude != null && venue.longitude != null)
        setFocus({ latitude: venue.latitude, longitude: venue.longitude });
      router.setParams({ venue: undefined });
    }, 0);
    return () => clearTimeout(timer);
  }, [
    params.venue,
    path,
    linkedVenue.venue,
    linkedVenue.status,
    showRestrictedVenues,
    navigation,
    setCity,
    interactWithMap,
  ]);
  async function locate() {
    interactWithMap();
    setLocating(true);
    setLocationMessage('');
    try {
      const p = await getPosition();
      setPosition(p);
      if (approximatePosition(p))
        setLocationMessage(
          'Using your approximate location. Choose a point on the map for a walking route.',
        );
      const nearbyCity = cityAtPosition(p);
      if (nearbyCity) setCity(nearbyCity.id);
      setSort('nearby');
      const mapFocus = locationMapFocus(p);
      if (mapFocus) setFocus(mapFocus);
      else
        setLocationMessage(
          'Your location is outside our mapped cities. Search for a city or venue to explore.',
        );
      dismissSelection();
    } catch (error) {
      setLocationMessage(
        error instanceof Error ? error.message : 'Could not locate you. Try again.',
      );
    } finally {
      setLocating(false);
    }
  }
  function openRoute() {
    const matchingCities = new Set(results.map((result) => cityForVenue(result.venue).id));
    if (query.trim() && matchingCities.size === 1) setCity([...matchingCities][0]);
    navigation.open('/route');
  }
  function selectTab(next: AppTab) {
    interactWithMap();
    setOverview(0);
    navigation.open(TAB_PATHS[next], 'navigate');
  }
  const filterCount = activeMapFilterCount(filters);
  function dismissSelection() {
    setSelected(undefined);
    setMapTarget(undefined);
    setClusterVenues([]);
  }
  function showOnMap(venue: Venue) {
    interactWithMap();
    setClusterVenues([]);
    setSelected(venue.id);
    setMapTarget(venue);
    if (venue.latitude != null && venue.longitude != null) {
      setFocus({ latitude: venue.latitude, longitude: venue.longitude });
      selectTab('map');
    } else navigation.open({ pathname: '/venue/[id]', params: { id: venue.id } });
  }
  function clearPriceFilters() {
    setFilters(DEFAULT_MAP_FILTERS);
  }
  function resetFilters() {
    setQuery('');
    setFilters(DEFAULT_MAP_FILTERS);
    dismissSelection();
  }
  return {
    t,
    money,
    format,
    price,
    currencyPreference,
    currency,
    colors,
    catalogue,
    city,
    setCity,
    plan,
    ready,
    refreshing,
    refresh,
    message,
    sharedError,
    readonly,
    locating,
    focus,
    setFocus,
    mapTarget,
    setMapTarget,
    filters,
    setFilters,
    searchFocused,
    setSearchFocused,
    overview,
    setOverview,
    clusterVenues,
    setClusterVenues,
    clusterQuery,
    setClusterQuery,
    tonightPanel,
    query,
    setQuery,
    sort,
    setSort,
    selected,
    setSelected,
    position,
    locationMessage,
    venueLink: path === '/explore' && params.venue ? linkedVenue : undefined,
    startup,
    interactWithMap,
    results,
    resultsUpdating,
    resultsError,
    retryResults,
    beers,
    date,
    points,
    unpricedVenues,
    matchingOffers,
    clusterMatches,
    active,
    unpricedTarget,
    locate,
    openRoute,
    selectTab,
    filterCount,
    dismissSelection,
    showOnMap,
    clearPriceFilters,
    resetFilters,
  };
}
const Context = React.createContext<ReturnType<typeof useBrowseModel> | null>(null);
export function BrowseProvider({ children }: { children: React.ReactNode }) {
  const model = useBrowseModel();
  return <Context.Provider value={model}>{children}</Context.Provider>;
}
export function useBrowse() {
  const value = React.useContext(Context);
  if (!value) throw new Error('BrowseProvider is missing');
  return value;
}
