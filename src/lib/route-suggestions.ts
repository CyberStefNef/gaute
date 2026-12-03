import { CITIES, cityForVenue, withinCity, type CityId } from './cities';
import { distanceKm, eligibleOffers, type Venue } from './domain';
import { offerConditionText, offerSchedule } from './offer-schedule';
import { venuePlace, walkingClient, type RoutePlan, type RouteStop } from './routes';

type Path = { rows: number[]; price: number; meters: number };
const byPrice = (a: Path, b: Path) => a.price - b.price || a.meters - b.meters;
const byDistance = (a: Path, b: Path) => a.meters - b.meters || a.price - b.price;
const combination = (rows: number[]) => [...rows].sort((a, b) => a - b).join(',');
/** How far the first bar may be from the point the night starts near. */
const START_METERS = 600;
type Point = { latitude: number; longitude: number };
const metersFrom = (near: Point | undefined, { latitude, longitude }: Venue) =>
  near ? distanceKm(near, { latitude: latitude!, longitude: longitude! }) * 1000 : 0;
/** Without a bar close by, the night starts at one of the three nearest. */
function startRadius(distances: number[]) {
  const nearest = [...distances].sort((a, b) => a - b);
  return nearest[0] > START_METERS ? nearest[Math.min(2, nearest.length - 1)] : START_METERS;
}

/**
 * Bars for one beer now, cheapest first: within a short walk of a point, or
 * anywhere in the city without one. Unlike a route, a deal running now counts.
 */
export function cheapBarsNear(options: {
  city: CityId;
  venues: Venue[];
  excludedVenueIds: string[];
  near?: Point;
  date?: Date;
}): (RouteStop & { meters?: number })[] {
  const { city, near, date = new Date() } = options;
  const currency = CITIES[city].currency;
  const excluded = new Set(options.excludedVenueIds);
  const bars = options.venues.flatMap((venue) => {
    const { latitude, longitude } = venue;
    if (
      latitude === null ||
      longitude === null ||
      excluded.has(venue.id) ||
      cityForVenue(venue).id !== city ||
      !withinCity({ latitude, longitude }, city)
    )
      return [];
    const offer = eligibleOffers(venue, date)
      .filter((offer) => !offer.priceEstimate && (offer.currency ?? currency) === currency)
      .sort((a, b) => a.price - b.price)[0];
    return offer
      ? [{ venue, offer: { ...offer, currency }, meters: near && metersFrom(near, venue) }]
      : [];
  });
  const within = startRadius(bars.map((bar) => bar.meters ?? 0));
  return bars
    .filter((bar) => (bar.meters ?? 0) <= within)
    .sort(
      (a, b) =>
        a.offer.price - b.offer.price ||
        (a.meters ?? 0) - (b.meters ?? 0) ||
        a.venue.id.localeCompare(b.venue.id),
    );
}

export async function searchRouteSuggestions(
  options: {
    city: CityId;
    venues: Venue[];
    budget: number;
    meters: number;
    stopCount: number;
    exactHalf: boolean;
    excludedVenueIds: string[];
    /** Start at a bar near this point. It only ranks bars and is never part of the route. */
    near?: Point;
  },
  signal: AbortSignal,
  client = walkingClient,
) {
  const { city, budget, meters, stopCount, exactHalf, excludedVenueIds, near } = options;
  const fromStart = (venue: Venue) => metersFrom(near, venue);
  const currency = CITIES[city].currency;
  const excluded = new Set(excludedVenueIds);
  const date = new Date();
  // Allow only arithmetic round-off when adding decimal prices.
  const fitsBudget = (price: number) => price - budget <= Number.EPSILON * budget * stopCount;
  const areas = new Map<string, RouteStop[]>();
  const eligible = options.venues
    .flatMap((venue) => {
      const { latitude, longitude } = venue;
      if (
        latitude === null ||
        longitude === null ||
        excluded.has(venue.id) ||
        cityForVenue(venue).id !== city ||
        !withinCity({ latitude, longitude }, city)
      )
        return [];
      const offer = eligibleOffers(venue, date, true)
        .filter(
          (offer) =>
            !offer.priceEstimate &&
            !offerSchedule(offerConditionText(offer.condition)).windows.length &&
            (offer.currency ?? currency) === currency &&
            (!exactHalf || (offer.ml === 500 && !offer.volumeEstimate)),
        )
        .sort((a, b) => a.price - b.price)[0];
      return offer && fitsBudget(offer.price) ? [{ venue, offer: { ...offer, currency } }] : [];
    })
    .sort((a, b) => a.offer.price - b.offer.price || a.venue.id.localeCompare(b.venue.id));
  const startWithin = startRadius(eligible.map(({ venue }) => fromStart(venue)));
  for (const stop of eligible) {
    // No walk within the limit reaches a bar this far from the start.
    if (fromStart(stop.venue) > startWithin + meters) continue;
    const { latitude, longitude } = stop.venue;
    const area = Math.floor(latitude! * 200) + '/' + Math.floor(longitude! * 100);
    const list = areas.get(area) ?? [];
    list.push(stop);
    areas.set(area, list);
  }
  const candidates: RouteStop[] = [];
  const buckets = [...areas.values()];
  const reachable = buckets.reduce((total, bucket) => total + bucket.length, 0);
  for (let rank = 0; candidates.length < Math.min(60, reachable); rank++) {
    for (const bucket of buckets) {
      if (bucket[rank]) candidates.push(bucket[rank]);
      if (candidates.length === 60) break;
    }
  }
  const places = candidates.map(({ venue }) => venuePlace(venue));
  const prices = candidates.map(({ offer }) => offer.price);
  const paths: Path[] = [];
  if (places.length >= 2) {
    const { distances } = await client.matrix(places, signal);
    signal.throwIfAborted();
    let beam = prices
      .map((price, row) => ({ rows: [row], price, meters: 0 }))
      .filter(({ rows: [row] }) => fromStart(candidates[row].venue) <= startWithin);
    for (let depth = 2; depth <= stopCount && beam.length; depth++) {
      const next: Path[] = [];
      for (const path of beam) {
        const last = path.rows[path.rows.length - 1];
        for (let row = 0; row < places.length; row++) {
          const leg = distances[last]?.[row];
          if (leg == null || !Number.isFinite(leg) || leg < 0 || path.rows.includes(row)) continue;
          const distance = path.meters + leg;
          const price = path.price + prices[row];
          if (distance <= meters && fitsBudget(price)) {
            next.push({ rows: [...path.rows, row], price, meters: distance });
          }
        }
      }
      next.sort(byPrice);
      const inexpensive = next.slice(0, 200);
      beam = [...new Set([...inexpensive, ...next.sort(byDistance).slice(0, 100)])];
      paths.push(...beam);
    }
  }
  paths.sort((a, b) => b.rows.length - a.rows.length || byPrice(a, b));
  const shown = new Set<string>();
  let index = 0;
  return async (signal: AbortSignal): Promise<RoutePlan | undefined> => {
    // Bound directions calls per tap, retaining the cursor for further attempts.
    for (let checked = 0; index < paths.length;) {
      signal.throwIfAborted();
      const { rows } = paths[index];
      const key = combination(rows);
      if (shown.has(key)) {
        index++;
        continue;
      }
      if (checked++ === 6) throw new Error('Try again to check more routes.');
      const points = rows.map((row) => places[row]);
      const start = points[0];
      const end = points[points.length - 1];
      const walk = await client.walk(points, signal);
      signal.throwIfAborted();
      if (walk.distance > meters) {
        index++;
        continue;
      }
      const direct = points.length === 2 ? walk : await client.walk([start, end], signal);
      signal.throwIfAborted();
      index++;
      shown.add(key);
      return {
        start,
        end,
        walk,
        direct,
        stops: rows.map((row) => candidates[row]),
        requestedStops: stopCount,
        considered: candidates.length,
        maxExtraSeconds: 0,
        excludedVenueIds,
        exactHalf,
      };
    }
  };
}
