export const CITY_MARKER_HEIGHT = 44;
export function cityMarkerWidth(label: string): number {
  return Math.ceil(label.length * 9 + 28);
}

type Marker = { id: string; x: number; y: number; width: number };

/**
 * Separate city selectors vertically in screen space while retaining their real
 * map coordinates. Markers never move sideways, and a marker whose real position
 * is off screen is not dragged into view: showing a city name over a place that
 * is not that city is worse than leaving it clipped at the edge.
 */
export function cityMarkerOffsets(
  markers: Marker[],
  size: { width: number; height: number },
): Record<string, [number, number]> {
  const offsets: Record<string, [number, number]> = {};
  const gap = CITY_MARKER_HEIGHT + 4;
  // Only a marker whose anchor is on screen takes part in the layout.
  const shown = markers
    .filter(({ x, y }) => x >= 0 && x <= size.width && y >= 0 && y <= size.height)
    .sort((a, b) => a.y - b.y || a.x - b.x || (a.id < b.id ? -1 : 1));
  for (const marker of markers) offsets[marker.id] = [0, 0];
  const touches = (a: Marker, b: Marker) =>
    Math.abs(a.x - b.x) < (a.width + b.width) / 2 + 4 && Math.abs(a.y - b.y) < gap;
  // A cluster is a chain of markers that would overlap. Ordering by real
  // latitude is kept, so the stack reads the way the cities lie on the map.
  const clusters: Marker[][] = [];
  for (const marker of shown) {
    const joined = clusters.filter((cluster) => cluster.some((other) => touches(other, marker)));
    const merged = [...joined.flat(), marker].sort(
      (a, b) => a.y - b.y || a.x - b.x || (a.id < b.id ? -1 : 1),
    );
    for (const cluster of joined) clusters.splice(clusters.indexOf(cluster), 1);
    clusters.push(merged);
  }
  const low = CITY_MARKER_HEIGHT / 2;
  const high = Math.max(low, size.height - CITY_MARKER_HEIGHT / 2);
  for (const cluster of clusters) {
    if (cluster.length < 2) continue;
    // Centre the stack on its real positions, then slide it as a whole to stay
    // on screen. This bounds each marker's displacement to the stack's own size.
    const span = (cluster.length - 1) * gap;
    const mean = cluster.reduce((sum, { y }) => sum + y, 0) / cluster.length;
    const top = Math.max(low, Math.min(high - span, mean - span / 2));
    cluster.forEach((marker, index) => {
      offsets[marker.id] = [0, top + index * gap - marker.y];
    });
  }
  return offsets;
}
