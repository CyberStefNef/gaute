import { useShallow } from 'zustand/react/shallow';
import { useStore } from '@/lib/store';
import { useCatalogueData, useCatalogueStatus } from '@/lib/catalogue-provider';
import { useAppTheme } from '@/lib/appearance';
import { useCurrency } from '@/lib/currency-context';
import { useTranslation } from '@/lib/language';
import React from 'react';
import { BrowseHeader } from './browse-header';
import { BrowseVenueLink } from './browse-venue-link';
import { TabActivity } from './tab-activity';
import { HiddenScreenFreeze } from './hidden-screen-freeze';
import {
  View,
  ScrollView,
  Pressable,
  RefreshControl,
  ActivityIndicator,
  type ViewInstance,
} from 'react-native';
import { SafeAreaView } from './ui/safe-area';
import { CITY_AGGREGATE_ZOOM } from '@/lib/map-startup';
import { Card } from './ui/card';
import { contentStyle } from './screen';
import List from 'lucide-react-native/icons/list';
import LocateFixed from 'lucide-react-native/icons/locate-fixed';
import MapIcon from 'lucide-react-native/icons/map';
import Route from 'lucide-react-native/icons/route';
import X from 'lucide-react-native/icons/x';
import { Text } from './ui/text';
import { Button } from './ui/button';
import { Input } from './ui/input';
import { Separator } from './ui/separator';
import { BeerMap } from './lazy-maps';
import { LazyFeatureBoundary, retryableLazy } from './lazy-feature';
import { MapLoadStatus } from './map-load-status';
import { BrowseResultsStatus } from './browse-results-status';
import { VenueCard } from './venue-card';
import { UnavailablePrice } from './unavailable-price';
import { perHalf } from '@/lib/domain';
import { comparisonPriceLabel, priceAccessibilityLabel } from '@/lib/price-estimates';
import { cityAtPosition, cityForVenue } from '@/lib/cities';
import { useGaute } from '@/lib/gaute-context';
import { webAttributes } from '@/lib/web-attributes';
import { createAnimatedComponent, useAnimatedRef } from 'react-native-reanimated';
import { FlashList } from '@shopify/flash-list';
import type { VenueResult } from '@/lib/venue-search';
import {
  CompanionSurfaceScope,
  CompanionScrollProvider,
  useCompanionScroll,
} from '@gaute/companion-engine/react-native';
import { useBrowse } from '@/lib/browse-context';
import type { AppTab } from '@/lib/navigation';
import { useAppNavigation } from '@/lib/use-app-navigation';
import { useTourTarget } from './use-tour-target';
const AnimatedPricesList = createAnimatedComponent(FlashList<VenueResult>);
// Prices, Explore and Tonight share this screen. Load the sortable plan only when
// its tab first renders, so Prices does not wait for it (maps: see lazy-maps).
const Tonight = retryableLazy(() => import('./tonight'));
// Search and sorting replace/reorder results; preserving an item anchor would
// move the viewport as the order changes. Tab switches retain the mounted list.
const resultScrollPosition = { disabled: true };
const catalogueFetched = (catalogue: { fetchedAt?: unknown }) => !!catalogue.fetchedAt;
const resultKey = (result: VenueResult) => result.venue.id;
const resultType = (result: VenueResult) => (result.offer ? 'priced' : 'unpriced');

export const BrowseScreen = React.memo(function BrowseScreen({
  tab,
}: {
  tab: Extract<AppTab, 'map' | 'list' | 'tonight'>;
}) {
  const interactWithMap = useBrowse((state) => state.interactWithMap);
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
        <BrowseHeader tab={tab} />
        {tab === 'tonight' ? (
          <HiddenScreenFreeze>
            <TonightBrowseContent />
          </HiddenScreenFreeze>
        ) : (
          <>
            {tab === 'map' && <BrowseVenueLink />}
            <BrowseLocationNotice />
            {tab === 'map' ? (
              <MapBrowseContent />
            ) : (
              <HiddenScreenFreeze>
                <PricesBrowseContent />
              </HiddenScreenFreeze>
            )}
          </>
        )}
      </SafeAreaView>
    </CompanionSurfaceScope>
  );
});
function BrowseLocationNotice() {
  const message = useBrowse((state) => state.locationMessage);
  const { t } = useTranslation();
  return message ? (
    <Text accessibilityRole="alert" className="bg-card px-4 py-2 text-sm text-destructive">
      {t(message)}
    </Text>
  ) : null;
}
function TonightBrowseContent() {
  const ready = useStore((state) => state.ready);
  const selectTab = useBrowse((state) => state.selectTab);
  const { colors } = useAppTheme();
  const loading = (
    <View className="flex-1 items-center justify-center">
      <ActivityIndicator color={colors.primary} />
    </View>
  );
  return ready ? (
    <LazyFeatureBoundary retry={Tonight.reset}>
      <React.Suspense fallback={loading}>
        <Tonight onExplore={() => selectTab('map')} />
      </React.Suspense>
    </LazyFeatureBoundary>
  ) : (
    loading
  );
}
function useResultsStatus(compact = false) {
  const catalogue = useCatalogueData();
  const { refresh, refreshing, partial, incomplete, cataloguePaused } = useCatalogueStatus();
  const { resultsUpdating, resultsError, retryResults, resetFilters } = useBrowse(
    useShallow((state) => ({
      resultsUpdating: state.resultsUpdating,
      resultsError: state.resultsError,
      retryResults: state.retryResults,
      resetFilters: state.resetFilters,
    })),
  );
  return (
    <BrowseResultsStatus
      compact={compact}
      catalogueLoaded={!!catalogue.fetchedAt}
      fetching={refreshing}
      // Other cities may still hold a match; do not call the search empty yet.
      updating={resultsUpdating || partial}
      failed={resultsError !== undefined}
      incomplete={incomplete}
      offline={cataloguePaused}
      onRetry={() => {
        if (!catalogue.fetchedAt || incomplete) void refresh();
        retryResults();
      }}
      onReset={resetFilters}
    />
  );
}
function MapCanvas() {
  const catalogue = useCatalogueData();
  const { city, setCity } = useStore(
    useShallow((state) => ({ city: state.city, setCity: state.setCity })),
  );
  const {
    focus,
    setFocus,
    setMapTarget,
    filters,
    overview,
    setClusterVenues,
    setClusterQuery,
    selected,
    setSelected,
    position,
    startup,
    interactWithMap,
    points,
    unpricedVenues,
    unpricedTarget,
    dismissSelection,
  } = useBrowse(
    useShallow((state) => ({
      focus: state.focus,
      setFocus: state.setFocus,
      setMapTarget: state.setMapTarget,
      filters: state.filters,
      overview: state.overview,
      setClusterVenues: state.setClusterVenues,
      setClusterQuery: state.setClusterQuery,
      selected: state.selected,
      setSelected: state.setSelected,
      position: state.position,
      startup: state.startup,
      interactWithMap: state.interactWithMap,
      points: state.points,
      unpricedVenues: state.unpricedVenues,
      unpricedTarget: state.unpricedTarget,
      dismissSelection: state.dismissSelection,
    })),
  );
  return (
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
        setCity(next);
        setFocus(undefined);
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
  );
}
function MapBrowseContent() {
  const [clusterContentHeight, setClusterContentHeight] = React.useState<number>();
  const { t, number: money } = useTranslation();
  const { format } = useCurrency();
  const { colors } = useAppTheme();
  const navigation = useAppNavigation();
  const city = useStore((state) => state.city);
  const noMatches = useResultsStatus(true);
  const {
    date,
    clusterVenues,
    setClusterVenues,
    clusterQuery,
    setClusterQuery,
    query,
    position,
    results,
    matchingOffers,
    clusterMatches,
    active,
    unpricedTarget,
    locating,
    locate,
    openRoute,
    selectTab,
    dismissSelection,
    showOnMap,
    clearPriceFilters,
  } = useBrowse(
    useShallow((state) => ({
      date: state.date,
      clusterVenues: state.clusterVenues,
      setClusterVenues: state.setClusterVenues,
      clusterQuery: state.clusterQuery,
      setClusterQuery: state.setClusterQuery,
      query: state.query,
      position: state.position,
      results: state.results,
      matchingOffers: state.matchingOffers,
      clusterMatches: state.clusterMatches,
      active: state.active,
      unpricedTarget: state.unpricedTarget,
      locating: state.locating,
      locate: state.locate,
      openRoute: state.openRoute,
      selectTab: state.selectTab,
      dismissSelection: state.dismissSelection,
      showOnMap: state.showOnMap,
      clearPriceFilters: state.clearPriceFilters,
    })),
  );
  return (
    <View className="min-h-0 flex-1 overflow-hidden">
      <TabActivity>
        <MapCanvas />
      </TabActivity>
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
      <View className="absolute right-4 top-3 z-20 overflow-hidden rounded-md border border-border bg-card shadow-md shadow-black/10">
        <Button
          variant="ghost"
          size="icon"
          className="rounded-none"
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
          className="rounded-none"
          accessibilityLabel={t('Plan a route')}
          onPress={openRoute}
        >
          <Route size={21} color={colors.foreground} />
        </Button>
      </View>
      {!query.trim() && (
        <Button
          variant="outline"
          size="sm"
          className="absolute left-4 top-3 z-20 border border-border bg-card shadow-md shadow-black/10"
          onPress={() => selectTab('list')}
        >
          <List size={16} color={colors.foreground} />
          <Text>{t('List')}</Text>
        </Button>
      )}
      <MapLoadStatus city={city} />
      {clusterVenues.length > 0 && (
        <View
          className="absolute bottom-3 left-3 right-3 max-w-sm overflow-hidden rounded-xl border border-border bg-card shadow-xs"
          style={{ maxHeight: '55%' }}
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
          <FlashList
            // Start with enough room to measure; then fit the actual rows. The
            // panel cap and flexShrink keep longer lists bounded and scrollable.
            style={{
              height: clusterContentHeight ?? 200,
              flexBasis: 'auto',
              flexGrow: 0,
              flexShrink: 1,
            }}
            onContentSizeChange={(_width, height) => {
              if (height > 0) setClusterContentHeight(Math.ceil(height));
            }}
            showsVerticalScrollIndicator={false}
            data={clusterMatches}
            keyExtractor={(venue) => venue.id}
            keyboardShouldPersistTaps="handled"
            maintainVisibleContentPosition={resultScrollPosition}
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
      {!unpricedTarget && !active && !clusterVenues.length && results.length === 0 && (
        <View pointerEvents="box-none" className="absolute bottom-3 left-3 right-16 max-w-sm">
          {noMatches}
        </View>
      )}
      {(unpricedTarget || active) && (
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
          ) : null}
        </ScrollView>
      )}
    </View>
  );
}
function PricesBrowseContent() {
  const { t } = useTranslation();
  const { colors } = useAppTheme();
  const gaute = useGaute();
  const navigation = useAppNavigation();
  const { refresh, refreshing } = useCatalogueStatus();
  // The first load has its own status card; a second spinner would cover the sort chips.
  const pricesShown = useCatalogueData(catalogueFetched);
  const priceScrollRef = useAnimatedRef<typeof AnimatedPricesList>();
  const priceScroll = useCompanionScroll('list', priceScrollRef, {
    inset: contentStyle.paddingBottom,
  });
  const sortRow = React.useRef<ViewInstance>(null);
  useTourTarget('price-sort', sortRow);
  const noMatches = useResultsStatus();
  const { date, locating, position, sort, setSort, locate, results, selectTab } = useBrowse(
    useShallow((state) => ({
      selectTab: state.selectTab,
      date: state.date,
      locating: state.locating,
      position: state.position,
      sort: state.sort,
      setSort: state.setSort,
      locate: state.locate,
      results: state.results,
    })),
  );
  return (
    <CompanionScrollProvider
      offset={priceScroll.offset}
      activity={priceScroll.activity}
      readOffset={priceScroll.readOffset}
      extent={priceScroll.extent}
    >
      <AnimatedPricesList
        ref={priceScrollRef}
        onScroll={priceScroll.onScroll}
        onContentSizeChange={priceScroll.onContentSizeChange}
        onScrollBeginDrag={priceScroll.begin}
        onMomentumScrollBegin={priceScroll.begin}
        scrollEventThrottle={16}
        showsVerticalScrollIndicator={false}
        style={{ flex: 1 }}
        data={results}
        keyExtractor={resultKey}
        getItemType={resultType}
        maintainVisibleContentPosition={resultScrollPosition}
        keyboardShouldPersistTaps="handled"
        keyboardDismissMode="on-drag"
        contentContainerStyle={contentStyle}
        ListHeaderComponentStyle={{ paddingBottom: 12 }}
        refreshControl={
          <RefreshControl
            refreshing={pricesShown && refreshing}
            onRefresh={() => void refresh()}
            tintColor={colors.primary}
          />
        }
        ListHeaderComponent={
          <View ref={sortRow} collapsable={false} className="flex-row gap-2">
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
              <LocateFixed size={16} color={colors.foreground} />
              <Text>{locating ? t('Locating…') : t('Near me')}</Text>
            </Button>
            <Button
              variant="outline"
              size="sm"
              className="ml-auto"
              onPress={() => selectTab('map')}
            >
              <MapIcon size={16} color={colors.foreground} />
              <Text>{t('Map')}</Text>
            </Button>
          </View>
        }
        renderItem={({ item: p }) => (
          <View className="pb-3">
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
        onScrollEndDrag={() => gaute.pageChanged()}
        onMomentumScrollEnd={() => gaute.pageChanged()}
      />
    </CompanionScrollProvider>
  );
}
