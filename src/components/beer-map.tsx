import { cityMarkerOffsets, cityMarkerWidth } from '@/lib/city-marker-layout';
import {
  CITY_AGGREGATE_ZOOM,
  supportedMapBounds,
  cityNavigationMarkers,
  cityFromMapFeatures,
  cityMapView,
  type MapView,
  type MapFocus,
} from '@/lib/map-startup';
import { createMapPriceFormatter } from '@/lib/currency';
import { approximatePosition, type Position as LocatedPosition } from '@/lib/location-accuracy';
import { useCurrency } from '@/lib/currency-context';
import {
  mapMarkerLayout,
  mapMarkerBounds,
  mapClusterSize,
  MAP_MARKER_HEIGHT,
  MAP_MARKER_TOP,
} from '@/lib/map-markers';
import { useTranslation } from '@/lib/language';
import { useAppTheme } from '@/lib/appearance';
import { useOfflineMapStyle } from '@/lib/map-theme';
import { GauteMapCompanion, type GauteMapHandle } from './gaute-map-companion';
import { MapMarkerPool } from './map-marker-pool';
import { NativeMapBubbles } from './native-map-bubbles';
import { supportsMapBubble } from '@/lib/map-bubble-layers';
import { useMapScreenReader } from '@/lib/use-map-screen-reader';
import type { CompanionVenue } from '@/lib/map-companion';
import React, { useCallback, useMemo, useRef, useEffect, useState } from 'react';
import { View, StyleSheet, Text, Linking, type ViewInstance } from 'react-native';
import { Map, Camera, Marker, type CameraRef, type MapRef } from '@maplibre/maplibre-react-native';
import { perHalf, type Venue } from '@/lib/domain';
import { comparisonPriceLabel, priceAccessibilityLabel } from '@/lib/price-estimates';
import { conditionLabel } from '@/lib/copy';
import { CITIES, cityForVenue, type CityId } from '@/lib/cities';
import { useCitiesRevision } from '@/lib/use-cities-revision';
import { initialMapBounds, createMapViewportUpdates } from '@/lib/native-map-viewport';
import {
  groupMapPoints,
  mapClusterExpansion,
  visibleMapPoints,
  MAP_PLACE_MARKER_WIDTH,
  MAP_PLACE_MARKER_HEIGHT,
  MAP_PLACE_HIT_SIZE,
  type MapPoint,
  type MapVenuePoint,
  type MapGroup,
} from '@/lib/map-points';
import type { MapViewport } from '@/lib/native-map-viewport';
type Position = { latitude: number; longitude: number };
export type MapProps = {
  city?: CityId;
  points: MapPoint[];
  unpricedVenues?: Venue[];
  overview?: number;
  overviewCity?: CityId;
  onRegionChange?: (center: Position) => void;
  onSelect: (id: string) => void;
  onCluster?: (venues: Venue[]) => void;
  onDismiss?: () => void;
  focus?: MapFocus;
  initialView?: MapView | null;
  onViewChange?: (view: MapView) => void;
  onInteraction?: () => void;
  onCitySelect?: (city: CityId) => void;
  selected?: string;
  target?: { id: string; name: string; latitude: number | null; longitude: number | null };
  location?: LocatedPosition;
};

export default function BeerMap({
  initialView,
  onViewChange,
  onInteraction,
  onCitySelect,
  points,
  unpricedVenues = [],
  overview = 0,
  overviewCity,
  onRegionChange,
  onSelect,
  onCluster,
  focus,
  selected,
  location,
  target,
  onDismiss,
}: MapProps) {
  const citiesRevision = useCitiesRevision();
  const screenReader = useMapScreenReader();
  const { t, number: money, locale } = useTranslation();
  const mapPrice = useMemo(() => createMapPriceFormatter(locale), [locale]);
  const { price } = useCurrency();
  const { isDark, colors } = useAppTheme();
  const style = useOfflineMapStyle(isDark);
  // MapLibre stringifies object styles again on every prop update. Camera and
  // selection changes must not serialize every city's base-map layers.
  const mapStyle = useMemo(() => JSON.stringify(style), [style]);
  const [initial] = useState(() => initialView);
  const lastOverview = useRef(0);
  const lastFocus = useRef<MapFocus | undefined>(undefined);
  const camera = useRef<CameraRef>(null);
  const map = useRef<MapRef>(null);
  const mapPressRevision = useRef(0);
  const container = useRef<ViewInstance>(null);
  const companion = useRef<GauteMapHandle>(null);
  const [mapReady, setMapReady] = useState(false);
  const [cameraReady, setCameraReady] = useState(false);
  const [mapSize, setMapSize] = useState({ width: 0, height: 0 });
  const [viewport, setViewport] = useState<MapViewport>({
    zoom: initial?.zoom ?? 6,
  });
  const [viewportUpdates] = useState(() => createMapViewportUpdates(setViewport));
  useEffect(() => () => viewportUpdates.cancel(), [viewportUpdates]);
  const bounds = useMemo(
    () => viewport.bounds ?? initialMapBounds(initial, mapSize),
    [viewport.bounds, initial, mapSize],
  );
  useEffect(() => {
    if (!cameraReady || !overview || overview === lastOverview.current) return;
    const local = overviewCity
      ? points.filter((point) => cityForVenue(point.venue).id === overviewCity)
      : [];
    const coords = (local.length ? local : points)
      .map((point) => point.venue)
      .flatMap((venue) =>
        venue.latitude != null &&
        venue.longitude != null &&
        Number.isFinite(venue.latitude) &&
        Number.isFinite(venue.longitude)
          ? [[venue.longitude, venue.latitude]]
          : [],
      );
    if (!coords.length || !camera.current) return;
    lastOverview.current = overview;
    if (coords.length === 1) {
      camera.current.flyTo({ center: [coords[0][0], coords[0][1]], zoom: 13, duration: 650 });
      return;
    }
    camera.current.fitBounds(
      [
        Math.min(...coords.map((c) => c[0])),
        Math.min(...coords.map((c) => c[1])),
        Math.max(...coords.map((c) => c[0])),
        Math.max(...coords.map((c) => c[1])),
      ],
      { padding: { top: 55, bottom: 90, left: 55, right: 55 }, duration: 650 },
    );
  }, [overview, points, overviewCity, cameraReady]);
  useEffect(() => {
    // Activity reconnects effects on return; do not replay an already applied
    // startup/selection focus over the viewport the user subsequently chose.
    if (!focus || !cameraReady || !camera.current || focus === lastFocus.current) return;
    lastFocus.current = focus;
    camera.current.flyTo({
      center: [focus.longitude, focus.latitude],
      zoom: focus.zoom ?? 14,
      duration: 650,
    });
  }, [focus, cameraReady]);
  const markerPrice = (point: MapPoint) =>
    price(perHalf(point.offer), point.offer.currency || cityForVenue(point.venue).currency);
  const markerLabels = useMemo(() => {
    // Currency defaults are read from the external city registry.
    void citiesRevision;
    return points.map((point) =>
      comparisonPriceLabel(
        point.offer,
        mapPrice(
          price(perHalf(point.offer), point.offer.currency || cityForVenue(point.venue).currency)
            .amount,
          price(perHalf(point.offer), point.offer.currency || cityForVenue(point.venue).currency)
            .currency,
        ),
        point.comparisonEligible !== false,
      ),
    );
  }, [points, price, mapPrice, citiesRevision]);
  const clusterSize = useMemo(
    () => mapClusterSize(markerLabels, points.length),
    [markerLabels, points.length],
  );
  const visiblePoints = useMemo(
    () => visibleMapPoints(points, unpricedVenues, viewport.zoom, bounds, target?.id),
    [points, unpricedVenues, viewport.zoom, bounds, target?.id],
  );
  const cityGroups = useMemo(() => {
    // Membership and centres can change while venue references stay cached.
    void citiesRevision;
    return cityNavigationMarkers([...points.map((point) => point.venue), ...unpricedVenues]);
  }, [points, unpricedVenues, citiesRevision]);
  const [cityOffsets, setCityOffsets] = useState<Record<string, [number, number]>>({});
  useEffect(() => {
    if (!mapReady || viewport.zoom >= CITY_AGGREGATE_ZOOM || !map.current) return;
    let active = true;
    const nativeMap = map.current;
    void Promise.all(
      cityGroups.map(async ({ city, count }) => {
        const [x, y] = await nativeMap.project([
          CITIES[city].center.longitude,
          CITIES[city].center.latitude,
        ]);
        return {
          id: city,
          x,
          y,
          width: cityMarkerWidth(CITIES[city].localName + (count ? ' · ' + money(count) : '')),
        };
      }),
    )
      .then((markers) => {
        if (active) setCityOffsets(cityMarkerOffsets(markers, mapSize));
      })
      .catch(() => {});
    return () => {
      active = false;
    };
  }, [mapReady, viewport, cityGroups, mapSize, money]);
  const groups = useMemo(
    () =>
      viewport.zoom < CITY_AGGREGATE_ZOOM || !bounds
        ? []
        : groupMapPoints(visiblePoints, viewport.zoom, undefined, bounds, clusterSize),
    [visiblePoints, viewport.zoom, bounds, clusterSize],
  );
  const markerGroups = useMemo(
    () =>
      selected
        ? [...groups].sort(
            (a, b) => Number(a.point.venue.id === selected) - Number(b.point.venue.id === selected),
          )
        : groups,
    [groups, selected],
  );
  const currencies = [
    ...new Set(
      groups.flatMap(({ point }) =>
        point.offer ? [markerPrice({ venue: point.venue, offer: point.offer }).currency] : [],
      ),
    ),
  ];
  const companionVenues = useMemo(() => {
    // Currency defaults are read from the external city registry.
    void citiesRevision;
    const placeBounds = {
      left: -MAP_PLACE_MARKER_WIDTH / 2,
      right: MAP_PLACE_MARKER_WIDTH / 2,
      top: -MAP_PLACE_MARKER_HEIGHT / 2,
      bottom: MAP_PLACE_MARKER_HEIGHT / 2,
    };
    const grouped = groups.map(({ point, count }) => {
      const value = point.offer
        ? price(perHalf(point.offer), point.offer.currency || cityForVenue(point.venue).currency)
        : undefined;
      return {
        venue: point.venue,
        marker:
          value && point.offer
            ? mapMarkerBounds(
                comparisonPriceLabel(
                  point.offer,
                  mapPrice(value.amount, value.currency),
                  point.comparisonEligible !== false,
                ),
                count,
              )
            : placeBounds,
      };
    });
    const venues =
      target && !grouped.some(({ venue }) => venue.id === target.id)
        ? [...grouped, { venue: target, marker: placeBounds }]
        : grouped;
    return venues.flatMap(({ venue, marker }): CompanionVenue[] =>
      venue.latitude != null &&
      venue.longitude != null &&
      Number.isFinite(venue.latitude) &&
      Number.isFinite(venue.longitude)
        ? [
            {
              id: venue.id,
              name: venue.name,
              latitude: venue.latitude,
              longitude: venue.longitude,
              marker,
            },
          ]
        : [],
    );
  }, [groups, target, price, mapPrice, citiesRevision]);
  const label = useCallback(
    (point: MapVenuePoint) => {
      void citiesRevision;
      if (!point.offer) return point.venue.name;
      const value = price(
        perHalf(point.offer),
        point.offer.currency || cityForVenue(point.venue).currency,
      );
      return comparisonPriceLabel(
        point.offer,
        mapPrice(value.amount, value.currency),
        point.comparisonEligible !== false,
      );
    },
    [price, mapPrice, citiesRevision],
  );
  const { layerGroups, viewGroups } = useMemo(() => {
    const layerGroups: MapGroup<MapVenuePoint>[] = [];
    const viewGroups: MapGroup<MapVenuePoint>[] = [];
    for (const group of markerGroups)
      (screenReader || !supportsMapBubble(group, label(group.point))
        ? viewGroups
        : layerGroups
      ).push(group);
    return { layerGroups, viewGroups };
  }, [markerGroups, screenReader, label]);
  const markerDescription = (point: MapVenuePoint, count: number) =>
    (count > 1 ? count + ' ' + t('places here') + ', ' : '') +
    point.venue.name +
    ', ' +
    (point.offer
      ? priceAccessibilityLabel(
          point.offer,
          label(point),
          t('Estimated price'),
          t('Estimated serving size'),
        ) +
        ' ' +
        markerPrice({ venue: point.venue, offer: point.offer }).currency +
        t(' per half litre') +
        (point.comparisonEligible === false
          ? ', ' +
            t('Check access and availability') +
            '. ' +
            t(conditionLabel(point.offer.condition))
          : '')
      : t(point.venue.offers.length ? 'No eligible price at this time' : 'No price yet'));
  function selectVenue(id: string) {
    mapPressRevision.current++;
    onInteraction?.();
    onSelect(id);
  }
  function cityLabel(id: CityId, count: number) {
    return CITIES[id].localName + (count ? ' · ' + money(count) : '');
  }
  function selectCity(id: CityId) {
    mapPressRevision.current++;
    onInteraction?.();
    onDismiss?.();
    const view = cityMapView(id);
    camera.current?.flyTo({
      center: [view.longitude, view.latitude],
      zoom: view.zoom,
      duration: 650,
    });
    onCitySelect?.(id);
  }
  function select({ point, count, members }: MapGroup<MapVenuePoint>) {
    if (count > 1) {
      onInteraction?.();
      if (count <= 3 && onCluster) {
        onCluster(members.map((member) => member.venue));
        return;
      }
      const expansion = mapClusterExpansion(members, viewport.zoom, clusterSize);
      if (expansion && camera.current) {
        onDismiss?.();
        camera.current?.flyTo({
          ...expansion,
          duration: 350,
        });
        return;
      }
      // Shared premises cannot be separated by zooming. Keep the venue picker
      // available for those places and for users who want to select directly.
      onCluster?.(members.map((member) => member.venue));
    } else selectVenue(point.venue.id);
  }
  return (
    <View
      ref={container}
      collapsable={false}
      style={StyleSheet.absoluteFill}
      onLayout={(event) => {
        const { width, height } = event.nativeEvent.layout;
        setMapSize((old) =>
          old.width === width && old.height === height ? old : { width, height },
        );
      }}
      onTouchStart={() => {
        mapPressRevision.current++;
        onInteraction?.();
      }}
      accessibilityLabel={t('Beer prices and places map')}
    >
      {Object.keys(style.sources).length > 0 && (
        <Map
          ref={map}
          onPress={(event) => {
            onInteraction?.();
            onDismiss?.();
            const [longitude, latitude] = event.nativeEvent.lngLat;
            const nativeMap = map.current;
            const revision = ++mapPressRevision.current;
            const current = () =>
              map.current === nativeMap && mapPressRevision.current === revision;
            const walk = () => {
              if (current()) companion.current?.walkTo({ longitude, latitude });
            };
            if (!nativeMap || viewport.zoom >= 12) {
              walk();
              return;
            }
            // Only a tap queries labels; camera gestures and data loading never wait for it.
            void nativeMap
              .queryRenderedFeatures(event.nativeEvent.point, {
                filter: ['==', 'kind', 'locality'],
              })
              .then((features) => {
                if (!current()) return;
                const city = cityFromMapFeatures(features);
                if (city) selectCity(city);
                else walk();
              })
              .catch(walk);
          }}
          style={{ flex: 1 }}
          mapStyle={mapStyle}
          touchRotate={false}
          touchPitch={false}
          attribution={false}
          compassPosition={{ top: 116, right: 12 }}
          onRegionWillChange={(e) => {
            companion.current?.moving();
            viewportUpdates.change(e.nativeEvent);
            if (e.nativeEvent.userInteraction) {
              mapPressRevision.current++;
              onInteraction?.();
            }
          }}
          onRegionDidChange={(e) => {
            companion.current?.zooming(e.nativeEvent.zoom);
            companion.current?.settled();
            if (e.nativeEvent.userInteraction) onInteraction?.();
            onViewChange?.({
              longitude: e.nativeEvent.center[0],
              latitude: e.nativeEvent.center[1],
              zoom: e.nativeEvent.zoom,
            });
            viewportUpdates.change(e.nativeEvent, true);
            onRegionChange?.({
              longitude: e.nativeEvent.center[0],
              latitude: e.nativeEvent.center[1],
            });
          }}
          onRegionIsChanging={(event) => {
            companion.current?.moving(event.nativeEvent);
            companion.current?.zooming(event.nativeEvent.zoom);
            viewportUpdates.change(event.nativeEvent);
          }}
          onDidFinishLoadingMap={() => {
            setMapReady(true);
            companion.current?.settled();
          }}
          onDidFinishLoadingStyle={() => setCameraReady(true)}
        >
          {mapReady && (
            <GauteMapCompanion
              ref={companion}
              map={map}
              container={container}
              size={mapSize}
              zoom={viewport.zoom}
              venues={companionVenues}
              selected={selected}
              onSelect={onSelect}
            />
          )}
          <Camera
            ref={camera}
            initialViewState={
              initial
                ? { center: [initial.longitude, initial.latitude], zoom: initial.zoom }
                : {
                    bounds: supportedMapBounds(),
                    padding: { top: 65, bottom: 65, left: 45, right: 45 },
                  }
            }
          />
          {!screenReader && (
            <NativeMapBubbles
              groups={layerGroups}
              label={label}
              selected={selected}
              onSelect={select}
            />
          )}
          <MapMarkerPool>
            {viewport.zoom < CITY_AGGREGATE_ZOOM &&
              cityGroups.map(({ city: cityId, count }) => (
                <Marker
                  key={'city-' + cityId}
                  id={'city-' + cityId}
                  offset={cityOffsets[cityId] ?? [0, 0]}
                  lngLat={[CITIES[cityId].center.longitude, CITIES[cityId].center.latitude]}
                  onPress={(event) => {
                    event.stopPropagation();
                    selectCity(cityId);
                  }}
                >
                  <View
                    collapsable={false}
                    accessible
                    accessibilityRole="button"
                    onAccessibilityTap={() => selectCity(cityId)}
                    accessibilityLabel={
                      CITIES[cityId].localName + (count ? ', ' + t('barCount', { count }) : '')
                    }
                    style={{
                      minHeight: 44,
                      width: cityMarkerWidth(cityLabel(cityId, count)),
                      alignItems: 'center',
                      justifyContent: 'center',
                    }}
                  >
                    <View
                      style={{
                        height: 30,
                        paddingHorizontal: 10,
                        borderRadius: 15,
                        borderWidth: 2,
                        borderColor: colors.card,
                        backgroundColor: colors.primary,
                        alignItems: 'center',
                        justifyContent: 'center',
                        elevation: 2,
                      }}
                    >
                      <Text
                        maxFontSizeMultiplier={1.2}
                        style={{
                          fontSize: 13,
                          lineHeight: 19,
                          fontWeight: '700',
                          color: colors.primaryForeground,
                        }}
                      >
                        {cityLabel(cityId, count)}
                      </Text>
                    </View>
                  </View>
                </Marker>
              ))}
            {!!target && target.latitude != null && target.longitude != null && (
              <Marker
                key="target-venue"
                style={{ zIndex: 10 }}
                id="target-venue"
                lngLat={[target.longitude, target.latitude]}
                onPress={(event) => {
                  event.stopPropagation();
                  selectVenue(target.id);
                }}
              >
                <View
                  collapsable={false}
                  accessible
                  accessibilityRole="button"
                  onAccessibilityTap={() => selectVenue(target.id)}
                  accessibilityLabel={target.name}
                  style={{
                    height: MAP_PLACE_HIT_SIZE,
                    width: MAP_PLACE_HIT_SIZE,
                    alignItems: 'center',
                    justifyContent: 'center',
                  }}
                >
                  <View
                    style={{
                      width: MAP_PLACE_MARKER_WIDTH,
                      height: MAP_PLACE_MARKER_HEIGHT,
                      borderRadius: MAP_PLACE_MARKER_HEIGHT / 2,
                      borderWidth: 1.5,
                      borderColor: colors.primary,
                      backgroundColor: colors.accent,
                      elevation: 2,
                    }}
                  />
                </View>
              </Marker>
            )}
            {viewGroups.map(({ point, count, members }) => {
              if (!point.offer)
                return (
                  <Marker
                    key={point.venue.id}
                    id={'venue-' + point.venue.id}
                    lngLat={[point.venue.longitude!, point.venue.latitude!]}
                    onPress={(event) => {
                      event.stopPropagation();
                      selectVenue(point.venue.id);
                    }}
                    style={{ zIndex: point.venue.id === selected ? 3 : 0 }}
                  >
                    <View
                      collapsable={false}
                      accessible
                      accessibilityRole="button"
                      onAccessibilityTap={() => selectVenue(point.venue.id)}
                      accessibilityLabel={
                        point.venue.name +
                        ', ' +
                        t(
                          point.venue.offers.length
                            ? 'No eligible price at this time'
                            : 'No price yet',
                        )
                      }
                      style={{
                        height: MAP_PLACE_HIT_SIZE,
                        width: MAP_PLACE_HIT_SIZE,
                        alignItems: 'center',
                        justifyContent: 'center',
                      }}
                    >
                      <View
                        style={{
                          width: MAP_PLACE_MARKER_WIDTH,
                          height: MAP_PLACE_MARKER_HEIGHT,
                          borderRadius: MAP_PLACE_MARKER_HEIGHT / 2,
                          borderWidth: 1.5,
                          borderColor: colors.mutedForeground,
                          backgroundColor:
                            point.venue.id === selected ? colors.accent : colors.card,
                          elevation: 2,
                        }}
                      />
                    </View>
                  </Marker>
                );
              const layout = mapMarkerLayout(label(point), count);
              return (
                <Marker
                  key={point.venue.id}
                  id={'venue-' + point.venue.id}
                  lngLat={[point.venue.longitude!, point.venue.latitude!]}
                  onPress={(event) => {
                    event.stopPropagation();
                    select({ point, count, members });
                  }}
                  style={{ zIndex: point.venue.id === selected ? 3 : 1 }}
                >
                  <View
                    collapsable={false}
                    accessible
                    accessibilityRole="button"
                    onAccessibilityTap={() => select({ point, count, members })}
                    accessibilityLabel={markerDescription(point, count)}
                    style={{
                      height: Math.max(44, layout.height),
                      width: Math.max(44, layout.width),
                      alignItems: 'center',
                      justifyContent: 'center',
                    }}
                  >
                    <View style={{ height: layout.height, width: layout.width }}>
                      <View
                        style={{
                          position: 'absolute',
                          left: 0,
                          top: MAP_MARKER_TOP,
                          height: MAP_MARKER_HEIGHT,
                          width: layout.priceWidth,
                          paddingHorizontal: 4,
                          borderRadius: 12,
                          borderWidth: 2,
                          borderColor:
                            point.comparisonEligible === false
                              ? colors.mutedForeground
                              : colors.card,
                          backgroundColor:
                            point.venue.id === selected
                              ? colors.accent
                              : point.comparisonEligible === false
                                ? colors.secondary
                                : point.offer
                                  ? colors.primary
                                  : colors.card,
                          alignItems: 'center',
                          justifyContent: 'center',
                          elevation: 2,
                        }}
                      >
                        <Text
                          numberOfLines={1}
                          adjustsFontSizeToFit={!!point.offer}
                          maxFontSizeMultiplier={1.2}
                          style={{
                            fontSize: 12,
                            lineHeight: 16,
                            fontWeight: '700',
                            color:
                              point.venue.id === selected
                                ? colors.accentForeground
                                : point.comparisonEligible === false
                                  ? colors.foreground
                                  : point.offer
                                    ? colors.primaryForeground
                                    : colors.primary,
                          }}
                        >
                          {label(point)}
                        </Text>
                      </View>
                      {count > 1 && (
                        <Text
                          maxFontSizeMultiplier={1}
                          style={{
                            position: 'absolute',
                            left: layout.badgeLeft,
                            top: 0,
                            width: layout.countWidth,
                            height: 14,
                            fontSize: 9,
                            lineHeight: 12,
                            fontWeight: '700',
                            color: '#6A0DAD',
                            backgroundColor: '#FFD700',
                            borderColor: 'white',
                            borderWidth: 1,
                            borderRadius: 8,
                            paddingHorizontal: 2,
                            textAlign: 'center',
                          }}
                        >
                          {count}
                        </Text>
                      )}
                    </View>
                  </View>
                </Marker>
              );
            })}
            {!!location && !approximatePosition(location) && (
              <Marker
                key="my-position"
                style={{ zIndex: 20 }}
                id="my-position"
                lngLat={[location.longitude, location.latitude]}
              >
                <View
                  collapsable={false}
                  accessible
                  accessibilityLabel={t('Your position')}
                  style={{
                    height: 18,
                    width: 18,
                    borderRadius: 9,
                    borderWidth: 3,
                    borderColor: 'white',
                    backgroundColor: '#2679DC',
                    elevation: 10,
                  }}
                />
              </Marker>
            )}
          </MapMarkerPool>
        </Map>
      )}
      {currencies.length > 0 && (
        <View
          pointerEvents="none"
          style={{
            position: 'absolute',
            bottom: 25,
            left: 8,
            borderRadius: 6,
            paddingHorizontal: 7,
            paddingVertical: 4,
            backgroundColor: colors.card,
          }}
        >
          <Text style={{ fontSize: 11, color: colors.foreground }}>
            {currencies.join(' · ')} / {money(0.5)} L
          </Text>
        </View>
      )}
      <Text
        onPress={() => void Linking.openURL('https://www.openstreetmap.org/copyright')}
        style={{
          position: 'absolute',
          bottom: 5,
          left: 5,
          fontSize: 9,
          color: colors.primary,
          backgroundColor: colors.card,
          padding: 2,
        }}
      >
        © OpenStreetMap contributors · Protomaps
      </Text>
    </View>
  );
}
