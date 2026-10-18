import { useMapStartup } from '@/lib/use-map-startup';
import { CITY_AGGREGATE_ZOOM, type MapFocus } from '@/lib/map-startup';
import { beerOptions } from '@/lib/beers';
import { MapFilters } from '@/components/map-filters';
import {
  activeMapFilterCount,
  DEFAULT_MAP_FILTERS,
  filterOfferDate,
  type MapFilterValues,
} from '@/lib/map-filters';
import { displayPrice } from '@/lib/currency';
import { useCurrency } from '@/lib/currency-context';
import { NotificationButton } from '@/components/notification-button';
import { useTranslation } from '@/lib/language';
import { useAppTheme } from '@/lib/appearance';
import React, { useState, useMemo, useEffect } from 'react';
import {
  View,
  ScrollView,
  FlatList,
  Pressable,
  RefreshControl,
  ActivityIndicator,
  Image,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { router, useLocalSearchParams } from 'expo-router';
import Tonight from '@/components/tonight';
import { Card } from '@/components/ui/card';
import { contentStyle, EmptyState } from '@/components/screen';
import { plannedBars } from '@/lib/tonight';
import { getPosition } from '@/lib/location';
import MapPin from 'lucide-react-native/icons/map-pin';
import List from 'lucide-react-native/icons/list';
import CheckCheck from 'lucide-react-native/icons/check-check';
import Search from 'lucide-react-native/icons/search';
import LocateFixed from 'lucide-react-native/icons/locate-fixed';
import Route from 'lucide-react-native/icons/route';
import SlidersHorizontal from 'lucide-react-native/icons/sliders-horizontal';
import X from 'lucide-react-native/icons/x';
import CircleUserRound from 'lucide-react-native/icons/circle-user-round';
import { Text } from '@/components/ui/text';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Separator } from '@/components/ui/separator';
import BeerMap from '@/components/beer-map';
import { VenueCard } from '@/components/venue-card';
import { UnavailablePrice } from '@/components/unavailable-price';
import { useStore } from '@/lib/store';
import { perHalf, type Offer, type Venue } from '@/lib/domain';
import { searchVenues, type VenueResult, matchesSearch, venueSearchText } from '@/lib/venue-search';
import { needsSyncNotice } from '@/lib/copy';
import { cityAtPosition, cityForVenue, CITIES } from '@/lib/cities';
type Tab = 'map' | 'list' | 'tonight';
export default function Home() {
  const { t, number: money } = useTranslation();
  const { format, price, preference: currencyPreference, currency, rates } = useCurrency();
  const { colors } = useAppTheme();
  const {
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
  } = useStore();
  const params = useLocalSearchParams<{
    venue?: string;
    view?: string;
    section?: string;
  }>();
  const [initialMapView] = useState(() => !params.venue && (!params.view || params.view === 'map'));
  const [locating, setLocating] = useState(false),
    [focus, setFocus] = useState<MapFocus>(),
    [mapTarget, setMapTarget] = useState<Venue>();
  const [filtersOpen, setFiltersOpen] = useState(false);
  const [filters, setFilters] = useState<MapFilterValues>(DEFAULT_MAP_FILTERS);
  const [searchFocused, setSearchFocused] = useState(false);
  const [overview, setOverview] = useState(0);
  const [clusterVenues, setClusterVenues] = useState<Venue[]>([]);
  const [clusterQuery, setClusterQuery] = useState('');
  const [tonightRequest, setTonightRequest] = useState<{
    panel: 'plan' | 'people' | 'ratings';
    key: number;
  }>({ panel: 'plan', key: 0 });
  const [tab, setTab] = useState<Tab>('map'),
    [query, setQuery] = useState(''),
    [sort, setSort] = useState<'price' | 'nearby'>('price'),
    [selected, setSelected] = useState<string>(),
    [position, setPosition] = useState<{
      latitude: number;
      longitude: number;
    }>(),
    [locationMessage, setLocationMessage] = useState(''),
    [clock, setClock] = useState(() => Date.now());
  const startup = useMapStartup({
    ready,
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
  const date = useMemo(
    () => filterOfferDate(filters.time, new Date(clock), CITIES[city].timeZone),
    [clock, filters.time, city],
  );
  const filterPrice = React.useCallback(
    (amount: number, source: string) =>
      filters.budget
        ? displayPrice(amount, source, filters.budget.currency, rates).amount
        : price(amount, source).amount,
    [filters.budget, rates, price],
  );
  const results = useMemo(
    () =>
      searchVenues(catalogue.venues, {
        query,
        date,
        regular: filters.regular,
        beerId: filters.beerId,
        max: filters.budget?.amount ?? Infinity,
        position,
        sort,
        preferredCity: city,
        priceAmount: filterPrice,
      }),
    [catalogue, date, filters, query, position, sort, city, filterPrice],
  );
  const beers = useMemo(() => beerOptions(catalogue.venues, catalogue.beerTypes), [catalogue]);
  const points = useMemo(
    () => results.filter((p): p is VenueResult & { offer: Offer } => !!p.offer),
    [results],
  );
  const unpricedVenues = useMemo(
    () => results.filter((result) => !result.offer).map((result) => result.venue),
    [results],
  );
  const matchingOffers = useMemo(
    () => new Map(points.map((point) => [point.venue.id, point.offer])),
    [points],
  );
  const clusterMatches = useMemo(
    () =>
      clusterVenues
        .filter((venue) => matchesSearch(venueSearchText(venue), clusterQuery))
        .sort((a, b) => {
          const aOffer = matchingOffers.get(a.id),
            bOffer = matchingOffers.get(b.id);
          return (
            (aOffer ? perHalf(aOffer) : Infinity) - (bOffer ? perHalf(bOffer) : Infinity) ||
            a.name.localeCompare(b.name)
          );
        }),
    [clusterVenues, clusterQuery, matchingOffers],
  );
  const active = points.find((p) => p.venue.id === selected);
  const unpricedTarget = mapTarget && mapTarget.id === selected && !active ? mapTarget : undefined;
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
    if (!params.view && !params.venue) return;
    if (params.venue && !catalogue.fetchedAt) return;
    const timer = setTimeout(() => {
      if (params.view === 'tonight' || params.view === 'map' || params.view === 'list')
        setTab(params.view);
      if (
        params.section === 'people' ||
        params.section === 'ratings' ||
        params.section === 'plan'
      ) {
        const panel = params.section;
        setTonightRequest((previous) => ({ panel, key: previous.key + 1 }));
      }
      if (params.venue) {
        interactWithMap();
        const venue = catalogue.venues.find((row) => row.id === params.venue);
        if (venue) setCity(cityForVenue(venue).id);
        setSelected(venue?.id || params.venue);
        setMapTarget(venue);
        setTab('map');
        setQuery('');
        setFilters(DEFAULT_MAP_FILTERS);
        if (venue?.latitude != null && venue.longitude != null)
          setFocus({ latitude: venue.latitude, longitude: venue.longitude });
      }
      if (params.venue || params.section)
        router.setParams({
          venue: undefined,
          section: undefined,
          view: params.venue ? 'map' : params.view,
        });
    }, 0);
    return () => clearTimeout(timer);
  }, [params.venue, params.view, params.section, catalogue, setCity, interactWithMap]);
  async function locate() {
    interactWithMap();
    setLocating(true);
    setLocationMessage('');
    try {
      const p = await getPosition();
      setPosition(p);
      const nearbyCity = cityAtPosition(p);
      if (nearbyCity) setCity(nearbyCity.id);
      setSort('nearby');
      setFocus({ latitude: p.latitude, longitude: p.longitude });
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
    router.push('/route');
  }
  if (!ready)
    return (
      <SafeAreaView className="flex-1 items-center justify-center bg-background">
        <Image
          source={require('../../assets/icon.png')}
          accessibilityLabel="Gaute"
          style={{ width: 80, height: 80, borderRadius: 20 }}
        />
        <ActivityIndicator
          accessibilityLabel={t('Loading prices')}
          style={{ marginTop: 20 }}
          color={colors.primary}
        />
      </SafeAreaView>
    );
  function selectTab(next: Tab) {
    interactWithMap();
    setFocus(undefined);
    setOverview(0);
    setTab(next);
    router.setParams({ view: next });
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
    } else router.push({ pathname: '/venue/[id]', params: { id: venue.id } });
  }
  function clearPriceFilters() {
    setFilters(DEFAULT_MAP_FILTERS);
  }
  function resetFilters() {
    setQuery('');
    setFilters(DEFAULT_MAP_FILTERS);
    dismissSelection();
  }
  const noMatches = !catalogue.fetchedAt ? (
    <EmptyState
      title={t(!ready || refreshing ? 'Loading prices…' : 'Prices couldn’t load')}
      description={t(
        !ready || refreshing ? 'This may take a moment.' : 'Check your connection and try again.',
      )}
      className="bg-card px-5 py-5"
    >
      {!ready || refreshing ? (
        <ActivityIndicator color={colors.primary} />
      ) : (
        <Button variant="outline" onPress={() => void refresh()}>
          <Text>{t('Retry')}</Text>
        </Button>
      )}
    </EmptyState>
  ) : (
    <EmptyState
      title={t('No matching places or beers')}
      description={t('Try another search or fewer filters.')}
      className="px-5 py-5"
    >
      <View className="gap-2">
        <Button variant="outline" onPress={resetFilters}>
          <Text>{t('Reset search & filters')}</Text>
        </Button>
      </View>
    </EmptyState>
  );
  return (
    <SafeAreaView
      className="flex-1 bg-background"
      onStartShouldSetResponderCapture={() => {
        interactWithMap();
        return false;
      }}
    >
      <View className="z-10 border-b border-border bg-card">
        <View className="w-full max-w-6xl self-center px-2 py-2">
          <View className="flex-row items-center gap-1">
            <Image
              source={require('../../assets/icon.png')}
              accessibilityLabel="Gaute"
              style={{
                width: 32,
                height: 32,
                borderRadius: 9,
                marginHorizontal: 4,
              }}
            />
            {tab === 'tonight' ? (
              <Text className="flex-1 px-2 text-lg font-bold">{t('Tonight')}</Text>
            ) : (
              <View
                className={`min-w-0 flex-1 flex-row items-center rounded-xl border bg-background pl-3 web:focus-within:border-ring web:focus-within:ring-2 web:focus-within:ring-ring/30 ${searchFocused ? 'border-ring' : 'border-input'}`}
              >
                <Search size={17} color={colors.mutedForeground} />
                <Input
                  accessibilityLabel={t('Search bars')}
                  placeholder={t('Search bars')}
                  value={query}
                  onChangeText={(value) => {
                    interactWithMap();
                    setQuery(value);
                    dismissSelection();
                  }}
                  autoCorrect={false}
                  autoCapitalize="none"
                  returnKeyType="search"
                  underlineColorAndroid="transparent"
                  onFocus={() => {
                    interactWithMap();
                    setSearchFocused(true);
                  }}
                  onBlur={() => setSearchFocused(false)}
                  onSubmitEditing={() => selectTab('list')}
                  className="h-11 w-0 min-w-0 flex-1 rounded-none border-0 bg-transparent dark:bg-transparent px-2 py-2 shadow-none focus-visible:border-transparent focus-visible:ring-0"
                />
                {!!query && (
                  <Button
                    variant="ghost"
                    size="icon"
                    accessibilityLabel={t('Clear search')}
                    onPress={() => setQuery('')}
                  >
                    <X size={17} color={colors.mutedForeground} />
                  </Button>
                )}
              </View>
            )}
            {tab !== 'tonight' && (
              <Button
                variant={filtersOpen || filterCount ? 'secondary' : 'ghost'}
                size="icon"
                accessibilityLabel={t('Filters%{v0}', { v0: filterCount ? t(', active') : '' })}
                accessibilityState={{ expanded: filtersOpen }}
                onPress={() => {
                  setFiltersOpen(!filtersOpen);
                }}
              >
                <SlidersHorizontal size={20} color={colors.primary} />
                {filterCount > 0 && (
                  <View className="absolute right-1 top-1 h-2 w-2 rounded-full bg-primary" />
                )}
              </Button>
            )}
            <NotificationButton />
            <Button
              variant="ghost"
              size="icon"
              accessibilityLabel={t('Account')}
              onPress={() => {
                setFiltersOpen(false);
                router.push('/account');
              }}
            >
              <CircleUserRound size={22} color={colors.primary} />
            </Button>
          </View>
          {tab !== 'tonight' && readonly && (
            <Button
              variant="ghost"
              size="sm"
              onPress={() => {
                router.setParams({ view: 'tonight', section: 'people' });
              }}
            >
              <Text>{t('Viewing a shared plan · Switch to your plan in People')}</Text>
            </Button>
          )}
          {tab !== 'tonight' && !!sharedError && (
            <Text accessibilityRole="alert" className="px-2 text-xs text-destructive">
              {t(sharedError)}
            </Text>
          )}
          {needsSyncNotice(message) && (
            <Text
              accessibilityLiveRegion="polite"
              className="mt-2 px-2 text-xs leading-5 text-muted-foreground"
            >
              {t(message)}
            </Text>
          )}
        </View>
      </View>
      {filtersOpen && (
        <MapFilters
          value={filters}
          beers={beers}
          currency={currencyPreference.mode === 'personal' ? currency : CITIES[city].currency}
          timeZone={CITIES[city].timeZone}
          onApply={(next) => {
            if (next.beerId && next.beerId !== filters.beerId) {
              setFocus(undefined);
              setOverview((value) => value + 1);
            }
            setFilters(next);
            dismissSelection();
            setFiltersOpen(false);
          }}
          onClose={() => setFiltersOpen(false)}
        />
      )}
      {tab !== 'tonight' ? (
        <>
          {!!locationMessage && (
            <Text accessibilityRole="alert" className="bg-card px-4 py-2 text-sm text-destructive">
              {t(locationMessage)}
            </Text>
          )}
          {tab === 'map' ? (
            <View className="min-h-0 flex-1 overflow-hidden">
              {ready && startup.loaded && !!catalogue.fetchedAt && (
                <BeerMap
                  city={city}
                  points={points}
                  unpricedVenues={unpricedVenues}
                  overview={overview}
                  overviewCity={filters.beerId ? city : undefined}
                  initialView={startup.initialView}
                  onInteraction={interactWithMap}
                  onViewChange={(view) => {
                    startup.rememberView(view);
                    if (view.zoom < CITY_AGGREGATE_ZOOM) return;
                    const visibleCity = cityAtPosition(view);
                    if (visibleCity && visibleCity.id !== city) setCity(visibleCity.id);
                  }}
                  onCitySelect={(next) => {
                    interactWithMap();
                    setCity(next);
                    dismissSelection();
                    setFocus({ ...CITIES[next].center, zoom: 12 });
                  }}
                  onSelect={(id) => {
                    if (selected === id) {
                      dismissSelection();
                      return;
                    }
                    setClusterVenues([]);
                    setSelected(id);
                    setMapTarget(
                      points.some((point) => point.venue.id === id)
                        ? undefined
                        : catalogue.venues.find((venue) => venue.id === id),
                    );
                  }}
                  onCluster={(venues) => {
                    dismissSelection();
                    setClusterQuery('');
                    setClusterVenues(venues);
                  }}
                  target={unpricedTarget}
                  focus={focus}
                  location={position}
                  selected={selected}
                  onDismiss={dismissSelection}
                />
              )}
              {!!query.trim() &&
                results.length > 0 &&
                !active &&
                !unpricedTarget &&
                !clusterVenues.length && (
                  <View className="absolute left-3 right-16 top-3 max-w-sm rounded-xl border border-border bg-card p-2 shadow-sm">
                    {results.slice(0, 3).map((result) => (
                      <Pressable
                        key={result.venue.id}
                        accessibilityRole="button"
                        accessibilityLabel={t('Show ') + result.venue.name}
                        className="min-h-11 justify-center border-b border-border px-2 py-2"
                        onPress={() => showOnMap(result.venue)}
                      >
                        <Text numberOfLines={1} className="text-sm font-semibold">
                          {result.venue.name}
                        </Text>
                        {result.offer ? (
                          <Text
                            numberOfLines={1}
                            className="text-xs text-muted-foreground"
                          >{`${result.offer.beer} · ${format(perHalf(result.offer), result.offer.currency || cityForVenue(result.venue).currency)} / ${money(0.5)} L`}</Text>
                        ) : (
                          <UnavailablePrice venue={result.venue} date={date} />
                        )}
                      </Pressable>
                    ))}
                    <Button variant="ghost" size="sm" onPress={() => selectTab('list')}>
                      <Text>{t('See all %{count} results', { count: results.length })}</Text>
                    </Button>
                  </View>
                )}
              <View className="absolute right-4 top-3 z-20 rounded-md border border-border bg-card shadow-lg shadow-black/25">
                <Button
                  variant="ghost"
                  size="icon"
                  className="rounded-b-none"
                  accessibilityLabel={t('Locate me on map')}
                  disabled={locating}
                  onPress={() => void locate()}
                >
                  {locating ? (
                    <ActivityIndicator
                      color={colors.primary}
                      accessibilityLabel={t('Finding your position')}
                    />
                  ) : (
                    <LocateFixed size={21} color={position ? colors.primary : colors.foreground} />
                  )}
                </Button>
                <Separator />
                <Button
                  variant="ghost"
                  size="icon"
                  className="rounded-t-none"
                  accessibilityLabel={t('Plan a route')}
                  onPress={openRoute}
                >
                  <Route size={21} color={colors.foreground} />
                </Button>
              </View>
              {clusterVenues.length > 0 && (
                <View
                  className="absolute bottom-3 left-3 right-3 max-w-sm overflow-hidden rounded-xl border border-border bg-card shadow-sm"
                  style={{ height: '55%' }}
                >
                  <View className="flex-row items-center px-3 pt-2">
                    <Text accessibilityRole="header" className="flex-1 text-base font-bold">
                      {clusterVenues.length} {t('places here')}
                    </Text>
                    <Button
                      variant="ghost"
                      size="icon"
                      accessibilityLabel={t('Close')}
                      onPress={() => setClusterVenues([])}
                    >
                      <X size={19} color={colors.mutedForeground} />
                    </Button>
                  </View>
                  <View className="px-3 pb-2">
                    <Input
                      accessibilityLabel={t('Search places in this cluster')}
                      placeholder={t('Find a place here')}
                      value={clusterQuery}
                      onChangeText={setClusterQuery}
                      autoCorrect={false}
                    />
                  </View>
                  <FlatList
                    showsVerticalScrollIndicator={false}
                    data={clusterMatches}
                    keyExtractor={(venue) => venue.id}
                    keyboardShouldPersistTaps="handled"
                    initialNumToRender={6}
                    maxToRenderPerBatch={8}
                    windowSize={5}
                    ListEmptyComponent={
                      <Text className="p-3 text-sm text-muted-foreground">
                        {t('No places found. Try another search.')}
                      </Text>
                    }
                    renderItem={({ item: venue }) => {
                      const offer = matchingOffers.get(venue.id);
                      return (
                        <Pressable
                          accessibilityRole="button"
                          accessibilityLabel={t('Show ') + venue.name}
                          className="min-h-14 gap-1 border-t border-border px-3 py-3"
                          onPress={() => showOnMap(venue)}
                        >
                          <Text className="text-sm font-semibold">{venue.name}</Text>
                          <Text numberOfLines={1} className="text-xs text-muted-foreground">
                            {venue.address}
                          </Text>
                          {offer ? (
                            <Text className="text-xs text-muted-foreground">{`${format(perHalf(offer), offer.currency || cityForVenue(venue).currency)} / ${money(0.5)} L`}</Text>
                          ) : (
                            <UnavailablePrice venue={venue} date={date} />
                          )}
                        </Pressable>
                      );
                    }}
                  />
                </View>
              )}
              {(unpricedTarget || active || results.length === 0) && (
                <ScrollView
                  className="absolute bottom-6 left-3 right-3 max-w-sm"
                  style={{ maxHeight: '75%' }}
                  keyboardShouldPersistTaps="handled"
                  showsVerticalScrollIndicator={false}
                >
                  {unpricedTarget ? (
                    <Card testID={'venue-card-' + unpricedTarget.id} className="gap-0 p-3">
                      <View className="flex-row items-start gap-2">
                        <Pressable
                          accessibilityRole="button"
                          accessibilityLabel={t('Details for ') + unpricedTarget.name}
                          className="min-h-11 min-w-0 flex-1 justify-center"
                          onPress={() =>
                            router.push({
                              pathname: '/venue/[id]',
                              params: { id: unpricedTarget.id },
                            })
                          }
                        >
                          <Text numberOfLines={2} className="text-base font-semibold leading-5">
                            {unpricedTarget.name}
                          </Text>
                        </Pressable>
                        <Button
                          variant="ghost"
                          size="icon"
                          accessibilityLabel={t('Close')}
                          onPress={dismissSelection}
                        >
                          <X size={19} color={colors.mutedForeground} />
                        </Button>
                      </View>
                      <View className="flex-row items-center gap-3">
                        <View className="min-w-0 flex-1">
                          <UnavailablePrice
                            venue={unpricedTarget}
                            date={date}
                            onClearFilters={clearPriceFilters}
                          />
                        </View>
                      </View>
                    </Card>
                  ) : active ? (
                    <VenueCard
                      venue={active.venue}
                      offer={active.offer}
                      distance={active.distance}
                      compact
                      onDismiss={dismissSelection}
                    />
                  ) : (
                    noMatches
                  )}
                </ScrollView>
              )}
            </View>
          ) : (
            <FlatList
              showsVerticalScrollIndicator={false}
              className="flex-1"
              data={results}
              keyExtractor={(p) => p.venue.id}
              keyboardShouldPersistTaps="handled"
              keyboardDismissMode="on-drag"
              contentContainerStyle={{ ...contentStyle, gap: 12 }}
              refreshControl={
                <RefreshControl
                  refreshing={refreshing}
                  onRefresh={() => void refresh()}
                  tintColor={colors.primary}
                />
              }
              ListHeaderComponent={
                <View className="flex-row gap-2">
                  <Button
                    variant={sort === 'price' ? 'secondary' : 'outline'}
                    size="sm"
                    accessibilityState={{ selected: sort === 'price' }}
                    onPress={() => setSort('price')}
                  >
                    <Text>{t('Cheapest')}</Text>
                  </Button>
                  <Button
                    variant={sort === 'nearby' ? 'secondary' : 'outline'}
                    size="sm"
                    disabled={locating}
                    accessibilityState={{ selected: sort === 'nearby' }}
                    onPress={() => (position ? setSort('nearby') : void locate())}
                  >
                    <LocateFixed size={16} color={colors.primary} />
                    <Text>{locating ? t('Locating…') : t('Near me')}</Text>
                  </Button>
                </View>
              }
              renderItem={({ item: p }) => (
                <View className="gap-3">
                  {p.offer ? (
                    <VenueCard venue={p.venue} offer={p.offer} distance={p.distance} />
                  ) : (
                    <Card className="gap-0 p-4">
                      <Pressable
                        accessibilityRole="button"
                        accessibilityLabel={t('Details for ') + p.venue.name}
                        className="min-h-11 gap-1"
                        onPress={() =>
                          router.push({ pathname: '/venue/[id]', params: { id: p.venue.id } })
                        }
                      >
                        <Text className="text-lg font-semibold">{p.venue.name}</Text>
                        <Text className="text-sm text-muted-foreground">{p.venue.address}</Text>
                        <UnavailablePrice venue={p.venue} date={date} />
                      </Pressable>
                    </Card>
                  )}
                </View>
              )}
              ListEmptyComponent={noMatches}
              initialNumToRender={8}
              maxToRenderPerBatch={8}
              windowSize={7}
            />
          )}
        </>
      ) : (
        <Tonight
          key={tonightRequest.key}
          initialPanel={tonightRequest.panel}
          onExplore={() => selectTab('map')}
        />
      )}
      <View className="border-t border-border bg-card">
        <View
          accessibilityRole="tablist"
          className="w-full max-w-xl flex-row self-center px-2 py-1"
        >
          {(
            [
              { key: 'map', label: t('Explore'), Icon: MapPin },
              { key: 'list', label: t('Prices'), Icon: List },
              { key: 'tonight', label: t('Tonight'), Icon: CheckCheck },
            ] as const
          ).map(({ key, label, Icon }) => (
            <Pressable
              key={key}
              accessibilityRole="tab"
              aria-selected={tab === key}
              accessibilityState={{ selected: tab === key }}
              accessibilityLabel={
                label +
                (key === 'tonight' ? ' ' + t('barCount', { count: plannedBars(plan).length }) : '')
              }
              onPress={() => {
                selectTab(key);
                setFiltersOpen(false);
              }}
              className={
                'min-h-11 flex-1 flex-row items-center justify-center gap-2 rounded-xl ' +
                (tab === key ? 'bg-secondary' : '')
              }
            >
              <Icon size={20} color={tab === key ? colors.primary : colors.mutedForeground} />
              <Text
                className={
                  'text-xs ' +
                  (tab === key ? 'font-semibold text-primary' : 'text-muted-foreground')
                }
              >
                {label}
                {key === 'tonight' && plan.length ? ' · ' + plannedBars(plan).length : ''}
              </Text>
            </Pressable>
          ))}
        </View>
      </View>
    </SafeAreaView>
  );
}
