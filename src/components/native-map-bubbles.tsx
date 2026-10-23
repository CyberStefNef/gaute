import { useMemo } from 'react';
import { GeoJSONSource, Images, Layer } from '@maplibre/maplibre-react-native';
import { useAppTheme } from '@/lib/appearance';
import { mapBubbleData, mapBubbleLayers } from '@/lib/map-bubble-layers';
import { mapBubbleImages } from '@/lib/map-bubble-images';
import type { MapGroup, MapVenuePoint } from '@/lib/map-points';

export function NativeMapBubbles({
  groups,
  label,
  selected,
  onSelect,
}: {
  groups: MapGroup<MapVenuePoint>[];
  label: (point: MapVenuePoint) => string;
  selected?: string;
  onSelect: (group: MapGroup<MapVenuePoint>) => void;
}) {
  const { colors } = useAppTheme();
  const data = useMemo(() => mapBubbleData(groups, label, selected), [groups, label, selected]);
  const layers = useMemo(() => mapBubbleLayers(colors), [colors]);
  const byId = useMemo(
    () => new Map(groups.map((group) => [group.point.venue.id, group])),
    [groups],
  );
  return (
    <>
      <Images images={mapBubbleImages} />
      <GeoJSONSource
        id="gaute-bubbles"
        data={data}
        hitbox={{ top: 22, right: 22, bottom: 22, left: 22 }}
        onPress={(event) => {
          event.stopPropagation();
          for (const feature of event.nativeEvent.features) {
            const group = byId.get(String(feature.properties?.venueId ?? feature.id));
            if (group) {
              onSelect(group);
              return;
            }
          }
        }}
      >
        {layers.map((layer) => (
          <Layer key={layer.id} {...layer} />
        ))}
      </GeoJSONSource>
    </>
  );
}
