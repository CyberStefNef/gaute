import { cityMarkerOffsets, cityMarkerWidth } from '@/lib/city-marker-layout';
import {
  CITY_AGGREGATE_ZOOM,
  CITY_OVERVIEW_ZOOM,
  supportedMapBounds,
  cityNavigationMarkers,
  cityFromMapFeatures,
  cityMapView,
} from '@/lib/map-startup';
import { createMapPriceFormatter } from '@/lib/currency';
import { approximatePosition } from '@/lib/location-accuracy';
import { useCurrency } from '@/lib/currency-context';
import {
  mapMarkerLayout,
  mapClusterSize,
  MAP_MARKER_HEIGHT,
  MAP_MARKER_TOP,
} from '@/lib/map-markers';
import { useTranslation } from '@/lib/language';
import { useAppTheme } from '@/lib/appearance';
import React, { useEffect, useRef, useState, useMemo, useCallback } from 'react';
import type { Map, Marker } from 'maplibre-gl';
import { createWebMap, addWebMarker, fitWebBounds, useWebMapStyle } from '@/lib/web-map.web';
import { reconcileWebMarkers, type WebMapMarkers } from '@/lib/web-map-markers';
import { Text, View } from 'react-native';
import { useWebMapZoomControls } from './web-map-zoom-controls.web';
import { GauteMapCompanion } from './gaute-map-companion.web';
import type { MapProps } from './beer-map';
import { useTabSelected } from './tab-activity';
import { perHalf, type Venue } from '@/lib/domain';
import { priceAccessibilityLabel } from '@/lib/price-estimates';
import { priceAvailabilityLabel } from '@/lib/price-display';
import { offerTermsLabel } from '@/lib/offer-terms';
import { CITIES, cityForVenue } from '@/lib/cities';
import { useCitiesRevision } from '@/lib/use-cities-revision';
import {
  groupMapPoints,
  mapPriceLabel,
  mapCompanionVenues,
  mapClusterExpansion,
  visibleMapPoints,
  MAP_PLACE_MARKER_WIDTH,
  MAP_PLACE_MARKER_HEIGHT,
  MAP_PLACE_HIT_SIZE,
  type Bounds,
} from '@/lib/map-points';
const NO_VENUES: Venue[] = [];
/** The latest value, or the one from before `hold` began while it holds. */
function useHeldWhile<T>(hold: boolean, value: T) {
  const [held, setHeld] = useState(value);
  if (!hold && held !== value) setHeld(value);
  return hold ? held : value;
}
export default function BeerMap({
  initialView,
  onViewChange,
  onInteraction,
  onCitySelect,
  points: livePoints,
  unpricedVenues: liveUnpricedVenues = NO_VENUES,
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
  // An unselected tab stays mounted and laid out behind the selected one. Keep
  // the points it last showed instead of relabelling and regrouping the whole
  // catalogue each time another tab changes the shared results.
  const hidden = !useTabSelected();
  const points = useHeldWhile(hidden, livePoints);
  const unpricedVenues = useHeldWhile(hidden, liveUnpricedVenues);
  const citiesRevision = useCitiesRevision();
  const { t, number: money, locale } = useTranslation();
  const mapPrice = useMemo(() => createMapPriceFormatter(locale), [locale]);
  const { price } = useCurrency();
  const { colors, isDark } = useAppTheme();
  const [initial] = useState(() => initialView);
  const [webMap, setWebMap] = useState<Map | null>(null);
  const initialDark = useRef(isDark);
  const root = useRef<HTMLDivElement>(null),
    map = useRef<Map | null>(null),
    markers = useRef<WebMapMarkers>(new globalThis.Map()),
    userMarker = useRef<Marker | null>(null),
    callback = useRef(onSelect);
  const dismiss = useRef(onDismiss),
    regionChange = useRef(onRegionChange),
    clusterCallback = useRef(onCluster),
    lastOverview = useRef(0);
  const interaction = useRef(onInteraction),
    viewChange = useRef(onViewChange),
    selectCity = useRef(onCitySelect);
  const targetMarker = useRef<Marker | null>(null);
  const [viewport, setViewport] = useState<{ zoom: number; bounds?: Bounds }>({
    zoom: initial?.zoom ?? 6,
  });
  const markerLabels = useMemo(() => {
    // Currency defaults are read from the external city registry.
    void citiesRevision;
    return points.map((point) =>
      mapPriceLabel(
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
    () => visibleMapPoints(points, unpricedVenues, viewport.zoom, viewport.bounds, target?.id),
    [points, unpricedVenues, viewport, target?.id],
  );
  const cityGroups = useMemo(() => {
    // Membership and centres can change while venue references stay cached.
    void citiesRevision;
    return cityNavigationMarkers([...points.map((point) => point.venue), ...unpricedVenues]);
  }, [points, unpricedVenues, citiesRevision]);
  const groups = useMemo(
    () =>
      !viewport.bounds || viewport.zoom < CITY_AGGREGATE_ZOOM
        ? []
        : groupMapPoints(visiblePoints, viewport.zoom, selected, viewport.bounds, clusterSize),
    [visiblePoints, viewport, selected, clusterSize],
  );
  const currencies = [
    ...new Set(
      groups.flatMap(({ point }) =>
        point.offer
          ? [
              price(
                perHalf(point.offer),
                point.offer.currency || cityForVenue(point.venue).currency,
              ).currency,
            ]
          : [],
      ),
    ),
  ];
  const companionVenues = useMemo(() => {
    void citiesRevision;
    return mapCompanionVenues(groups, target, (point) => {
      if (!point.offer) return point.venue.name;
      const value = price(
        perHalf(point.offer),
        point.offer.currency || cityForVenue(point.venue).currency,
      );
      return mapPriceLabel(
        point.offer,
        mapPrice(value.amount, value.currency),
        point.comparisonEligible !== false,
      );
    });
  }, [groups, target, price, mapPrice, citiesRevision]);
  useEffect(() => {
    callback.current = onSelect;
    clusterCallback.current = onCluster;
    dismiss.current = onDismiss;
    regionChange.current = onRegionChange;
    interaction.current = onInteraction;
    viewChange.current = onViewChange;
    selectCity.current = onCitySelect;
  }, [onSelect, onCluster, onDismiss, onRegionChange, onInteraction, onViewChange, onCitySelect]);
  const zoomToCity = useCallback((id: string) => {
    interaction.current?.();
    dismiss.current?.();
    const view = cityMapView(id);
    map.current?.flyTo({ center: [view.longitude, view.latitude], zoom: view.zoom, duration: 650 });
    selectCity.current?.(id);
  }, []);
  useEffect(() => {
    if (!root.current) return;
    // This map follows its container itself (below) so it can ignore the
    // 0×0 size of a tab hidden beneath a pushed stack screen.
    const m = createWebMap(root.current, initialDark.current, { trackResize: false });
    // Match the north-up, flat screen space used by price-bubble collisions.
    m.dragRotate.disable();
    m.touchZoomRotate.disableRotation();
    m.touchPitch.disable();
    m.keyboard.disableRotation();
    if (initial) m.jumpTo({ center: [initial.longitude, initial.latitude], zoom: initial.zoom });
    else {
      const [west, south, east, north] = supportedMapBounds();
      fitWebBounds(
        m,
        [
          [west, south],
          [east, north],
        ],
        6,
      );
    }
    map.current = m;
    setWebMap(m);
    let shown: number[] | undefined;
    const changed = () => {
      const b = m.getBounds(),
        center = m.getCenter(),
        zoom = m.getZoom(),
        bounds: [number, number, number, number] = [
          b.getWest(),
          b.getSouth(),
          b.getEast(),
          b.getNorth(),
        ];
      // A camera event that ends where it began (a resize to the same view)
      // must not hand a new viewport to the whole marker pipeline.
      const view = [zoom, ...bounds];
      if (shown?.every((value, index) => value === view[index])) return;
      shown = view;
      viewChange.current?.({ latitude: center.lat, longitude: center.lng, zoom });
      setViewport({ zoom, bounds });
      regionChange.current?.({ latitude: center.lat, longitude: center.lng });
    };
    m.on('moveend', changed);
    m.on('click', (event) => {
      if (m.getZoom() < 12) {
        try {
          const city = cityFromMapFeatures(
            m.queryRenderedFeatures(event.point, { filter: ['==', 'kind', 'locality'] }),
          );
          if (city) {
            zoomToCity(city);
            return;
          }
        } catch {
          // A style that is still loading must not prevent ordinary map taps.
        }
      }
      dismiss.current?.();
    });
    changed();
    const interacted = () => interaction.current?.();
    const element = root.current;
    for (const event of ['pointerdown', 'touchstart', 'wheel', 'keydown'])
      element.addEventListener(event, interacted, { passive: true });
    m.on('dragstart', interacted);
    // MapLibre's resize() always resets the canvas and emits a full camera move,
    // even for an unchanged size, so resize only when the size really changed.
    let size = [element.clientWidth, element.clientHeight, m.getPixelRatio()];
    const resize = () => {
      const width = element.clientWidth,
        height = element.clientHeight,
        ratio = m.getPixelRatio();
      // On web a pushed screen hides the tabs with display:none. Resizing to
      // 0×0 would emit a degenerate camera move (viewport, city and marker
      // work for the whole catalogue) and redraw again on return. Keep the
      // last size; returning at that same size then needs no resize at all.
      if (!width || !height || (width === size[0] && height === size[1] && ratio === size[2]))
        return;
      size = [width, height, ratio];
      m.resize();
    };
    const observer = new ResizeObserver(resize);
    observer.observe(root.current);
    // A browser zoom/display change can change the drawing resolution without
    // changing the CSS box. ResizeObserver alone never reports that change.
    let resolution: MediaQueryList;
    const watchResolution = () => {
      resolution?.removeEventListener('change', resolutionChanged);
      resolution = window.matchMedia(`(resolution: ${window.devicePixelRatio}dppx)`);
      resolution.addEventListener('change', resolutionChanged);
    };
    const resolutionChanged = () => {
      watchResolution();
      resize();
    };
    watchResolution();
    window.addEventListener('resize', resize);
    window.addEventListener('pageshow', resize);
    document.addEventListener('visibilitychange', resize);
    return () => {
      for (const event of ['pointerdown', 'touchstart', 'wheel', 'keydown'])
        element.removeEventListener(event, interacted);
      observer.disconnect();
      resolution.removeEventListener('change', resolutionChanged);
      window.removeEventListener('resize', resize);
      window.removeEventListener('pageshow', resize);
      document.removeEventListener('visibilitychange', resize);
      m.remove();
      markers.current.clear();
      map.current = null;
    };
  }, [initial, zoomToCity]);
  useEffect(() => {
    if (!overview || overview === lastOverview.current || !map.current) return;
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
    if (!coords.length) return;
    lastOverview.current = overview;
    fitWebBounds(map.current, coords, 13, true);
  }, [overview, points, overviewCity]);
  useEffect(() => {
    if (!map.current) return;
    if (viewport.zoom < CITY_AGGREGATE_ZOOM) {
      // At continental zoom these nearby cities cannot each have a 44px target
      // without placing names hundreds of pixels from their actual locations.
      const compact = viewport.zoom < CITY_OVERVIEW_ZOOM && cityGroups.length > 1;
      const choices = compact ? [{ city: null, count: cityGroups.length }] : cityGroups;
      const specs = choices.map(({ city: cityId, count }) => ({
        id: 'city-' + (cityId ?? 'overview'),
        revision: JSON.stringify([
          count,
          cityId ? CITIES[cityId] : citiesRevision,
          colors,
          money(count),
          t('barCount', { count }),
        ]),
        create: () => {
          const city = cityId ? CITIES[cityId] : undefined,
            button = document.createElement('button');
          button.type = 'button';
          const pill = document.createElement('span');
          pill.textContent =
            (city?.localName ?? t('Explore cities')) + (count ? ' · ' + money(count) : '');
          button.appendChild(pill);
          button.setAttribute(
            'aria-label',
            city
              ? city.localName + (count ? ', ' + t('barCount', { count }) : '')
              : t('Explore cities'),
          );
          Object.assign(button.style, {
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
            width: '100%',
            height: '44px',
            padding: '0',
            border: 'none',
            background: 'transparent',
            cursor: 'pointer',
          });
          Object.assign(pill.style, {
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
            boxSizing: 'border-box',
            height: '30px',
            padding: '0 10px',
            whiteSpace: 'nowrap',
            borderRadius: '15px',
            border: '2px solid ' + colors.card,
            background: colors.primary,
            color: colors.primaryForeground,
            fontSize: '13px',
            lineHeight: '19px',
            fontWeight: '700',
            boxShadow: '0 1px 4px #0002',
          });

          button.onclick = () => {
            if (cityId) zoomToCity(cityId);
            else {
              interaction.current?.();
              dismiss.current?.();
              const [west, south, east, north] = supportedMapBounds();
              fitWebBounds(
                map.current!,
                [
                  [west, south],
                  [east, north],
                ],
                6,
                true,
              );
            }
          };
          const width = cityMarkerWidth(pill.textContent);
          button.style.width = width + 'px';
          const [west, south, east, north] = supportedMapBounds();
          return addWebMarker(
            map.current!,
            button,
            city?.center.latitude ?? (south + north) / 2,
            city?.center.longitude ?? (west + east) / 2,
          );
        },
      }));
      markers.current = reconcileWebMarkers(markers.current, specs);
      if (compact) return;
      const current = map.current;
      // The spacing depends on where the cities are on screen right now, so it is
      // re-laid out on every camera frame. Waiting for the camera to settle left
      // the names stacked on top of each other during a zoom.
      const spread = () => {
        const container = current.getContainer();
        const offsets = cityMarkerOffsets(
          cityGroups.map(({ city, count }) => ({
            id: 'city-' + city,
            ...current.project([CITIES[city].center.longitude, CITIES[city].center.latitude]),
            width: cityMarkerWidth(CITIES[city].localName + (count ? ' · ' + money(count) : '')),
          })),
          { width: container.clientWidth, height: container.clientHeight },
        );
        for (const [id, offset] of Object.entries(offsets))
          markers.current.get(id)?.marker.setOffset(offset);
      };
      spread();
      current.on('move', spread);
      current.on('resize', spread);
      return () => {
        current.off('move', spread);
        current.off('resize', spread);
      };
    }
    const specs = groups.map(({ point: { venue, offer, comparisonEligible }, count, members }) => {
      const value = offer
        ? price(perHalf(offer), offer.currency || cityForVenue(venue).currency)
        : undefined;
      const label =
        value && offer
          ? mapPriceLabel(
              offer,
              mapPrice(value.amount, value.currency),
              comparisonEligible !== false,
            )
          : venue.name;
      return {
        id: venue.id,
        revision: JSON.stringify([
          venue.name,
          venue.latitude,
          venue.longitude,
          label,
          value?.currency,
          clusterSize.width,
          clusterSize.height,
          members.map(({ venue }) => [
            venue.id,
            venue.name,
            venue.address,
            venue.latitude,
            venue.longitude,
          ]),
          venue.id === selected,
          colors,
          t('places here'),
          t(' per half litre'),
          t('No price yet'),
          t('No eligible price at this time'),
          t('Estimated price'),
          t('Price needs confirmation'),
          t('Check access and availability'),
          offer?.condition,
        ]),
        create: () => {
          if (!offer) {
            const button = document.createElement('button');
            button.type = 'button';
            button.title = venue.name;
            button.setAttribute(
              'aria-label',
              venue.name +
                ', ' +
                t(venue.offers.length ? 'No eligible price at this time' : 'No price yet'),
            );
            Object.assign(button.style, {
              position: 'absolute',
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'center',
              width: MAP_PLACE_HIT_SIZE + 'px',
              height: MAP_PLACE_HIT_SIZE + 'px',
              padding: '0',
              border: 'none',
              background: 'transparent',
              cursor: 'pointer',
            });
            const pill = document.createElement('span');
            pill.setAttribute('aria-hidden', 'true');
            Object.assign(pill.style, {
              display: 'block',
              width: MAP_PLACE_MARKER_WIDTH + 'px',
              height: MAP_PLACE_MARKER_HEIGHT + 'px',
              boxSizing: 'border-box',
              border: '1.5px solid ' + colors.mutedForeground,
              borderRadius: MAP_PLACE_MARKER_HEIGHT / 2 + 'px',
              background: venue.id === selected ? colors.accent : colors.card,
              boxShadow: '0 1px 4px #0002',
            });
            button.appendChild(pill);

            button.onclick = () => callback.current(venue.id);
            return addWebMarker(
              map.current!,
              button,
              venue.latitude!,
              venue.longitude!,
              venue.id === selected ? 1000 : 0,
            );
          }
          const layout = mapMarkerLayout(label, count);
          const button = document.createElement('button');
          button.type = 'button';
          const pill = document.createElement('span');
          pill.textContent = label;
          button.setAttribute(
            'aria-label',
            (count > 1 ? count + ' ' + t('places here') + ', ' : '') +
              venue.name +
              ', ' +
              (value
                ? priceAccessibilityLabel(
                    offer,
                    label,
                    t('Estimated price'),
                    t('Estimated serving size'),
                  ) +
                  ' ' +
                  value.currency +
                  t(' per half litre') +
                  (comparisonEligible === false
                    ? ', ' +
                      t(priceAvailabilityLabel(offer, null) || 'Check access and availability') +
                      '. ' +
                      offerTermsLabel(offer.condition, t, locale)
                    : '')
                : t('No price yet')),
          );
          button.title =
            priceAccessibilityLabel(
              offer,
              venue.name,
              t('Estimated price'),
              t('Estimated serving size'),
            ) +
            (comparisonEligible === false
              ? ', ' + t(priceAvailabilityLabel(offer, null) || 'Check access and availability')
              : '');
          Object.assign(button.style, {
            position: 'absolute',
            display: 'block',
            border: 'none',
            background: 'transparent',
            padding: '0',
            width: layout.width + 'px',
            height: (offer ? layout.height : 44) + 'px',
            cursor: 'pointer',
          });
          Object.assign(pill.style, {
            position: 'absolute',
            left: '0',
            top: MAP_MARKER_TOP + 'px',
            border:
              '2px solid ' + (comparisonEligible === false ? colors.mutedForeground : colors.card),
            background:
              venue.id === selected
                ? colors.accent
                : comparisonEligible === false
                  ? colors.secondary
                  : offer
                    ? colors.primary
                    : colors.card,
            color:
              venue.id === selected
                ? colors.accentForeground
                : comparisonEligible === false
                  ? colors.foreground
                  : offer
                    ? colors.primaryForeground
                    : colors.primary,
            boxSizing: 'border-box',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
            borderRadius: '12px',
            height: MAP_MARKER_HEIGHT + 'px',
            width: layout.priceWidth + 'px',
            padding: '0 4px',
            whiteSpace: 'nowrap',
            overflow: 'hidden',
            textOverflow: 'ellipsis',
            fontWeight: '700',
            fontSize: '12px',
            boxShadow: '0 2px 6px #6A0DAD30',
          });
          button.appendChild(pill);
          if (count > 1) {
            const badge = document.createElement('span');
            badge.textContent = String(count);
            Object.assign(badge.style, {
              position: 'absolute',
              left: layout.badgeLeft + 'px',
              top: '0',
              fontSize: '9px',
              lineHeight: '12px',
              height: '14px',
              fontWeight: '700',
              width: layout.countWidth + 'px',
              boxSizing: 'border-box',
              color: '#6A0DAD',
              background: '#FFD700',
              border: '1px solid white',
              borderRadius: '8px',
              padding: '0 2px',
              textAlign: 'center',
            });
            button.appendChild(badge);
          }

          button.onclick = () => {
            interaction.current?.();
            if (count > 1) {
              if (count <= 3 && clusterCallback.current) {
                clusterCallback.current(members.map((point) => point.venue));
                return;
              }
              const nativeMap = map.current;
              const expansion =
                nativeMap && mapClusterExpansion(members, nativeMap.getZoom(), clusterSize);
              if (nativeMap && expansion && expansion.zoom <= nativeMap.getMaxZoom()) {
                dismiss.current?.();
                nativeMap.flyTo({ ...expansion, duration: 350 });
              } else clusterCallback.current?.(members.map((point) => point.venue));
            } else callback.current(venue.id);
          };
          return addWebMarker(
            map.current!,
            button,
            venue.latitude!,
            venue.longitude!,
            venue.id === selected ? 1000 : 100,
          );
        },
      };
    });
    markers.current = reconcileWebMarkers(markers.current, specs);
  }, [
    groups,
    cityGroups,
    citiesRevision,
    viewport,
    selected,
    colors,
    money,
    t,
    locale,
    price,
    mapPrice,
    clusterSize,
    zoomToCity,
  ]);
  useEffect(() => {
    if (focus)
      map.current?.flyTo({ center: [focus.longitude, focus.latitude], zoom: focus.zoom ?? 14 });
  }, [focus]);
  useEffect(() => {
    userMarker.current?.remove();
    if (location && !approximatePosition(location) && map.current) {
      const dot = document.createElement('div');
      dot.setAttribute('aria-label', t('Your position'));
      Object.assign(dot.style, {
        width: '18px',
        height: '18px',
        borderRadius: '50%',
        border: '3px solid white',
        background: '#2679DC',
      });
      userMarker.current = addWebMarker(
        map.current,
        dot,
        location.latitude,
        location.longitude,
        2000,
      );
    }
  }, [location, t]);
  useEffect(() => {
    targetMarker.current?.remove();
    if (!target || target.latitude == null || target.longitude == null || !map.current) return;
    const label = document.createElement('button');
    label.type = 'button';
    label.title = target.name;
    label.setAttribute('aria-label', target.name);
    Object.assign(label.style, {
      display: 'flex',
      alignItems: 'center',
      justifyContent: 'center',
      width: MAP_PLACE_HIT_SIZE + 'px',
      height: MAP_PLACE_HIT_SIZE + 'px',
      padding: '0',
      border: 'none',
      background: 'transparent',
      cursor: 'pointer',
    });
    const pill = document.createElement('span');
    pill.setAttribute('aria-hidden', 'true');
    Object.assign(pill.style, {
      display: 'block',
      width: MAP_PLACE_MARKER_WIDTH + 'px',
      height: MAP_PLACE_MARKER_HEIGHT + 'px',
      boxSizing: 'border-box',
      border: '1.5px solid ' + colors.primary,
      borderRadius: MAP_PLACE_MARKER_HEIGHT / 2 + 'px',
      background: colors.accent,
      boxShadow: '0 1px 4px #0002',
    });
    label.appendChild(pill);

    label.onclick = () => callback.current(target.id);
    targetMarker.current = addWebMarker(
      map.current,
      label,
      target.latitude,
      target.longitude,
      2000,
    );
    return () => {
      targetMarker.current?.remove();
    };
  }, [target, colors]);
  useWebMapStyle(map, isDark);
  const zoomControls = useWebMapZoomControls({ map, bottomInset: selected ? 176 : 24 });
  return (
    <View className="absolute inset-0">
      {webMap && (
        <GauteMapCompanion
          map={webMap}
          venues={companionVenues}
          selected={selected}
          onSelect={onSelect}
        />
      )}
      <div
        ref={root}
        aria-label={t('Beer prices and places map')}
        style={{ position: 'absolute', inset: 0, zIndex: 0 }}
      />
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
      {zoomControls}
    </View>
  );
}
