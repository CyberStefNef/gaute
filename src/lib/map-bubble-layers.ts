import type { LayerSpecification } from '@maplibre/maplibre-react-native';
import type { MapGroup, MapVenuePoint } from './map-points';
import { mapMarkerLayout, MAP_MARKER_TOP, MAP_MARKER_HEIGHT } from './map-markers';
import type { THEME } from './theme';

export function supportsMapBubble(group: MapGroup<MapVenuePoint>, label: string) {
  const { offer, comparisonEligible } = group.point;
  return (
    !offer ||
    (!offer.priceEstimate &&
      comparisonEligible !== false &&
      label.length <= 16 &&
      String(group.count).length <= 7)
  );
}

export function mapBubbleData(
  groups: readonly MapGroup<MapVenuePoint>[],
  label: (point: MapVenuePoint) => string,
  selected?: string,
): GeoJSON.FeatureCollection<GeoJSON.Point> {
  return {
    type: 'FeatureCollection',
    features: groups.flatMap(({ point, count }) => {
      const { venue, offer } = point;
      if (
        venue.latitude == null ||
        venue.longitude == null ||
        !Number.isFinite(venue.latitude) ||
        !Number.isFinite(venue.longitude) ||
        (offer && (offer.priceEstimate || point.comparisonEligible === false))
      )
        return [];
      const text = offer ? label(point) : '';
      const layout = mapMarkerLayout(text, count);
      const priceX = (layout.priceWidth - layout.width) / 2;
      const priceY = MAP_MARKER_TOP + MAP_MARKER_HEIGHT / 2 - layout.height / 2;
      const badgeX = layout.badgeLeft + layout.countWidth / 2 - layout.width / 2;
      const badgeY = 7 - layout.height / 2;
      return [
        {
          type: 'Feature' as const,
          id: venue.id,
          geometry: { type: 'Point' as const, coordinates: [venue.longitude, venue.latitude] },
          properties: {
            venueId: venue.id,
            priced: !!offer,
            label: text,
            count,
            badge: String(count),
            selected: venue.id === selected,
            image: offer ? `gaute-price-${layout.priceWidth}` : 'gaute-place',
            offset: offer ? [priceX, priceY] : [0, 0],
            textOffset: offer ? [priceX / 12, priceY / 12] : [0, 0],
            badgeImage: `gaute-count-${layout.countWidth}`,
            badgeOffset: [badgeX, badgeY],
            badgeTextOffset: [badgeX / 9, badgeY / 9],
          },
        },
      ];
    }),
  };
}

/** Four map layers replace a React Native view tree for every visible bubble. */
export function mapBubbleLayers(colors: typeof THEME.light): LayerSpecification[] {
  return [false, true].flatMap((selected) => {
    const suffix = selected ? 'selected' : 'ordinary';
    return [
      {
        id: `gaute-bubbles-${suffix}`,
        type: 'symbol' as const,
        source: 'gaute-bubbles',
        filter: ['==', ['get', 'selected'], selected],
        layout: {
          'icon-image': ['get', 'image'],
          'icon-offset': ['get', 'offset'],
          'icon-allow-overlap': true,
          'icon-ignore-placement': true,
          'icon-pitch-alignment': 'viewport',
          'icon-rotation-alignment': 'viewport',
          'text-field': ['get', 'label'],
          'text-font': ['Noto Sans Medium'],
          'text-size': 12,
          'text-offset': ['get', 'textOffset'],
          'text-optional': true,
          'text-allow-overlap': true,
          'text-ignore-placement': true,
          'text-pitch-alignment': 'viewport',
          'text-rotation-alignment': 'viewport',
        },
        paint: {
          'icon-color': selected
            ? colors.accent
            : ['case', ['get', 'priced'], colors.primary, colors.card],
          'icon-halo-color': ['case', ['get', 'priced'], colors.card, colors.mutedForeground],
          'icon-halo-width': ['case', ['get', 'priced'], 2, 1.5],
          'text-color': selected ? colors.accentForeground : colors.primaryForeground,
        },
      },
      {
        id: `gaute-bubble-counts-${suffix}`,
        type: 'symbol' as const,
        source: 'gaute-bubbles',
        filter: [
          'all',
          ['==', ['get', 'selected'], selected],
          ['==', ['get', 'priced'], true],
          ['>', ['get', 'count'], 1],
        ],
        layout: {
          'icon-image': ['get', 'badgeImage'],
          'icon-offset': ['get', 'badgeOffset'],
          'icon-allow-overlap': true,
          'icon-ignore-placement': true,
          'text-field': ['get', 'badge'],
          'text-font': ['Noto Sans Medium'],
          'text-size': 9,
          'text-offset': ['get', 'badgeTextOffset'],
          'text-allow-overlap': true,
          'text-ignore-placement': true,
        },
        paint: {
          'icon-color': '#FFD700',
          'icon-halo-color': '#FFFFFF',
          'icon-halo-width': 1,
          'text-color': '#6A0DAD',
        },
      },
    ] satisfies LayerSpecification[];
  });
}
