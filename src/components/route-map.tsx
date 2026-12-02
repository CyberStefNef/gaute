import React, { useMemo } from 'react';
import { useTranslation } from '@/lib/language';
import { cityForRoutePlace, venuePlace, type RoutePlace, type RoutePlan } from '@/lib/routes';
import type { JourneyMarker } from './journey-map';
import { JourneyMap } from './lazy-maps';
export type RouteMapProps = {
  start: RoutePlace;
  end: RoutePlace;
  plan?: RoutePlan;
  /** False when the route starts and ends at its first and last stops. */
  showEndpoints?: boolean;
  onStop: (id: string) => void;
  onPick?: (position: { latitude: number; longitude: number }) => void;
  expanded?: boolean;
};
export default function RouteMap({
  start,
  end,
  plan,
  showEndpoints = true,
  onStop,
  onPick,
  expanded,
}: RouteMapProps) {
  const { t } = useTranslation();
  const markers = useMemo<JourneyMarker[]>(
    () =>
      [
        ...(showEndpoints ? [{ place: start, label: 'A', venueId: '' }] : []),
        ...(plan?.stops ?? []).map((stop, i) => ({
          place: venuePlace(stop.venue),
          label: String(i + 1),
          venueId: stop.venue.id,
        })),
        ...(showEndpoints ? [{ place: end, label: 'B', venueId: '' }] : []),
      ].map(({ place, label, venueId }) => ({
        id: 'route-' + label + '-' + place.id,
        label,
        description: label + ': ' + place.name,
        latitude: place.latitude,
        longitude: place.longitude,
        kind: venueId ? 'stop' : 'endpoint',
        onPress: () => {
          if (onPick) onPick(place);
          else if (venueId) onStop(venueId);
        },
      })),
    [start, end, plan, showEndpoints, onStop, onPick],
  );
  return (
    <JourneyMap
      label={t('Walking route map')}
      coordinates={
        plan?.walk.coordinates ?? [
          [start.longitude, start.latitude],
          [end.longitude, end.latitude],
        ]
      }
      walk={plan?.walk.coordinates}
      markers={markers}
      city={cityForRoutePlace(start)?.id}
      onPick={onPick}
      expanded={expanded}
    />
  );
}
