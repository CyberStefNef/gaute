import { Children, cloneElement, isValidElement, useState, type ReactNode } from 'react';
import { Platform, View } from 'react-native';
import { Marker, type MarkerProps } from '@maplibre/maplibre-react-native';

/** Keep each surviving place in its slot and give new places the vacated slots. */
function assignSlots(previous: readonly (string | undefined)[], keys: readonly string[]) {
  const remaining = new Set(keys);
  const slots = previous.map((key) => (key && remaining.delete(key) ? key : undefined));
  let vacancy = 0;
  for (const key of remaining) {
    while (slots[vacancy] !== undefined) vacancy++;
    slots[vacancy++] = key;
  }
  return slots.length === previous.length && slots.every((key, i) => key === previous[i])
    ? previous
    : slots;
}

function IOSMarkerPool({ children }: { children: ReactNode }) {
  const markers = Children.toArray(children).filter(isValidElement<MarkerProps>);
  const byKey = new Map(markers.map((marker) => [String(marker.key), marker]));
  const [previous, setSlots] = useState<readonly (string | undefined)[]>([]);
  const slots = assignSlots(previous, [...byKey.keys()]);
  // Updating derived state here keeps an interrupted render from changing the
  // committed pool. Slots only grow to the largest simultaneous visible set.
  if (slots !== previous) setSlots(slots);
  return slots.map((key, index) => {
    const id = `price-map-slot-${index}`;
    const marker = key === undefined ? undefined : byKey.get(key);
    return marker ? (
      // The iOS wrapper does not reset an omitted zIndex. A former location or
      // selected marker must not keep its old stacking order when reused.
      cloneElement(marker, { key: id, id, style: [{ zIndex: 0 }, marker.props.style] })
    ) : (
      <Marker key={id} id={id} lngLat={[-180, -85]} style={{ zIndex: 0 }}>
        <View
          collapsable={false}
          pointerEvents="none"
          accessible={false}
          accessibilityElementsHidden
          style={{ width: 0, height: 0 }}
        />
      </Marker>
    );
  });
}

/**
 * MapLibre iOS retains offscreen annotation views in its reuse queue, while
 * its RN delegate returns each annotation's own view without dequeuing it.
 * Unmounting/remounting venue-keyed markers during pans therefore retains old
 * views. Reuse the same native annotations for this map's entire lifetime.
 */
export function MapMarkerPool({ children }: { children: ReactNode }) {
  return Platform.OS === 'ios' ? <IOSMarkerPool>{children}</IOSMarkerPool> : children;
}
