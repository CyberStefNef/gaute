export const MAP_MARKER_HEIGHT = 24;
export const MAP_MARKER_GAP = 6;
export const MAP_MARKER_TOP = 10;
export const MAP_MARKER_FRAME_HEIGHT = MAP_MARKER_HEIGHT + MAP_MARKER_TOP;

// Share the rendered footprint with clustering so web and native reveal bars
// at the same geographic scale. The count hugs the top corner above the text.
export function mapMarkerWidth(label: string): number {
  const priceWidth = Math.max(30, Math.ceil(label.length * 6.5) + 12);
  return priceWidth;
}
export function mapMarkerLayout(label: string, count: number) {
  const priceWidth = mapMarkerWidth(label);
  const countWidth = count > 1 ? Math.max(16, Math.ceil(String(count).length * 5.5) + 6) : 0;
  const badgeLeft = priceWidth - countWidth / 2 - 4;
  return {
    priceWidth,
    countWidth,
    badgeLeft,
    width: Math.max(priceWidth, badgeLeft + countWidth),
    height: MAP_MARKER_FRAME_HEIGHT,
  };
}
/** Visible price pill relative to the marker's geographic center anchor. */
export function mapMarkerBounds(label: string, count: number) {
  const layout = mapMarkerLayout(label, count);
  return {
    left: -layout.width / 2,
    right: -layout.width / 2 + layout.priceWidth,
    top: MAP_MARKER_TOP - layout.height / 2,
    bottom: MAP_MARKER_TOP - layout.height / 2 + MAP_MARKER_HEIGHT,
  };
}
export function mapClusterSize(labels: string[], maxCount = 2) {
  return {
    width:
      Math.max(30, ...labels.map((label) => mapMarkerLayout(label, maxCount).width)) +
      MAP_MARKER_GAP,
    height: MAP_MARKER_FRAME_HEIGHT + MAP_MARKER_GAP,
  };
}
