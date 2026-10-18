import { CITY_AGGREGATE_ZOOM, SUPPORTED_MAP_BOUNDS, cityAggregates } from '@/lib/map-startup';
import { createMapPriceFormatter } from '@/lib/currency';
import { useCurrency } from '@/lib/currency-context';
import {
  mapMarkerLayout,
  mapClusterSize,
  MAP_MARKER_HEIGHT,
  MAP_MARKER_TOP,
} from '@/lib/map-markers';
import { useTranslation } from '@/lib/language';
import { useAppTheme } from '@/lib/appearance';
import React, { useEffect, useRef, useState, useMemo } from 'react';
import * as L from 'leaflet';
import 'leaflet/dist/leaflet.css';
import { Text, View } from 'react-native';
import { useLeafletZoomControls } from './leaflet-zoom-controls.web';
import type { MapProps } from './beer-map';
import { perHalf } from '@/lib/domain';
import { CITIES, cityForVenue } from '@/lib/cities';
import {
  groupMapPoints,
  visibleMapPoints,
  MAP_PLACE_MARKER_WIDTH,
  MAP_PLACE_MARKER_HEIGHT,
  MAP_PLACE_HIT_SIZE,
  type Bounds,
} from '@/lib/map-points';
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
  const { t, number: money, locale } = useTranslation();
  const mapPrice = useMemo(() => createMapPriceFormatter(locale), [locale]);
  const { price } = useCurrency();
  const { colors } = useAppTheme();
  const [initial] = useState(() => initialView);
  const root = useRef<HTMLDivElement>(null),
    map = useRef<L.Map | null>(null),
    markers = useRef<L.Marker[]>([]),
    userMarker = useRef<L.CircleMarker | null>(null),
    callback = useRef(onSelect);
  const dismiss = useRef(onDismiss),
    regionChange = useRef(onRegionChange),
    clusterCallback = useRef(onCluster),
    lastOverview = useRef(0);
  const interaction = useRef(onInteraction),
    viewChange = useRef(onViewChange),
    selectCity = useRef(onCitySelect);
  const targetMarker = useRef<L.Marker | null>(null);
  const [viewport, setViewport] = useState<{ zoom: number; bounds?: Bounds }>({
    zoom: initial?.zoom ?? 6,
  });
  const markerLabels = useMemo(
    () =>
      points.map((point) =>
        mapPrice(
          price(perHalf(point.offer), point.offer.currency || cityForVenue(point.venue).currency)
            .amount,
          price(perHalf(point.offer), point.offer.currency || cityForVenue(point.venue).currency)
            .currency,
        ),
      ),
    [points, price, mapPrice],
  );
  const clusterSize = useMemo(
    () => mapClusterSize(markerLabels, points.length),
    [markerLabels, points.length],
  );
  const visiblePoints = useMemo(
    () => visibleMapPoints(points, unpricedVenues, viewport.zoom, viewport.bounds, target?.id),
    [points, unpricedVenues, viewport, target?.id],
  );
  const cityGroups = useMemo(
    () => cityAggregates([...points.map((point) => point.venue), ...unpricedVenues]),
    [points, unpricedVenues],
  );
  const groups = useMemo(
    () =>
      viewport.zoom < CITY_AGGREGATE_ZOOM
        ? []
        : groupMapPoints(visiblePoints, viewport.zoom - 1, selected, viewport.bounds, clusterSize),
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
  useEffect(() => {
    callback.current = onSelect;
    clusterCallback.current = onCluster;
    dismiss.current = onDismiss;
    regionChange.current = onRegionChange;
    interaction.current = onInteraction;
    viewChange.current = onViewChange;
    selectCity.current = onCitySelect;
  }, [onSelect, onCluster, onDismiss, onRegionChange, onInteraction, onViewChange, onCitySelect]);
  useEffect(() => {
    if (!root.current) return;
    const m = L.map(root.current, { zoomControl: false });
    if (initial) m.setView([initial.latitude, initial.longitude], initial.zoom);
    else {
      const [west, south, east, north] = SUPPORTED_MAP_BOUNDS;
      m.fitBounds(
        [
          [south, west],
          [north, east],
        ],
        { padding: [45, 65], animate: false },
      );
    }
    m.createPane('user-position').style.zIndex = '650';
    m.attributionControl.setPrefix(false);
    L.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png', {
      attribution: '© OpenStreetMap contributors',
      maxZoom: 19,
      referrerPolicy: 'strict-origin-when-cross-origin',
    }).addTo(m);
    map.current = m;
    const changed = () => {
      const b = m.getBounds(),
        center = m.getCenter();
      viewChange.current?.({ latitude: center.lat, longitude: center.lng, zoom: m.getZoom() });
      setViewport({
        zoom: m.getZoom(),
        bounds: [b.getWest(), b.getSouth(), b.getEast(), b.getNorth()],
      });
      regionChange.current?.({ latitude: center.lat, longitude: center.lng });
    };
    m.on('moveend', changed);
    m.on('click', () => dismiss.current?.());
    changed();
    const interacted = () => interaction.current?.();
    const element = root.current;
    for (const event of ['pointerdown', 'touchstart', 'wheel', 'keydown'])
      element.addEventListener(event, interacted, { passive: true });
    m.on('dragstart', interacted);
    const observer = new ResizeObserver(() => m.invalidateSize());
    observer.observe(root.current);
    return () => {
      for (const event of ['pointerdown', 'touchstart', 'wheel', 'keydown'])
        element.removeEventListener(event, interacted);
      observer.disconnect();
      m.remove();
      map.current = null;
    };
  }, [initial]);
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
          ? [L.latLng(venue.latitude, venue.longitude)]
          : [],
      );
    if (!coords.length) return;
    lastOverview.current = overview;
    map.current.fitBounds(L.latLngBounds(coords), {
      paddingTopLeft: [55, 55],
      paddingBottomRight: [55, 90],
      maxZoom: 13,
      animate: true,
    });
  }, [overview, points, overviewCity]);
  useEffect(() => {
    if (!map.current) return;
    markers.current.forEach((m) => m.remove());
    if (viewport.zoom < CITY_AGGREGATE_ZOOM) {
      markers.current = cityGroups.map(({ city: cityId, count }) => {
        const city = CITIES[cityId],
          button = document.createElement('button');
        button.type = 'button';
        const pill = document.createElement('span');
        pill.textContent = city.localName + ' · ' + money(count);
        button.appendChild(pill);
        button.setAttribute('aria-label', city.localName + ', ' + t('barCount', { count }));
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
        L.DomEvent.disableClickPropagation(button);
        button.onclick = () => {
          interaction.current?.();
          selectCity.current?.(cityId);
        };
        const width = Math.ceil((city.localName.length + String(count).length + 3) * 7.5 + 24);
        return L.marker([city.center.latitude, city.center.longitude], {
          keyboard: false,
          icon: L.divIcon({
            html: button,
            className: 'beer-city',
            iconSize: [width, 44],
            iconAnchor: [width / 2, 22],
          }),
        }).addTo(map.current!);
      });
      return;
    }
    markers.current = groups.map(({ point: { venue, offer }, count, members }) => {
      if (!offer) {
        const button = document.createElement('button');
        button.type = 'button';
        button.title = venue.name;
        button.setAttribute('aria-label', venue.name + ', ' + t('No price yet'));
        Object.assign(button.style, {
          position: 'relative',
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
        L.DomEvent.disableClickPropagation(button);
        button.onclick = () => callback.current(venue.id);
        return L.marker([venue.latitude!, venue.longitude!], {
          keyboard: false,
          zIndexOffset: venue.id === selected ? 1000 : -1000,
          icon: L.divIcon({
            html: button,
            className: 'beer-place',
            iconSize: [MAP_PLACE_HIT_SIZE, MAP_PLACE_HIT_SIZE],
            iconAnchor: [MAP_PLACE_HIT_SIZE / 2, MAP_PLACE_HIT_SIZE / 2],
          }),
        }).addTo(map.current!);
      }
      const value = offer
        ? price(perHalf(offer), offer.currency || cityForVenue(venue).currency)
        : undefined;
      const label = value ? mapPrice(value.amount, value.currency) : venue.name;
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
          (value ? label + ' ' + value.currency + t(' per half litre') : t('No price yet')),
      );
      button.title = venue.name;
      Object.assign(button.style, {
        position: 'relative',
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
        border: '2px solid ' + colors.card,
        background: venue.id === selected ? colors.accent : offer ? colors.primary : colors.card,
        color:
          venue.id === selected
            ? colors.accentForeground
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
      L.DomEvent.disableClickPropagation(button);
      button.onclick = () => {
        if (count > 1) clusterCallback.current?.(members.map((point) => point.venue));
        else callback.current(venue.id);
      };
      return L.marker([venue.latitude!, venue.longitude!], {
        keyboard: false,
        zIndexOffset: venue.id === selected ? 1000 : 100,
        icon: L.divIcon({
          html: button,
          className: offer ? 'beer-price' : 'beer-place',
          iconSize: [layout.width, offer ? layout.height : 44],
          iconAnchor: [layout.width / 2, offer ? layout.height / 2 : 22],
        }),
      }).addTo(map.current!);
    });
  }, [groups, cityGroups, viewport.zoom, selected, colors, money, t, price, mapPrice]);
  useEffect(() => {
    if (focus) map.current?.flyTo([focus.latitude, focus.longitude], focus.zoom ?? 14);
  }, [focus]);
  useEffect(() => {
    userMarker.current?.remove();
    if (location && map.current)
      userMarker.current = L.circleMarker([location.latitude, location.longitude], {
        pane: 'user-position',
        radius: 8,
        color: 'white',
        weight: 3,
        fillColor: '#2679DC',
        fillOpacity: 1,
      }).addTo(map.current);
  }, [location]);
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
    L.DomEvent.disableClickPropagation(label);
    label.onclick = () => callback.current(target.id);
    targetMarker.current = L.marker([target.latitude, target.longitude], {
      keyboard: false,
      zIndexOffset: 2000,
      icon: L.divIcon({
        html: label,
        className: 'venue-target',
        iconSize: [MAP_PLACE_HIT_SIZE, MAP_PLACE_HIT_SIZE],
        iconAnchor: [MAP_PLACE_HIT_SIZE / 2, MAP_PLACE_HIT_SIZE / 2],
      }),
    }).addTo(map.current);
    return () => {
      targetMarker.current?.remove();
    };
  }, [target, colors]);
  const zoomControls = useLeafletZoomControls({ map });
  return (
    <View className="absolute inset-0">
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
