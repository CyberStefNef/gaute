import React, {
  createContext,
  useContext,
  useEffect,
  useLayoutEffect,
  useMemo,
  useState,
} from 'react';
import { usePathname, useGlobalSearchParams } from 'expo-router';
import { useStore as useZustandStore } from 'zustand';
import { useShallow } from 'zustand/react/shallow';
import { createBrowseStore, type BrowseState } from './browse-state';
import { useMapStartup } from './use-map-startup';
import { beerOptionsInBackground, type BeerOption } from './beers';
import { useBackgroundValue } from './use-background-value';
import { activeMapFilterCount, filterOfferDate } from './map-filters';
import { displayPrice } from './currency';
import { useCurrency } from './currency-context';
import { useStore } from './store';
import { useCatalogueData } from './catalogue-provider';
import { getPosition } from './location';
import { searchVenuesInBackground, searchClusterVenues, type VenueResult } from './venue-search';
import { mapPointsForResults } from './map-points';
import { cityForVenue, CITIES } from './cities';
import { visibleVenue } from './venue-access';
import { useAppNavigation } from './use-app-navigation';
import { useCitiesRevision } from './use-cities-revision';

const Context = createContext<ReturnType<typeof createBrowseStore> | null>(null);
export function BrowseProvider({ children }: { children: React.ReactNode }) {
  const navigation = useAppNavigation();
  const setCity = useStore((state) => state.setCity);
  const [store] = useState(() => createBrowseStore({ navigation, setCity, getPosition }));
  return (
    <Context.Provider value={store}>
      <BrowseEffects />
      {children}
    </Context.Provider>
  );
}
export function useBrowse<T>(select: (state: BrowseState) => T): T {
  const store = useContext(Context);
  if (!store) throw new Error('BrowseProvider is missing');
  return useZustandStore(store, select);
}
function BrowseEffects() {
  const store = useContext(Context)!;
  const citiesRevision = useCitiesRevision();
  const path = usePathname();
  const params = useGlobalSearchParams<{ venue?: string }>();
  const [automatic] = useState(() => !params.venue && (path === '/explore' || path === '/'));
  const { city, setCity, showRestrictedVenues } = useStore(
    useShallow((state) => ({
      city: state.city,
      setCity: state.setCity,
      showRestrictedVenues: state.showRestrictedVenues,
    })),
  );
  const catalogue = useCatalogueData();
  const visibleVenues = useMemo(
    () => catalogue.venues.filter((venue) => visibleVenue(venue, showRestrictedVenues)),
    [catalogue.venues, showRestrictedVenues],
  );
  const { price, rates } = useCurrency();
  const {
    filters,
    query,
    position,
    sort,
    clusterVenues,
    clusterQuery,
    selected,
    mapTarget,
    setOverview,
    setFocus,
    setPosition,
  } = useBrowse(
    useShallow((state) => ({
      filters: state.filters,
      query: state.query,
      position: state.position,
      sort: state.sort,
      clusterVenues: state.clusterVenues,
      clusterQuery: state.clusterQuery,
      selected: state.selected,
      mapTarget: state.mapTarget,
      setOverview: state.setOverview,
      setFocus: state.setFocus,
      setPosition: state.setPosition,
    })),
  );
  const startup = useMapStartup({ automatic, setCity, setFocus, setPosition });
  const [clock, setClock] = useState(() => Date.now());
  useEffect(() => {
    const timer = setInterval(() => setClock(Date.now()), 60000);
    return () => clearInterval(timer);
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
  const points = useMemo(
    () => mapPointsForResults(results, date, activeMapFilterCount(filters) ? false : 'historical'),
    [results, date, filters],
  );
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
  }, [query, searchCity, setOverview]);
  useLayoutEffect(() => {
    store.setState({
      startup,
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
      filterCount: activeMapFilterCount(filters),
    });
  }, [
    store,
    startup,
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
    filters,
  ]);
  return null;
}
