import type { LngLat } from './routes';

export type MapPadding = { top: number; right: number; bottom: number; left: number };

/** Close stops stay apart without zooming in to single buildings. */
export const ROUTE_MAX_ZOOM = 17;
/** Clear of the expand button, zoom controls, attribution and marker radius. */
export const ROUTE_MAP_PADDING: MapPadding = { top: 56, right: 64, bottom: 40, left: 36 };

// MapLibre's world is 512 px wide at zoom 0 on web and native.
const TILE = 512;
const worldX = (longitude: number) => (longitude + 180) / 360;
const worldY = (latitude: number) => {
  const sin = Math.sin((Math.max(-85, Math.min(85, latitude)) * Math.PI) / 180);
  return 0.5 - Math.log((1 + sin) / (1 - sin)) / (4 * Math.PI);
};
const longitude = (x: number) => x * 360 - 180;
const latitude = (y: number) => (Math.atan(Math.sinh(Math.PI * (1 - 2 * y))) * 180) / Math.PI;

/**
 * The camera that fits every point inside a map of `size`, leaving `padding`
 * free on each side, and never zooms in beyond `maxZoom`.
 */
export function fitCamera(
  points: readonly LngLat[],
  size: { width: number; height: number },
  padding: MapPadding = ROUTE_MAP_PADDING,
  maxZoom = ROUTE_MAX_ZOOM,
): { center: LngLat; zoom: number } | undefined {
  if (!points.length || size.width <= 0 || size.height <= 0) return undefined;
  const xs = points.map(([lng]) => worldX(lng)),
    ys = points.map(([, lat]) => worldY(lat));
  const minX = Math.min(...xs),
    maxX = Math.max(...xs),
    minY = Math.min(...ys),
    maxY = Math.max(...ys);
  // Small maps keep at least a third of their size for the route itself.
  const width = Math.max(size.width / 3, size.width - padding.left - padding.right);
  const height = Math.max(size.height / 3, size.height - padding.top - padding.bottom);
  const fit = Math.log2(
    Math.min(
      maxX > minX ? width / ((maxX - minX) * TILE) : Infinity,
      maxY > minY ? height / ((maxY - minY) * TILE) : Infinity,
    ),
  );
  const zoom = Math.max(0, Math.min(maxZoom, fit));
  // Shift the centre so the padded area, not the whole map, holds the route.
  const scale = TILE * 2 ** zoom;
  const x = (minX + maxX) / 2 - (padding.left - padding.right) / 2 / scale;
  const y = (minY + maxY) / 2 - (padding.top - padding.bottom) / 2 / scale;
  return { center: [longitude(x), latitude(y)], zoom };
}
