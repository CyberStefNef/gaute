import { authoritativeOffers, eligible, perHalf, type Venue, type Offer } from './domain';
import { cityForVenue } from './cities';
import type { CompanionVenue } from './map-companion';
import { MAP_MARKER_HEIGHT, MAP_MARKER_GAP, mapMarkerBounds } from './map-markers';
import { restrictedVenue } from './venue-access';
import { compareText } from './sort-text';
import { historicalPriceDate } from './price-display';
import { comparisonPriceLabel } from './price-estimates';
export type MapPoint = { venue: Venue; offer: Offer; comparisonEligible?: boolean };
export type MapVenuePoint = { venue: Venue; offer?: Offer; comparisonEligible?: boolean };
export function mapPriceLabel(offer: Offer, formatted: string, comparisonEligible = true): string {
  const label = comparisonPriceLabel(offer, formatted, comparisonEligible);
  const date = !comparisonEligible && historicalPriceDate(offer);
  return date ? label + ' ' + date.slice(0, 4) : label;
}
export type Bounds = [number, number, number, number];
export function mapPointsForResults<
  T extends { venue: Venue; offer?: Offer; displayOffer?: Offer },
>(
  results: T[],
  date: Date | null,
  showConditional: boolean | 'historical' = true,
): (T & MapPoint)[] {
  return results.flatMap((result) => {
    const fallback = result.displayOffer;
    const offer =
      result.offer ||
      (showConditional &&
      date &&
      fallback &&
      !restrictedVenue(result.venue) &&
      !eligible(fallback, date) &&
      (showConditional !== 'historical' || historicalPriceDate(fallback))
        ? fallback
        : undefined);
    return offer && !offer.priceEstimate
      ? [{ ...result, offer, comparisonEligible: !!result.offer }]
      : [];
  });
}
export type MapGroup<Point extends MapVenuePoint = MapPoint> = {
  point: Point;
  count: number;
  members: Point[];
};
export const UNPRICED_MAP_MIN_ZOOM = 17;
export const MAP_PLACE_MARKER_WIDTH = 32;
export const MAP_PLACE_MARKER_HEIGHT = 20;
export const MAP_PLACE_HIT_SIZE = 44;

/** A place marker identifies a catalogued place; it makes no price or opening claim. */
export function unpricedMapVenue(venue: Venue): boolean {
  if (
    (!restrictedVenue(venue) && authoritativeOffers(venue).some((offer) => !offer.priceEstimate)) ||
    venue.availability?.status === 'temporarily-closed' ||
    venue.availability?.status === 'permanently-closed' ||
    venue.latitude == null ||
    venue.longitude == null ||
    !Number.isFinite(venue.latitude) ||
    Math.abs(venue.latitude) > 90 ||
    !Number.isFinite(venue.longitude) ||
    Math.abs(venue.longitude) > 180
  )
    return false;
  return true;
}

/** Keep the world view light. Nearby unpriced places remain individual selectable markers. */
export function visibleMapPoints(
  points: MapPoint[],
  venues: Venue[],
  zoom: number,
  bounds?: Bounds,
  targetId?: string,
): MapVenuePoint[] {
  points = points.filter(
    (point) =>
      !point.offer.priceEstimate &&
      (point.comparisonEligible !== false || !!historicalPriceDate(point.offer)),
  );
  if (zoom < UNPRICED_MAP_MIN_ZOOM || !bounds) return points;
  const ids = new Set(points.map((point) => point.venue.id));
  const nearby: MapVenuePoint[] = [];
  for (const venue of venues) {
    if (
      ids.has(venue.id) ||
      venue.id === targetId ||
      venue.longitude == null ||
      venue.latitude == null ||
      venue.longitude < bounds[0] ||
      venue.longitude > bounds[2] ||
      venue.latitude < bounds[1] ||
      venue.latitude > bounds[3] ||
      !unpricedMapVenue(venue)
    )
      continue;
    ids.add(venue.id);
    nearby.push({ venue });
  }
  return [...points, ...nearby];
}
// Keep price labels apart in screen space, including across grid boundaries.
// Only priced places cluster, anchored by their cheapest offer. Unpriced places stay individual.
// Keep currencies separate: their numeric prices cannot be compared.
export function groupMapPoints<Point extends MapVenuePoint>(
  points: Point[],
  zoom: number,
  selected?: string,
  bounds?: Bounds,
  size = { width: 54, height: MAP_MARKER_HEIGHT + MAP_MARKER_GAP },
): MapGroup<Point>[] {
  type Group = MapGroup<Point> & { x: number; y: number };
  const cells = new Map<string, Group[]>();
  const groups: Group[] = [];
  const unpricedGroups: MapGroup<Point>[] = [];
  const scale = 512 * 2 ** zoom;
  const { width, height } = size;
  const marginX = bounds ? (bounds[2] - bounds[0]) * 0.2 : 0;
  const marginY = bounds ? (bounds[3] - bounds[1]) * 0.2 : 0;
  // Camera changes can arrive throughout a gesture. Cull before sorting so a
  // local viewport does not repeatedly compare the entire multi-city catalogue.
  const visible = points.flatMap((point) => {
    const lat = point.venue.latitude,
      lon = point.venue.longitude;
    if (lat === null || lon === null || !Number.isFinite(lat) || !Number.isFinite(lon)) return [];
    if (
      bounds &&
      (lon < bounds[0] - marginX ||
        lon > bounds[2] + marginX ||
        lat < bounds[1] - marginY ||
        lat > bounds[3] + marginY)
    )
      return [];
    return [
      {
        point,
        lat,
        lon,
        currency: point.offer?.currency || cityForVenue(point.venue).currency,
        comparison: point.offer ? perHalf(point.offer) : Infinity,
      },
    ];
  });
  const sorted = visible.sort(
    (a, b) =>
      compareText(a.currency, b.currency) ||
      a.comparison - b.comparison ||
      (!a.point.offer && !b.point.offer
        ? compareText(a.point.venue.name, b.point.venue.name)
        : 0) ||
      compareText(a.point.venue.id, b.point.venue.id),
  );
  for (const { point, lat, lon, currency } of sorted) {
    if (!point.offer || point.comparisonEligible === false) {
      // Even identical coordinates represent distinct selectable catalogue
      // places. They do not inflate or participate in price bubble counts.
      unpricedGroups.push({ point, count: 1, members: [point] });
      continue;
    }
    const sine = Math.sin((Math.max(-85, Math.min(85, lat)) * Math.PI) / 180);
    const x = ((lon + 180) / 360) * scale;
    const y = (0.5 - Math.log((1 + sine) / (1 - sine)) / (4 * Math.PI)) * scale;
    const column = Math.floor(x / width),
      row = Math.floor(y / height);
    let nearby: Group | undefined;
    let nearest = Infinity;
    for (let dx = -1; dx <= 1; dx++) {
      for (let dy = -1; dy <= 1; dy++) {
        for (const group of cells.get(`${currency}:${column + dx}:${row + dy}`) ?? []) {
          const distanceX = Math.abs(group.x - x);
          const distanceY = Math.abs(group.y - y);
          const distance = (distanceX / width) ** 2 + (distanceY / height) ** 2;
          if (distanceX < width && distanceY < height && distance < nearest) {
            nearby = group;
            nearest = distance;
          }
        }
      }
    }
    if (nearby) {
      nearby.count++;
      nearby.members.push(point);
    } else {
      const group = { point, count: 1, members: [point], x, y };
      groups.push(group);
      const key = `${currency}:${column}:${row}`;
      cells.set(key, [...(cells.get(key) ?? []), group]);
    }
  }
  return [
    ...groups.map(({ point, count, members }) => ({ point, count, members })),
    ...unpricedGroups,
  ].sort((a, b) => Number(a.point.venue.id === selected) - Number(b.point.venue.id === selected));
}

/** Find the first useful zoom that actually opens a price bubble. */
export function mapClusterExpansion(
  members: MapVenuePoint[],
  zoom: number,
  size = { width: 54, height: MAP_MARKER_HEIGHT + MAP_MARKER_GAP },
): { center: [number, number]; zoom: number } | undefined {
  if (members.length < 2 || !Number.isFinite(zoom) || zoom >= 20) return undefined;
  const coordinates = members.flatMap(({ venue }) =>
    venue.longitude != null &&
    venue.latitude != null &&
    Number.isFinite(venue.longitude) &&
    Number.isFinite(venue.latitude)
      ? [[venue.longitude, venue.latitude]]
      : [],
  );
  if (coordinates.length !== members.length) return undefined;
  const west = Math.min(...coordinates.map(([longitude]) => longitude)),
    east = Math.max(...coordinates.map(([longitude]) => longitude)),
    south = Math.min(...coordinates.map(([, latitude]) => latitude)),
    north = Math.max(...coordinates.map(([, latitude]) => latitude));
  if (west === east && south === north) return undefined;
  // Source-based clustering APIs use integer expansion levels too. Testing our
  // own footprint preserves cheapest-price and separate-currency semantics.
  for (let next = Math.floor(zoom) + 1; next <= 20; next++) {
    if (groupMapPoints(members, next, undefined, undefined, size).length > 1)
      return { center: [(west + east) / 2, (south + north) / 2], zoom: next };
  }
  return undefined;
}

/** Collision footprints shared by native and web companion maps. */
export function mapCompanionVenues(
  groups: MapGroup<MapVenuePoint>[],
  target: Pick<Venue, 'id' | 'name' | 'latitude' | 'longitude'> | undefined,
  label: (point: MapVenuePoint) => string,
): CompanionVenue[] {
  const placeBounds = {
    left: -MAP_PLACE_MARKER_WIDTH / 2,
    right: MAP_PLACE_MARKER_WIDTH / 2,
    top: -MAP_PLACE_MARKER_HEIGHT / 2,
    bottom: MAP_PLACE_MARKER_HEIGHT / 2,
  };
  const points: {
    venue: NonNullable<typeof target>;
    marker: NonNullable<CompanionVenue['marker']>;
  }[] = groups.map(({ point, count }) => ({
    venue: point.venue,
    marker: point.offer ? mapMarkerBounds(label(point), count) : placeBounds,
  }));
  if (target && !points.some(({ venue }) => venue.id === target.id))
    points.push({ venue: target, marker: placeBounds });
  const seen = new Set<string>();
  return points.flatMap(({ venue, marker }): CompanionVenue[] => {
    if (
      seen.has(venue.id) ||
      venue.latitude == null ||
      venue.longitude == null ||
      !Number.isFinite(venue.latitude) ||
      !Number.isFinite(venue.longitude)
    )
      return [];
    seen.add(venue.id);
    return [
      {
        id: venue.id,
        name: venue.name,
        latitude: venue.latitude,
        longitude: venue.longitude,
        marker,
      },
    ];
  });
}
