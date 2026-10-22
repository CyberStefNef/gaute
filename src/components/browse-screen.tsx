import React from 'react';
import {
  View,
  ScrollView,
  FlatList,
  Pressable,
  RefreshControl,
  ActivityIndicator,
  Image,
  type ViewInstance,
} from 'react-native';
import { SafeAreaView } from './ui/safe-area';
import { CITY_AGGREGATE_ZOOM } from '@/lib/map-startup';
import { NotificationButton } from './notification-button';
import Tonight from './tonight';
import { Card } from './ui/card';
import { contentStyle, EmptyState } from './screen';
import Search from 'lucide-react-native/icons/search';
import LocateFixed from 'lucide-react-native/icons/locate-fixed';
import Route from 'lucide-react-native/icons/route';
import SlidersHorizontal from 'lucide-react-native/icons/sliders-horizontal';
import X from 'lucide-react-native/icons/x';
import CircleUserRound from 'lucide-react-native/icons/circle-user-round';
import { Text } from './ui/text';
import { Button } from './ui/button';
import { Input } from './ui/input';
import { Separator } from './ui/separator';
import BeerMap from './beer-map';
import { MapLoadStatus } from './map-load-status';
import { VenueCard } from './venue-card';
import { UnavailablePrice } from './unavailable-price';
import { perHalf } from '@/lib/domain';
import { comparisonPriceLabel, priceAccessibilityLabel } from '@/lib/price-estimates';
import { needsSyncNotice } from '@/lib/copy';
import { cityAtPosition, cityForVenue, CITIES } from '@/lib/cities';
import { useGaute } from '@/lib/gaute-context';
import { webAttributes } from '@/lib/web-attributes';
import Animated, { useAnimatedRef } from 'react-native-reanimated';
import {
  CompanionSurfaceScope,
  CompanionScrollProvider,
  useCompanionScroll,
} from '@gaute/companion-engine/react-native';
import { useBrowse } from '@/lib/browse-context';
import type { AppTab } from '@/lib/navigation';
import { useAppNavigation } from '@/lib/use-app-navigation';
export function BrowseScreen({ tab }: { tab: AppTab }) {
  const gaute = useGaute();
  const navigation = useAppNavigation();
  const priceScrollRef = useAnimatedRef<FlatList>();
  const priceScroll = useCompanionScroll('list', tab === 'list' ? priceScrollRef : null);
  const accountButton = React.useRef<ViewInstance>(null);
  const {
    t,
    date,
    money,
    format,
    colors,
    catalogue,
    city,
    setCity,
    ready,
    refreshing,
    refresh,
    message,
    sharedError,
    readonly,
    locating,
    focus,
    setFocus,
    setMapTarget,
    filters,
    searchFocused,
    setSearchFocused,
    overview,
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
    venueLink,
    startup,
    interactWithMap,
    results,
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
  } = useBrowse();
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
    <CompanionSurfaceScope scope={tab}>
      <SafeAreaView
        edges={['top', 'left', 'right']}
        {...webAttributes({ companionScope: tab })}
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
                  variant={filterCount ? 'secondary' : 'ghost'}
                  size="icon"
                  accessibilityLabel={t('Filters%{v0}', { v0: filterCount ? t(', active') : '' })}
                  onPressIn={() => gaute.prepare()}
                  onPress={() => navigation.open('/filters')}
                >
                  <SlidersHorizontal size={20} color={colors.primary} />
                  {filterCount > 0 && (
                    <View className="absolute right-1 top-1 h-2 w-2 rounded-full bg-primary" />
                  )}
                </Button>
              )}
              <NotificationButton />
              <Button
                ref={accountButton}
                variant="ghost"
                size="icon"
                accessibilityLabel={t('Account')}
                onLayout={() =>
                  accountButton.current?.measureInWindow((x, y, width, height) => {
                    gaute.accountIcon = { x: x + width / 2, y: y + height / 2 };
                  })
                }
                onPressIn={() => gaute.prepare()}
                onPress={() => {
                  navigation.open('/account');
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
                  navigation.open(
                    { pathname: '/tonight', params: { section: 'people' } },
                    'navigate',
                  );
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
        {tab !== 'tonight' ? (
          <>
            {tab === 'map' &&
              venueLink &&
              (venueLink.status === 'loading' || venueLink.status === 'failed') && (
                <View className="gap-2 bg-card px-4 py-2">
                  <Text accessibilityLiveRegion="polite" className="text-sm text-muted-foreground">
                    {t(
                      venueLink.status === 'loading'
                        ? 'Loading prices…'
                        : 'Connect to the internet to download prices. They will be saved for offline use.',
                    )}
                  </Text>
                  {venueLink.status === 'failed' && (
                    <Button variant="outline" size="sm" onPress={() => void venueLink.retry()}>
                      <Text>{t('Retry')}</Text>
                    </Button>
                  )}
                </View>
              )}
            {!!locationMessage && (
              <Text
                accessibilityRole="alert"
                className="bg-card px-4 py-2 text-sm text-destructive"
              >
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
                    <View className="absolute left-3 right-16 top-3 max-w-sm rounded-xl border border-border bg-card p-2 shadow-xs">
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
                            >{`${result.offer.beer} · ${priceAccessibilityLabel(result.offer, comparisonPriceLabel(result.offer, format(perHalf(result.offer), result.offer.currency || cityForVenue(result.venue).currency)), t('Estimated price'), t('Estimated serving size'))} / ${money(0.5)} L`}</Text>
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
                      <LocateFixed
                        size={21}
                        color={position ? colors.primary : colors.foreground}
                      />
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
                <MapLoadStatus city={city} />
                {clusterVenues.length > 0 && (
                  <View
                    className="absolute bottom-3 left-3 right-3 max-w-sm overflow-hidden rounded-xl border border-border bg-card shadow-xs"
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
                              <Text className="text-xs text-muted-foreground">{`${priceAccessibilityLabel(offer, comparisonPriceLabel(offer, format(perHalf(offer), offer.currency || cityForVenue(venue).currency)), t('Estimated price'), t('Estimated serving size'))} / ${money(0.5)} L`}</Text>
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
                              navigation.open({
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
                        comparisonEligible={active.comparisonEligible}
                        distance={active.distance}
                        distanceApproximate={active.distanceApproximate}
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
              <CompanionScrollProvider
                offset={priceScroll.offset}
                activity={priceScroll.activity}
                readOffset={priceScroll.readOffset}
              >
                <Animated.FlatList
                  ref={priceScrollRef}
                  onScroll={priceScroll.onScroll}
                  onScrollBeginDrag={priceScroll.begin}
                  onMomentumScrollBegin={priceScroll.begin}
                  scrollEventThrottle={16}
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
                        <VenueCard
                          venue={p.venue}
                          offer={p.offer}
                          distance={p.distance}
                          distanceApproximate={p.distanceApproximate}
                        />
                      ) : (
                        <Card className="gap-0 p-4">
                          <Pressable
                            accessibilityRole="button"
                            accessibilityLabel={t('Details for ') + p.venue.name}
                            className="min-h-11 gap-1"
                            onPress={() =>
                              navigation.open({
                                pathname: '/venue/[id]',
                                params: { id: p.venue.id },
                              })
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
                  onScrollEndDrag={() => gaute.pageChanged()}
                  onMomentumScrollEnd={() => gaute.pageChanged()}
                  maxToRenderPerBatch={8}
                  windowSize={7}
                />
              </CompanionScrollProvider>
            )}
          </>
        ) : (
          <Tonight initialPanel={tonightPanel} onExplore={() => selectTab('map')} />
        )}
      </SafeAreaView>
    </CompanionSurfaceScope>
  );
}
