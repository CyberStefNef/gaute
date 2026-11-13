import React, { useMemo } from 'react';
import { useTranslation } from '@/lib/language';
import { queueMarkers, type QueueVisit } from '@/lib/queue-route';
import { cityForRoutePlace, type LngLat, type WalkingRoute } from '@/lib/routes';
import type { JourneyMarker } from './journey-map';
import { JourneyMap } from './lazy-maps';
export type QueueRouteMapProps = {
  visits: QueueVisit[];
  walk?: WalkingRoute;
  currentVenueId?: string;
  onVisit: (visit: QueueVisit) => void;
  expanded?: boolean;
};
export default function QueueRouteMap({
  visits,
  walk,
  currentVenueId,
  onVisit,
  expanded,
}: QueueRouteMapProps) {
  const { t } = useTranslation();
  const markers = useMemo<JourneyMarker[]>(
    () =>
      queueMarkers(visits).map((marker) => {
        const current = marker.visits.some((visit) => visit.venueId === currentVenueId);
        const done = (visit: QueueVisit) => visit.beers.every((beer) => beer.done);
        return {
          id: 'queue-' + marker.latitude + ',' + marker.longitude,
          latitude: marker.latitude,
          longitude: marker.longitude,
          kind: current ? 'current' : marker.visits.every(done) ? 'done' : 'stop',
          label: marker.visits.map((visit) => visit.number + (done(visit) ? '✓' : '')).join(' · '),
          description: marker.visits
            .map(
              (visit) =>
                visit.number +
                ': ' +
                visit.name +
                (visit.venueId === currentVenueId ? t(', meeting point') : '') +
                (done(visit) ? t(', done') : ''),
            )
            .join('; '),
          onPress: () => onVisit(marker.visits.find((visit) => !done(visit)) ?? marker.visits[0]),
        };
      }),
    [visits, currentVenueId, onVisit, t],
  );
  const first = markers[0];
  if (!first) return null;
  const coordinates: LngLat[] =
    walk?.coordinates ??
    visits
      .filter((visit) => visit.latitude !== null && visit.longitude !== null)
      .map((visit) => [visit.longitude!, visit.latitude!]);
  return (
    <JourneyMap
      label={t('Stops route map')}
      coordinates={coordinates}
      walk={walk?.coordinates}
      markers={markers}
      city={
        cityForRoutePlace({
          ...first,
          city: visits.find((visit) => visit.latitude !== null && visit.longitude !== null)?.city,
        })?.id
      }
      expanded={expanded}
    />
  );
}
