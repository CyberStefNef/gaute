import { cheapest, distanceKm, perHalf, type Offer, type Venue } from './domain';
import {
  CITIES,
  CITY_IDS,
  cityAtPosition,
  cityForVenue,
  isCityId,
  withinCity,
  type City,
  type CityId,
} from './cities';
import { matchesSearch, searchText } from './venue-search';

export type RoutePlace = {
  city?: CityId;
  id: string;
  name: string;
  detail?: string;
  latitude: number;
  longitude: number;
};
export type LngLat = [number, number];
export type WalkingRoute = { coordinates: LngLat[]; distance: number; duration: number };
export type RouteStop = { venue: Venue; offer: Offer };
export type WalkingMatrix = { durations: (number | null)[][]; distances: (number | null)[][] };
export type RoutePlan = {
  start: RoutePlace;
  end: RoutePlace;
  stops: RouteStop[];
  walk: WalkingRoute;
  direct: WalkingRoute;
  considered: number;
  requestedStops: number;
  maxExtraSeconds: number;
  minSpacingMeters?: number;
  mode?: 'spread' | 'cheapest';
  excludedVenueIds?: string[];
  exactHalf?: boolean;
};
export type WalkingClient = {
  walk: (points: RoutePlace[], signal?: AbortSignal) => Promise<WalkingRoute>;
  matrix: (points: RoutePlace[], signal?: AbortSignal) => Promise<WalkingMatrix>;
};
export const ROUTING_ORIGIN = 'https://routing.openstreetmap.de/routed-foot';
export const SEARCH_ORIGIN = 'https://photon.komoot.io';
export function cityForRoutePlace(place: {
  latitude: number;
  longitude: number;
  city?: CityId;
}): City | undefined {
  if (place.city !== undefined)
    return isCityId(place.city) && withinCity(place, place.city) ? CITIES[place.city] : undefined;
  return cityAtPosition(place);
}
export const OSLO_PLACES: RoutePlace[] = [
  {
    id: 'oslo-s',
    name: 'Oslo S',
    detail: 'Central station',
    latitude: 59.91103,
    longitude: 10.75216,
  },
  {
    id: 'nationaltheatret',
    name: 'Nationaltheatret',
    detail: 'Station by Karl Johans gate',
    latitude: 59.91468,
    longitude: 10.73143,
  },
  {
    id: 'majorstuen',
    name: 'Majorstuen',
    detail: 'Metro station',
    latitude: 59.92947,
    longitude: 10.71548,
  },
  {
    id: 'gronland',
    name: 'Grønland',
    detail: 'Metro station',
    latitude: 59.91208,
    longitude: 10.7601,
  },
  {
    id: 'birkelunden',
    name: 'Birkelunden',
    detail: 'Grünerløkka',
    latitude: 59.92545,
    longitude: 10.75895,
  },
  { id: 'opera', name: 'Operaen', detail: 'Bjørvika', latitude: 59.90746, longitude: 10.75316 },
  {
    id: 'st-hanshaugen',
    name: 'St. Hanshaugen',
    detail: 'Park entrance',
    latitude: 59.92586,
    longitude: 10.74186,
  },
  {
    id: 'aker-brygge',
    name: 'Aker Brygge',
    detail: 'Bryggetorget',
    latitude: 59.90918,
    longitude: 10.72556,
  },
];
export const CITY_PLACES: Record<CityId, RoutePlace[]> = {
  oslo: OSLO_PLACES,
  gothenburg: [
    {
      id: 'goteborg-central',
      name: 'Göteborg Centralstation',
      detail: 'Central station',
      latitude: 57.70887,
      longitude: 11.97348,
    },
    {
      id: 'jarntorget',
      name: 'Järntorget',
      detail: 'Linné and Andra Långgatan',
      latitude: 57.69919,
      longitude: 11.95222,
    },
    {
      id: 'kungsportsplatsen',
      name: 'Kungsportsplatsen',
      detail: 'Avenyn',
      latitude: 57.70304,
      longitude: 11.96974,
    },
    {
      id: 'linneplatsen',
      name: 'Linnéplatsen',
      detail: 'Slottsskogen',
      latitude: 57.68923,
      longitude: 11.95177,
    },
    { id: 'haga', name: 'Haga', detail: 'Haga Nygata', latitude: 57.69914, longitude: 11.95673 },
  ],
  copenhagen: [
    {
      id: 'kobenhavn-h',
      name: 'København H',
      detail: 'Central station',
      latitude: 55.67266,
      longitude: 12.56481,
    },
    {
      id: 'norreport',
      name: 'Nørreport',
      detail: 'Station and Torvehallerne',
      latitude: 55.68366,
      longitude: 12.57136,
    },
    {
      id: 'kongens-nytorv',
      name: 'Kongens Nytorv',
      detail: 'Nyhavn',
      latitude: 55.6807,
      longitude: 12.58513,
    },
    {
      id: 'vesterbro',
      name: 'Enghave Plads',
      detail: 'Vesterbro',
      latitude: 55.66727,
      longitude: 12.54354,
    },
    {
      id: 'dronning-louises-bro',
      name: 'Dronning Louises Bro',
      detail: 'Nørrebro',
      latitude: 55.68814,
      longitude: 12.56242,
    },
  ],
  alesund: [
    {
      id: 'alesund-radhusbrygga',
      name: 'Rådhusbrygga',
      detail: 'Keiser Wilhelms gate',
      // https://www.visitgeiranger.com/upload/pdf/Rutebilstasjon%20map.pdf
      latitude: 62.470228,
      longitude: 6.155319,
    },
    {
      id: 'alesund-jugendstilsenteret',
      name: 'Jugendstilsenteret',
      detail: 'Apotekergata 16',
      // Entur geocoder: OSM:TopographicPlace:5635176213.
      latitude: 62.471107,
      longitude: 6.150875,
    },
    {
      id: 'alesund-moa-trafikkterminal',
      name: 'Moa trafikkterminal',
      detail: 'Moa',
      // Entur National Stop Register: NSR:StopPlace:40404.
      latitude: 62.467137,
      longitude: 6.351479,
    },
  ],
  lund: [
    {
      id: 'lund-central',
      name: 'Lund Centralstation',
      detail: 'Central station · Lund C',
      latitude: 55.70528,
      longitude: 13.18722,
    },
  ],
  malmo: [
    {
      id: 'malmo-central',
      name: 'Malmö Centralstation',
      detail: 'Central station · Malmö C',
      latitude: 55.60944,
      longitude: 13.00083,
    },
    {
      id: 'mollevangstorget',
      name: 'Möllevångstorget',
      detail: 'Möllevången',
      // OpenStreetMap marketplace node 1309301894.
      latitude: 55.5915976,
      longitude: 13.0080007,
    },
  ],
};
// Published cities do not need bundled landmarks. The map provides two editable
// geographic defaults until the user chooses venues, addresses or map pins.
export function cityPlaces(city: CityId): RoutePlace[] {
  const config = CITIES[city];
  const saved = (CITY_PLACES[city] ?? []).filter((place) => withinCity(place, city));
  if (saved.length >= 2) return saved.map((place) => ({ ...place, city }));
  const [west, south, east, north] = config.bounds;
  const start = saved[0] ?? {
    id: city + '-center',
    name: config.localName,
    detail: 'City centre',
    ...config.center,
  };
  const toward = (value: number, min: number, max: number) =>
    value < (min + max) / 2
      ? Math.min(max, value + Math.min((max - min) / 4, 0.005))
      : Math.max(min, value - Math.min((max - min) / 4, 0.005));
  return [
    { ...start, city },
    {
      city,
      id: city + '-map-point',
      name: config.localName + ' map point',
      detail: 'Choose a destination on the map',
      latitude: toward(start.latitude, south, north),
      longitude: toward(start.longitude, west, east),
    },
  ];
}
export function localPlaces(query: string, venues: Venue[], city: CityId = 'oslo'): RoutePlace[] {
  const q = searchText(query),
    destination = CITY_IDS.find((id) =>
      [CITIES[id].name, CITIES[id].localName, ...(CITIES[id].aliases ?? [])].some(
        (name) => searchText(name) === q,
      ),
    ),
    // A city name selects that destination before the picker limits choices.
    // Substrings in another city's venue/street names must not crowd it out.
    cities = destination ? [destination] : [city, ...CITY_IDS.filter((id) => id !== city)];
  const places = cities.flatMap((id) => {
    const config = CITIES[id],
      detail = (value: string) => [value, config.name].filter(Boolean).join(' · ');
    return [
      ...cityPlaces(id).map((place) => ({ ...place, detail: detail(place.detail || '') })),
      ...venues
        .filter(
          (v) =>
            cityForVenue(v).id === id &&
            v.latitude !== null &&
            v.longitude !== null &&
            withinCity({ latitude: v.latitude, longitude: v.longitude }, id),
        )
        .map((v) => ({
          city: id,
          id: 'venue-' + v.id,
          name: v.name,
          detail: detail(v.address),
          latitude: v.latitude!,
          longitude: v.longitude!,
        })),
    ];
  });
  return places
    .filter((place) => {
      const config = cityForRoutePlace(place);
      if (!config) return false;
      return !q
        ? config.id === city
        : matchesSearch(
            [place.name, place.detail, config.localName, ...(config.aliases || [])].join(' '),
            q,
          );
    })
    .slice(0, 6);
}
// Picking a place determines the walk's city without a separate city control.
export function selectRouteEndpoint(
  start: RoutePlace,
  end: RoutePlace,
  endpoint: 'start' | 'end',
  place: RoutePlace,
): { start: RoutePlace; end: RoutePlace } {
  const city = cityForRoutePlace(place);
  if (!city) throw new Error('Choose a place in a city with published venues.');
  const other = endpoint === 'start' ? end : start;
  const companion =
    withinCity(other, city.id) &&
    (!other.city || other.city === city.id) &&
    distanceKm(other, place) >= 0.03
      ? other
      : cityPlaces(city.id).find((candidate) => distanceKm(candidate, place) >= 0.03)!;
  return endpoint === 'start' ? { start: place, end: companion } : { start: companion, end: place };
}
export function venuePlace(v: Venue): RoutePlace {
  return {
    id: 'venue-' + v.id,
    city: cityForVenue(v).id,
    name: v.name,
    detail: v.address,
    latitude: v.latitude!,
    longitude: v.longitude!,
  };
}
// Local tangent-plane projection keeps corridor tests accurate over city-scale walks.
function distanceToPath(point: { latitude: number; longitude: number }, path: LngLat[]): number {
  const scaleX = 111320 * Math.cos((point.latitude * Math.PI) / 180),
    scaleY = 111320;
  let nearest = Infinity;
  for (let i = 0; i < path.length; i++) {
    const a = path[i],
      b = path[Math.min(i + 1, path.length - 1)];
    const ax = (a[0] - point.longitude) * scaleX,
      ay = (a[1] - point.latitude) * scaleY;
    const dx = (b[0] - point.longitude) * scaleX - ax,
      dy = (b[1] - point.latitude) * scaleY - ay,
      length = dx * dx + dy * dy;
    const t = length ? Math.max(0, Math.min(1, -(ax * dx + ay * dy) / length)) : 0;
    nearest = Math.min(nearest, Math.hypot(ax + t * dx, ay + t * dy));
  }
  return nearest;
}
/** More stops than this cannot be compared within one walking matrix request. */
export const MAX_ROUTE_STOPS = 12;
// Walking matrix size limit, excluding the start and end.
const SHORTLIST = 24;
// Metres per second; OSRM's foot profile walks at about 5 km/h.
const WALKING_SPEED = 1.4;
export function corridorStops(
  venues: Venue[],
  walk: WalkingRoute,
  date: Date,
  extraSeconds: number,
  exactHalf = false,
  cityId?: CityId,
  wanted = 1,
): RouteStop[] {
  const width = Math.max(120, (extraSeconds * WALKING_SPEED) / 2 + 80);
  const first = walk.coordinates[0],
    city =
      first &&
      cityForRoutePlace({
        longitude: first[0],
        latitude: first[1],
        ...(cityId ? { city: cityId } : {}),
      });
  if (!city) return [];
  const candidates = venues
    .flatMap((venue) => {
      if (
        cityForVenue(venue).id !== city.id ||
        venue.latitude === null ||
        venue.longitude === null ||
        !withinCity({ latitude: venue.latitude, longitude: venue.longitude }, city.id)
      )
        return [];
      const offer = cheapest(venue, date, false, exactHalf),
        distance = distanceToPath(
          { latitude: venue.latitude, longitude: venue.longitude },
          walk.coordinates,
        );
      return offer && distance <= width ? [{ venue, offer, distance }] : [];
    })
    .sort(
      (a, b) =>
        perHalf(a.offer) - perHalf(b.offer) ||
        a.offer.price - b.offer.price ||
        a.venue.id.localeCompare(b.venue.id),
    );
  // The cheapest bars can sit so far off the walk that only one or two detours fit.
  // Keep the cheapest bars close enough for every wanted stop to fit (a detour walks
  // out and back), then fill the shortlist with the cheapest of the rest.
  const stops = Math.max(1, Math.min(MAX_ROUTE_STOPS, Math.floor(wanted))),
    reach = Math.max(40, (extraSeconds * WALKING_SPEED) / (2 * stops)),
    kept = new Set(candidates.filter((c) => c.distance <= reach).slice(0, stops));
  for (const c of candidates) if (kept.size < SHORTLIST) kept.add(c);
  return candidates.filter((c) => kept.has(c)).map(({ venue, offer }) => ({ venue, offer }));
}
// Beam search over visiting orders within a hard walking-time budget. Matrix rows:
// start, candidates..., end. Every state at a depth has as many stops, so the deepest
// reachable depth wins and price decides within it.
export function chooseStops(
  candidates: RouteStop[],
  matrix: WalkingMatrix,
  wanted: number,
  maxSeconds: number,
): number[] {
  // Masks are 31-bit integers; the shortlist never comes close.
  const n = Math.min(candidates.length, 30),
    count = Math.min(n, Math.max(0, Math.floor(wanted))),
    end = candidates.length + 1;
  // A state is one visiting order; `parent` links back to its earlier stops.
  type State = {
    parent?: State;
    mask: number;
    last: number;
    seconds: number;
    total: number;
    cost: number;
  };
  let states: State[] = [{ mask: 0, last: 0, seconds: 0, total: 0, cost: 0 }],
    best: State | undefined;
  const value = (a: number, b: number) => {
    const v = matrix.durations[a]?.[b];
    return typeof v === 'number' && Number.isFinite(v) && v >= 0 ? v : Infinity;
  };
  const price = candidates.map((c) => perHalf(c.offer));
  for (let depth = 0; depth < count; depth++) {
    const next = new Map<number, State>();
    for (const parent of states)
      for (let i = 0; i < n; i++) {
        if (parent.mask & (1 << i)) continue;
        const last = i + 1,
          seconds = parent.seconds + value(parent.last, last),
          total = seconds + value(last, end);
        if (total > maxSeconds) continue;
        const mask = parent.mask | (1 << i),
          key = mask * 32 + i,
          prior = next.get(key);
        // The same stops ending at the same bar: keep the quicker order.
        if (!prior || seconds < prior.seconds)
          next.set(key, { parent, mask, last, seconds, total, cost: parent.cost + price[i] });
      }
    if (!next.size) break;
    const reached = [...next.values()],
      cheapest = reached.sort((a, b) => a.cost - b.cost || a.total - b.total).slice(0, 350);
    best = cheapest[0];
    // Pruning by price alone lets cheap detours crowd out the quick orders that
    // still have room for more stops, so the quickest states also continue.
    const quickest = reached.sort((a, b) => a.total - b.total || a.cost - b.cost).slice(0, 150);
    states = [...new Set([...cheapest, ...quickest])];
  }
  const indices: number[] = [];
  for (let s = best; s?.parent; s = s.parent) indices.unshift(s.last - 1);
  return indices.length ? polishStops(indices, price, value, count, maxSeconds) : [];
}
// The beam can prune the best set, so improve its pick locally: add stops that fit,
// swap stops for cheaper ones while the walk fits, and keep each set in its quickest
// order. Each accepted change adds a stop or lowers the price, so the loop ends.
function polishStops(
  indices: number[],
  price: number[],
  value: (a: number, b: number) => number,
  count: number,
  maxSeconds: number,
): number[] {
  const end = price.length + 1,
    seconds = (route: number[]) =>
      route.reduce((sum, row, i) => sum + value(i ? route[i - 1] : 0, row), 0) +
      value(route.at(-1) ?? 0, end);
  // Insert a matrix row where it adds the least walking.
  const insert = (route: number[], row: number) => {
    let bestRoute = route,
      bestSeconds = Infinity;
    for (let i = 0; i <= route.length; i++) {
      const tried = [...route.slice(0, i), row, ...route.slice(i)],
        time = seconds(tried);
      if (time < bestSeconds) [bestRoute, bestSeconds] = [tried, time];
    }
    return { route: bestRoute, seconds: bestSeconds };
  };
  // Move single stops to their best position until no move saves time.
  const reorder = (route: number[]) => {
    let current = route,
      time = seconds(route);
    for (let improved = true; improved;) {
      improved = false;
      for (const row of current) {
        const moved = insert(
          current.filter((r) => r !== row),
          row,
        );
        if (moved.seconds < time - 0.5)
          [current, time, improved] = [moved.route, moved.seconds, true];
      }
    }
    return current;
  };
  const rowPrice = (row: number) => price[row - 1];
  let route = reorder(indices.map((i) => i + 1));
  for (let changed = true; changed;) {
    changed = false;
    const unused = price
      .map((_, i) => i + 1)
      .filter((row) => !route.includes(row))
      .sort((a, b) => rowPrice(a) - rowPrice(b));
    for (const row of route.length < count ? unused : []) {
      const added = insert(route, row);
      if (added.seconds <= maxSeconds) {
        [route, changed] = [reorder(added.route), true];
        break;
      }
    }
    if (changed) continue;
    const dearest = [...route].sort((a, b) => rowPrice(b) - rowPrice(a));
    swap: for (const out of dearest)
      for (const row of unused) {
        if (rowPrice(row) >= rowPrice(out)) break;
        const swapped = insert(
          route.filter((r) => r !== out),
          row,
        );
        if (swapped.seconds <= maxSeconds) {
          [route, changed] = [reorder(swapped.route), true];
          break swap;
        }
      }
  }
  return route.map((row) => row - 1);
}
function aborted(signal?: AbortSignal) {
  if (signal?.aborted) throw new Error('Route cancelled.');
}
export async function planBeerRoute(
  options: {
    start: RoutePlace;
    end: RoutePlace;
    venues: Venue[];
    stopCount: number;
    maxExtraMinutes: number;
    exactHalf?: boolean;
    date?: Date;
    excludedVenueIds?: string[];
    signal?: AbortSignal;
  },
  client: WalkingClient = walkingClient,
): Promise<RoutePlan> {
  const { start, end, signal } = options;
  const city = cityForRoutePlace(start);
  if (!city || !withinCity(end, city.id) || (end.city !== undefined && end.city !== city.id))
    throw new Error('Choose a start and destination in the same supported city.');
  if (distanceKm(start, end) < 0.03) throw new Error('Choose different start and end places.');
  const requestedStops = Math.max(1, Math.min(MAX_ROUTE_STOPS, Math.floor(options.stopCount))),
    maxExtraSeconds = Math.max(0, Math.min(60, options.maxExtraMinutes)) * 60;
  const date = options.date || new Date();
  const direct = await client.walk([start, end], signal);
  aborted(signal);
  const excludedVenueIds = [...new Set(options.excludedVenueIds || [])],
    excluded = new Set(excludedVenueIds);
  const candidates = corridorStops(
    options.venues.filter((venue) => !excluded.has(venue.id)),
    direct,
    date,
    maxExtraSeconds,
    options.exactHalf,
    city.id,
    requestedStops,
  );
  const base = {
    start,
    end,
    direct,
    considered: candidates.length,
    requestedStops,
    maxExtraSeconds,
    excludedVenueIds,
    exactHalf: options.exactHalf ?? false,
  };
  if (!candidates.length) return { ...base, stops: [], walk: direct };
  const matrix = await client.matrix(
    [start, ...candidates.map((s) => venuePlace(s.venue)), end],
    signal,
  );
  aborted(signal);
  let indices = chooseStops(candidates, matrix, requestedStops, direct.duration + maxExtraSeconds);
  if (!indices.length) return { ...base, stops: [], walk: direct };
  const route = () => [start, ...indices.map((i) => venuePlace(candidates[i].venue)), end];
  let walk = await client.walk(route(), signal);
  aborted(signal);
  // Different waypoint snapping/turn penalties can differ from the matrix. Never
  // show a plan outside the promised budget: drop the stop whose detour costs the
  // most walking time, then recheck.
  const seconds = (a: number, b: number) => matrix.durations[a]?.[b] ?? Infinity;
  while (indices.length && walk.duration > direct.duration + maxExtraSeconds + 1) {
    const rows = [0, ...indices.map((i) => i + 1), candidates.length + 1];
    let remove = 0,
      biggest = -Infinity;
    for (let i = 1; i < rows.length - 1; i++) {
      const detour =
        seconds(rows[i - 1], rows[i]) +
        seconds(rows[i], rows[i + 1]) -
        seconds(rows[i - 1], rows[i + 1]);
      if (detour > biggest) [biggest, remove] = [detour, i - 1];
    }
    indices = indices.filter((_, i) => i !== remove);
    walk = indices.length ? await client.walk(route(), signal) : direct;
    aborted(signal);
  }
  return { ...base, stops: indices.map((i) => candidates[i]), walk };
}

// FOSSGIS asks for <=1 request/sec. Serialize requests across the route + search
// clients, including rapid repeated taps, and cache successful responses.
let queue = Promise.resolve(),
  lastRequest = 0;
const cache = new Map<string, { at: number; value: unknown }>();
async function requestJson<T>(url: string, signal?: AbortSignal): Promise<T> {
  aborted(signal);
  const saved = cache.get(url);
  if (saved && Date.now() - saved.at < 30 * 60000) return saved.value as T;
  const task = queue.then(async () => {
    aborted(signal);
    const delay = Math.max(0, 1100 - (Date.now() - lastRequest));
    if (delay) await new Promise((r) => setTimeout(r, delay));
    aborted(signal);
    lastRequest = Date.now();
    const controller = new AbortController(),
      onAbort = () => controller.abort();
    signal?.addEventListener('abort', onAbort);
    const timeout = setTimeout(() => controller.abort(), 20000);
    try {
      const response = await fetch(url, {
        headers: {
          // No version: it identifies the app without drifting from releases.
          'User-Agent': 'Gaute (personal city walking planner)',
          Accept: 'application/json',
        },
        signal: controller.signal,
      });
      if (!response.ok) throw new Error('The walking or place service is unavailable. Try again.');
      const value = await response.json();
      cache.set(url, { at: Date.now(), value });
      if (cache.size > 80) cache.delete(cache.keys().next().value!);
      return value as T;
    } catch (error) {
      if (signal?.aborted) throw new Error('Route cancelled.');
      if (controller.signal.aborted)
        throw new Error('The walking service took too long. Try again.');
      throw error;
    } finally {
      clearTimeout(timeout);
      signal?.removeEventListener('abort', onAbort);
    }
  });
  queue = task.then(
    () => {},
    () => {},
  );
  return task;
}
const coordinateString = (points: RoutePlace[]) =>
  points.map((p) => p.longitude.toFixed(6) + ',' + p.latitude.toFixed(6)).join(';');
export const walkingClient: WalkingClient = {
  async walk(points, signal) {
    const result = await requestJson<{
      code: string;
      routes?: { distance: number; duration: number; geometry: { coordinates: LngLat[] } }[];
    }>(
      ROUTING_ORIGIN +
        '/route/v1/foot/' +
        coordinateString(points) +
        '?overview=full&geometries=geojson&steps=false&continue_straight=false',
      signal,
    );
    const r = result.routes?.[0];
    if (
      result.code !== 'Ok' ||
      !r ||
      !Number.isFinite(r.duration) ||
      r.duration < 0 ||
      !Number.isFinite(r.distance) ||
      !Array.isArray(r.geometry?.coordinates) ||
      r.geometry.coordinates.length < 2
    )
      throw new Error('No walking route found between those places.');
    return { coordinates: r.geometry.coordinates, distance: r.distance, duration: r.duration };
  },
  async matrix(points, signal) {
    const result = await requestJson<{
      code: string;
      durations: WalkingMatrix['durations'];
      distances: WalkingMatrix['distances'];
    }>(
      ROUTING_ORIGIN +
        '/table/v1/foot/' +
        coordinateString(points) +
        '?annotations=duration,distance',
      signal,
    );
    if (
      result.code !== 'Ok' ||
      !Array.isArray(result.durations) ||
      result.durations.length !== points.length ||
      !Array.isArray(result.distances)
    )
      throw new Error('Could not compare walking distances. Try again.');
    return result;
  },
};
type PhotonResult = {
  features?: {
    geometry?: { coordinates?: number[] };
    properties?: Record<string, string | number>;
  }[];
};
function photonPlaces(result: PhotonResult, query: string, cityId?: CityId): RoutePlace[] {
  return (result.features || [])
    .flatMap((feature, index) => {
      const [longitude, latitude] = feature.geometry?.coordinates || [],
        properties = feature.properties || {},
        city = cityForRoutePlace({ latitude, longitude, ...(cityId ? { city: cityId } : {}) });
      if (!city || (cityId && city.id !== cityId)) return [];
      const street = [properties.street, properties.housenumber].filter(Boolean).join(' ');
      return [
        {
          id: 'photon-' + properties.osm_type + '-' + properties.osm_id + '-' + index,
          city: city.id,
          name: String(properties.name || street || query),
          detail: [street, properties.district, city.name].filter(Boolean).join(' · '),
          latitude,
          longitude,
        },
      ];
    })
    .slice(0, 6);
}
// Bias ambiguous addresses toward the current walk, while allowing another city
// to be selected by name. Only published cities can become walking endpoints.
export async function searchPlaces(
  query: string,
  preferredCity: CityId,
  signal?: AbortSignal,
): Promise<RoutePlace[]> {
  const q = query.trim();
  if (q.length < 2) return [];
  const city = CITIES[preferredCity];
  const params = new URLSearchParams({
    q,
    limit: '20',
    lat: String(city.center.latitude),
    lon: String(city.center.longitude),
    lang: 'en',
  });
  return photonPlaces(
    await requestJson<PhotonResult>(SEARCH_ORIGIN + '/api/?' + params, signal),
    query,
  );
}

export function walkingDirectionsUrl(plan: RoutePlan, provider: 'google' | 'apple' = 'google') {
  const coords = (p: RoutePlace) => p.latitude + ',' + p.longitude;
  if (provider === 'apple') {
    const params = new URLSearchParams({
      source: coords(plan.start),
      destination: coords(plan.end),
      mode: 'walking',
    });
    for (const stop of plan.stops) params.append('waypoint', coords(venuePlace(stop.venue)));
    return 'https://maps.apple.com/directions?' + params;
  }
  return (
    'https://www.google.com/maps/dir/?' +
    new URLSearchParams({
      api: '1',
      origin: coords(plan.start),
      destination: coords(plan.end),
      travelmode: 'walking',
      ...(plan.stops.length
        ? { waypoints: plan.stops.map((s) => coords(venuePlace(s.venue))).join('|') }
        : {}),
    })
  );
}
