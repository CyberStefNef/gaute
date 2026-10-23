import { createStore } from 'zustand/vanilla';
import type { MapFocus } from './map-startup';
import type { MapFilterValues } from './map-filters';
import { DEFAULT_MAP_FILTERS } from './map-filters';
import type { Venue } from './domain';
import type { VenueResult } from './venue-search';
import type { MapPoint } from './map-points';
import type { BeerOption } from './beers';
import type { Position } from './location-accuracy';
import { approximatePosition } from './location-accuracy';
import { locationMapFocus } from './map-startup';
import { cityAtPosition, cityForVenue, type CityId } from './cities';
import { TAB_PATHS, type AppTab } from './navigation';
import type { useAppNavigation } from './use-app-navigation';
import type { useMapStartup } from './use-map-startup';

type Controls = {
  locating: boolean;
  focus: MapFocus | undefined;
  mapTarget: Venue | undefined;
  filters: MapFilterValues;
  searchFocused: boolean;
  overview: number;
  clusterVenues: Venue[];
  clusterQuery: string;
  query: string;
  sort: 'price' | 'nearby';
  selected: string | undefined;
  position: Position | undefined;
  locationMessage: string;
};
type Setters = {
  [K in keyof Controls as `set${Capitalize<K>}`]: (
    value: Controls[K] | ((previous: Controls[K]) => Controls[K]),
  ) => void;
};
export type BrowseState = Controls &
  Setters & {
    startup: ReturnType<typeof useMapStartup>;
    date: Date | null;
    results: VenueResult[];
    resultsUpdating: boolean;
    resultsError: unknown;
    retryResults: () => void;
    beers: BeerOption[];
    points: (VenueResult & MapPoint)[];
    unpricedVenues: Venue[];
    matchingOffers: Map<string, MapPoint['offer']>;
    clusterMatches: Venue[];
    active: (VenueResult & MapPoint) | undefined;
    unpricedTarget: Venue | undefined;
    filterCount: number;
    interactWithMap: () => void;
    locate: () => Promise<void>;
    openRoute: () => void;
    selectTab: (tab: AppTab) => void;
    dismissSelection: () => void;
    showOnMap: (venue: Venue) => void;
    clearPriceFilters: () => void;
    resetFilters: () => void;
  };
export function createBrowseStore({
  navigation,
  setCity,
  getPosition,
}: {
  navigation: ReturnType<typeof useAppNavigation>;
  setCity: (city: CityId) => void;
  getPosition: () => Promise<Position>;
}) {
  return createStore<BrowseState>()((set, get) => {
    function setter<K extends keyof Controls>(key: K) {
      return (next: Controls[K] | ((previous: Controls[K]) => Controls[K])) => {
        const value = typeof next === 'function' ? next(get()[key]) : next;
        if (!Object.is(get()[key], value)) set({ [key]: value } as Pick<BrowseState, K>);
      };
    }
    const dismissSelection = () =>
      set({ selected: undefined, mapTarget: undefined, clusterVenues: [] });
    const interactWithMap = () => get().startup.interact();
    const selectTab = (tab: AppTab) => {
      interactWithMap();
      if (get().overview !== 0) set({ overview: 0 });
      navigation.open(TAB_PATHS[tab], 'navigate');
    };
    return {
      locating: false,
      focus: undefined,
      mapTarget: undefined,
      filters: DEFAULT_MAP_FILTERS,
      searchFocused: false,
      overview: 0,
      clusterVenues: [],
      clusterQuery: '',
      query: '',
      sort: 'price',
      selected: undefined,
      position: undefined,
      locationMessage: '',
      setLocating: setter('locating'),
      setFocus: setter('focus'),
      setMapTarget: setter('mapTarget'),
      setFilters: setter('filters'),
      setSearchFocused: setter('searchFocused'),
      setOverview: setter('overview'),
      setClusterVenues: setter('clusterVenues'),
      setClusterQuery: setter('clusterQuery'),
      setQuery: setter('query'),
      setSort: setter('sort'),
      setSelected: setter('selected'),
      setPosition: setter('position'),
      setLocationMessage: setter('locationMessage'),
      startup: { loaded: true, initialView: null, interact() {}, rememberView() {} },
      date: null,
      results: [],
      resultsUpdating: true,
      resultsError: undefined,
      retryResults() {},
      beers: [],
      points: [],
      unpricedVenues: [],
      matchingOffers: new Map(),
      clusterMatches: [],
      active: undefined,
      unpricedTarget: undefined,
      filterCount: 0,
      interactWithMap,
      selectTab,
      dismissSelection,
      locate: async () => {
        interactWithMap();
        set({ locating: true, locationMessage: '' });
        try {
          const position = await getPosition();
          const city = cityAtPosition(position);
          if (city) setCity(city.id);
          const focus = locationMapFocus(position);
          set({
            position,
            sort: 'nearby',
            ...(focus ? { focus } : {}),
            locationMessage: !focus
              ? 'Your location is outside our mapped cities. Search for a city or venue to explore.'
              : approximatePosition(position)
                ? 'Using your approximate location. Choose a point on the map for a walking route.'
                : '',
          });
          dismissSelection();
        } catch (error) {
          set({
            locationMessage:
              error instanceof Error ? error.message : 'Could not locate you. Try again.',
          });
        } finally {
          set({ locating: false });
        }
      },
      openRoute: () => {
        const { query, results } = get();
        const cities = new Set(results.map((result) => cityForVenue(result.venue).id));
        if (query.trim() && cities.size === 1) setCity([...cities][0]);
        navigation.open('/route');
      },
      showOnMap: (venue) => {
        interactWithMap();
        set({ clusterVenues: [], selected: venue.id, mapTarget: venue });
        if (venue.latitude != null && venue.longitude != null) {
          set({ focus: { latitude: venue.latitude, longitude: venue.longitude } });
          selectTab('map');
        } else navigation.open({ pathname: '/venue/[id]', params: { id: venue.id } });
      },
      clearPriceFilters: () => set({ filters: DEFAULT_MAP_FILTERS }),
      resetFilters: () => {
        set({ query: '', filters: DEFAULT_MAP_FILTERS });
        dismissSelection();
      },
    };
  });
}
