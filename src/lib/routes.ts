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
  bergen: [
    {
      id: 'bergen-stasjon',
      name: 'Bergen stasjon',
      detail: 'Railway station',
      // Entur National Stop Register: NSR:StopPlace:59983.
      latitude: 60.390434,
      longitude: 5.333511,
    },
    {
      id: 'bergen-fisketorget',
      name: 'Fisketorget',
      detail: 'Torget · Bryggen',
      // OpenStreetMap marketplace node 25647522.
      latitude: 60.3946308,
      longitude: 5.3237097,
    },
  ],
  voss: [
    {
      id: 'voss-stasjon',
      name: 'Voss stasjon',
      detail: 'Railway station',
      // Entur National Stop Register: NSR:StopPlace:59958.
      latitude: 60.62893,
      longitude: 6.410571,
    },
    {
      id: 'voss-vangskyrkja',
      name: 'Vangskyrkja',
      detail: 'Vangen',
      // OpenStreetMap place-of-worship way 177527231.
      latitude: 60.6287725,
      longitude: 6.4168502,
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
// Returns the distance to the path and how far along the path the nearest point is.
function pathProjection(
  point: { latitude: number; longitude: number },
  path: LngLat[],
): { distance: number; progress: number } {
  const scaleX = 111320 * Math.cos((point.latitude * Math.PI) / 180),
    scaleY = 111320;
  let nearest = Infinity,
    along = 0,
    total = 0;
  for (let i = 0; i < path.length; i++) {
    const a = path[i],
      b = path[Math.min(i + 1, path.length - 1)];
    const ax = (a[0] - point.longitude) * scaleX,
      ay = (a[1] - point.latitude) * scaleY;
    const dx = (b[0] - point.longitude) * scaleX - ax,
      dy = (b[1] - point.latitude) * scaleY - ay,
      length = Math.hypot(dx, dy);
    const t = length ? Math.max(0, Math.min(1, -(ax * dx + ay * dy) / (length * length))) : 0;
    const distance = Math.hypot(ax + t * dx, ay + t * dy);
    if (distance < nearest) [nearest, along] = [distance, total + t * length];
    total += length;
  }
  return { distance: nearest, progress: total ? along / total : 0 };
}
/** Stops one route can ask for. */
export const MAX_ROUTE_STOPS = 12;
// Bars compared per walk. The walking service accepts 100 points per matrix
// request, including the start and end.
const SHORTLIST = 60;
// Metres per second; OSRM's foot profile walks at about 5 km/h.
const WALKING_SPEED = 1.4;
// Two consecutive stops on the same corner cost this share of a typical beer price
// extra. The extra shrinks with the square of the shortfall, to nothing at an even
// spacing.
const SPREAD_WEIGHT = 0.5;
// Spacing beyond this no longer makes a walk feel more spread out.
const MAX_SPACING_METERS = 1000;
// Partial routes the search continues at each stop: the cheapest, plus the quickest.
const BEAM_BY_COST = 200,
  BEAM_BY_TIME = 100;
// Finished routes the local search improves before the best is chosen.
const FINALISTS = 5;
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
        projection = pathProjection(
          { latitude: venue.latitude, longitude: venue.longitude },
          walk.coordinates,
        );
      return offer && projection.distance <= width ? [{ venue, offer, ...projection }] : [];
    })
    .sort(
      (a, b) =>
        perHalf(a.offer) - perHalf(b.offer) ||
        a.offer.price - b.offer.price ||
        a.venue.id.localeCompare(b.venue.id),
    );
  const stops = Math.max(1, Math.min(MAX_ROUTE_STOPS, Math.floor(wanted))),
    kept = new Set<(typeof candidates)[number]>();
  const keep = (list: typeof candidates) => {
    for (const c of list) if (kept.size < SHORTLIST) kept.add(c);
  };
  // The cheapest bars can sit so far off the walk that only one or two detours fit.
  // Keep the cheapest bars close enough for every wanted stop to fit (a detour walks
  // out and back).
  const reach = Math.max(40, (extraSeconds * WALKING_SPEED) / (2 * stops));
  keep(candidates.filter((c) => c.distance <= reach).slice(0, stops));
  // Keep the cheapest bars in every stretch of the walk, so stops can spread along it.
  const stretches = 2 * (stops + 1);
  for (let i = 0; i < stretches; i++)
    keep(
      candidates
        .filter((c) => Math.min(stretches - 1, Math.floor(c.progress * stretches)) === i)
        .slice(0, 2),
    );
  keep(candidates);
  return candidates.filter((c) => kept.has(c)).map(({ venue, offer }) => ({ venue, offer }));
}
/** How strongly a route prefers stops spaced along the walk. */
export type RouteSpacing = {
  /** Walking distance between consecutive stops that counts as evenly spread. */
  meters: number;
  /** Price added for two consecutive stops at the same spot. */
  penalty: number;
};
// Beam search over visiting orders within a hard walking-time budget. Matrix rows:
// start, candidates..., end. Every state at a depth has as many stops, so the deepest
// reachable depth wins. Within it, the lowest cost wins: beer prices plus a penalty
// for consecutive stops closer than the spacing.
export function chooseStops(
  candidates: RouteStop[],
  matrix: WalkingMatrix,
  wanted: number,
  maxSeconds: number,
  spacing?: RouteSpacing,
): number[] {
  const n = candidates.length,
    count = Math.min(n, Math.max(0, Math.floor(wanted))),
    end = n + 1;
  // A state is one visiting order; `parent` links back to its earlier stops. `set`
  // and `check` are XORs of random codes for its stops, so they identify the set
  // whatever the order. States that continue to the next depth store `visited`,
  // one bit per candidate in 30-bit words.
  type State = {
    parent?: State;
    last: number;
    seconds: number;
    total: number;
    cost: number;
    set: number;
    check: number;
    visited?: number[];
  };
  const value = (a: number, b: number) => {
    const v = matrix.durations[a]?.[b];
    return typeof v === 'number' && Number.isFinite(v) && v >= 0 ? v : Infinity;
  };
  const price = candidates.map((c) => perHalf(c.offer)),
    crowding = routeCrowding(matrix, value, spacing);
  // A fixed seed keeps plans repeatable.
  let seed = 0x2545f491;
  const random = () => {
    seed = (seed + 0x6d2b79f5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), seed | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return (t ^ (t >>> 14)) >>> 0;
  };
  const setCodes = candidates.map(random),
    checkCodes = candidates.map(random),
    lastCodes = candidates.map(random);
  // Whether a state holds the same stops as `parent` plus `last`.
  const sameStops = (state: State, parent: State, last: number) =>
    state.last === last && state.parent!.visited!.every((word, i) => word === parent.visited![i]);
  // Flat copies of the walking times and spacing penalties, indexed row * size + column.
  const size = n + 2,
    time = new Float64Array(size * size),
    crowd = new Float64Array(size * size);
  for (let a = 0; a < size; a++)
    for (let b = 0; b < size; b++) {
      time[a * size + b] = value(a, b);
      crowd[a * size + b] = a && b !== end ? crowding(a, b) : 0;
    }
  let states: State[] = [
      {
        last: 0,
        seconds: 0,
        total: 0,
        cost: 0,
        set: 0,
        check: 0,
        visited: Array(Math.ceil(n / 30)).fill(0),
      },
    ],
    finalists: State[] = [];
  for (let depth = 0; depth < count; depth++) {
    // The same stops ending at the same bar: keep the quickest and the cheapest order.
    const kept = new Map<number, { quick: State; cheap: State }>();
    for (const parent of states) {
      const visited = parent.visited!,
        from = parent.last * size;
      for (let i = 0; i < n; i++) {
        if ((visited[(i / 30) | 0] >> (i % 30)) & 1) continue;
        const last = i + 1,
          seconds = parent.seconds + time[from + last],
          total = seconds + time[last * size + end];
        if (total > maxSeconds) continue;
        const cost = parent.cost + price[i] + crowd[from + last],
          set = parent.set ^ setCodes[i],
          check = parent.check ^ checkCodes[i],
          key = ((set ^ lastCodes[i]) >>> 0) * 2 ** 21 + (check >>> 11),
          entry = kept.get(key);
        // Two different sets share a 53-bit key with negligible odds; the later one
        // is skipped, as pruning would most likely have dropped it anyway.
        if (entry && !sameStops(entry.quick, parent, last)) continue;
        if (entry && seconds >= entry.quick.seconds && cost >= entry.cheap.cost) continue;
        const state = { parent, last, seconds, total, cost, set, check };
        if (!entry) kept.set(key, { quick: state, cheap: state });
        else {
          if (seconds < entry.quick.seconds) entry.quick = state;
          if (cost < entry.cheap.cost) entry.cheap = state;
        }
      }
    }
    if (!kept.size) break;
    const reached = [...kept.values()].flatMap(({ quick, cheap }) =>
        quick === cheap ? [quick] : [quick, cheap],
      ),
      byCost = smallest(reached, BEAM_BY_COST, (a, b) => a.cost - b.cost || a.total - b.total);
    finalists = byCost.slice(0, FINALISTS);
    // Pruning by cost alone lets cheap detours crowd out the quick orders that
    // still have room for more stops, so the quickest states also continue.
    const byTime = smallest(reached, BEAM_BY_TIME, (a, b) => a.total - b.total || a.cost - b.cost);
    states = [...new Set([...byCost, ...byTime])];
    for (const state of states) {
      const visited = state.parent!.visited!.slice(),
        i = state.last - 1;
      visited[(i / 30) | 0] |= 1 << (i % 30);
      state.visited = visited;
    }
  }
  // Polish a few of the best routes: the cheapest unpolished one is not always the
  // cheapest after polishing.
  let chosen: { rows: number[]; seconds: number; cost: number } | undefined;
  for (const finalist of finalists) {
    const rows: number[] = [];
    for (let s: State | undefined = finalist; s?.parent; s = s.parent) rows.unshift(s.last);
    const route = polishStops(rows, price, time, crowd, count, maxSeconds);
    if (
      !chosen ||
      route.rows.length > chosen.rows.length ||
      (route.rows.length === chosen.rows.length &&
        (route.cost < chosen.cost - 1e-6 ||
          (route.cost <= chosen.cost + 1e-6 && route.seconds < chosen.seconds)))
    )
      chosen = route;
  }
  return chosen ? chosen.rows.map((row) => row - 1) : [];
}
// The k smallest items in order, without sorting the whole list. Reorders `items`.
function smallest<T>(items: T[], k: number, compare: (a: T, b: T) => number): T[] {
  const kth = k - 1;
  let low = 0,
    high = items.length - 1;
  // Wirth's selection: partition around the kth item until it is in place, with
  // everything before it smaller or equal.
  while (k < items.length && low < high) {
    const pivot = items[kth];
    let i = low,
      j = high;
    do {
      while (compare(items[i], pivot) < 0) i++;
      while (compare(pivot, items[j]) < 0) j--;
      if (i <= j) {
        const swap = items[i];
        items[i] = items[j];
        items[j] = swap;
        i++;
        j--;
      }
    } while (i <= j);
    if (j < kth) low = i;
    if (kth < i) high = j;
  }
  return items.slice(0, k).sort(compare);
}
// Penalty for walking straight from matrix row a to row b, rising from 0 at the
// spacing to the full penalty at the same spot.
function routeCrowding(
  matrix: WalkingMatrix,
  value: (a: number, b: number) => number,
  spacing?: RouteSpacing,
): (a: number, b: number) => number {
  if (!spacing || !(spacing.meters > 0) || !(spacing.penalty > 0)) return () => 0;
  return (a, b) => {
    const measured = matrix.distances[a]?.[b],
      meters =
        typeof measured === 'number' && Number.isFinite(measured) && measured >= 0
          ? measured
          : value(a, b) * WALKING_SPEED,
      shortfall = Math.max(0, 1 - meters / spacing.meters);
    return spacing.penalty * shortfall * shortfall;
  };
}
// The beam can prune the best set, so improve its pick locally: add stops that fit,
// swap stops for ones that lower the cost, and move each stop to its best place.
// Each accepted change adds a stop, lowers the cost, or at the same cost shortens
// the walk, so the loop ends. `time` and `crowd` are the flat matrices from
// chooseStops; rows count the start as 0.
function polishStops(
  initial: number[],
  price: number[],
  time: Float64Array,
  crowd: Float64Array,
  count: number,
  maxSeconds: number,
): { rows: number[]; seconds: number; cost: number } {
  type Route = { rows: number[]; seconds: number; cost: number };
  const size = price.length + 2,
    end = size - 1;
  const leg = (a: number, b: number) => time[a * size + b],
    gap = (a: number, b: number) => crowd[a * size + b];
  const measure = (rows: number[]): Route => {
    let seconds = 0,
      cost = 0;
    for (let i = 0; i <= rows.length; i++) {
      const from = i ? rows[i - 1] : 0,
        to = i < rows.length ? rows[i] : end;
      seconds += leg(from, to);
      cost += gap(from, to) + (to === end ? 0 : price[to - 1]);
    }
    return { rows, seconds, cost };
  };
  const better = (a: Route, b: Route) =>
    a.cost < b.cost - 1e-6 || (a.cost <= b.cost + 1e-6 && a.seconds < b.seconds - 0.5);
  // Insert a matrix row where the walk still fits and the route costs least. Each
  // position only changes the two legs around it.
  const insert = (route: Route, row: number) => {
    const { rows } = route;
    let found: Route | undefined,
      at = 0;
    for (let i = 0; i <= rows.length; i++) {
      const from = i ? rows[i - 1] : 0,
        to = i < rows.length ? rows[i] : end;
      const tried = {
        rows,
        seconds: route.seconds + leg(from, row) + leg(row, to) - leg(from, to),
        cost: route.cost + price[row - 1] + gap(from, row) + gap(row, to) - gap(from, to),
      };
      if (tried.seconds <= maxSeconds && (!found || better(tried, found))) [found, at] = [tried, i];
    }
    return found && measure([...rows.slice(0, at), row, ...rows.slice(at)]);
  };
  const without = (route: Route, row: number) => measure(route.rows.filter((r) => r !== row));
  const reorder = (route: Route) => {
    for (let improved = true; improved;) {
      improved = false;
      for (const row of route.rows) {
        const moved = insert(without(route, row), row);
        if (moved && better(moved, route)) [route, improved] = [moved, true];
      }
    }
    return route;
  };
  let route = reorder(measure(initial));
  for (;;) {
    const unused = price.map((_, i) => i + 1).filter((row) => !route.rows.includes(row));
    let next: Route | undefined;
    if (route.rows.length < count)
      for (const row of unused) {
        const added = insert(route, row);
        if (added && (!next || better(added, next))) next = added;
      }
    if (!next)
      for (const out of route.rows) {
        const rest = without(route, out);
        for (const row of unused) {
          const swapped = insert(rest, row);
          if (swapped && better(swapped, next || route)) next = swapped;
        }
      }
    if (!next) break;
    route = reorder(next);
  }
  return route;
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
  // Even spacing divides the walk between the stops. The penalty scales with the
  // typical price, so it weighs the same in every currency.
  const prices = candidates.map((c) => perHalf(c.offer)).sort((a, b) => a - b);
  let indices = chooseStops(candidates, matrix, requestedStops, direct.duration + maxExtraSeconds, {
    meters: Math.min(MAX_SPACING_METERS, direct.distance / (requestedStops + 1)),
    penalty: SPREAD_WEIGHT * prices[Math.floor(prices.length / 2)],
  });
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

export function routeEndsAtStops(plan: RoutePlan) {
  const first = plan.stops[0];
  const last = plan.stops[plan.stops.length - 1];
  return (
    plan.maxExtraSeconds === 0 &&
    plan.stops.length >= 2 &&
    plan.start.id === 'venue-' + first.venue.id &&
    plan.end.id === 'venue-' + last.venue.id
  );
}

export function walkingDirectionsUrl(plan: RoutePlan, provider: 'google' | 'apple' = 'google') {
  const coords = (p: RoutePlace) => p.latitude + ',' + p.longitude;
  const stops = routeEndsAtStops(plan) ? plan.stops.slice(1, -1) : plan.stops;
  if (provider === 'apple') {
    const params = new URLSearchParams({
      source: coords(plan.start),
      destination: coords(plan.end),
      mode: 'walking',
    });
    for (const stop of stops) params.append('waypoint', coords(venuePlace(stop.venue)));
    return 'https://maps.apple.com/directions?' + params;
  }
  return googleWalkingDirections([
    coords(plan.start),
    ...stops.map((s) => coords(venuePlace(s.venue))),
    coords(plan.end),
  ]);
}

/**
 * A Google Maps walking route through places given as coordinates or names,
 * from the first to the last (at least two).
 * https://developers.google.com/maps/documentation/urls/get-started#directions-action
 */
export function googleWalkingDirections(places: readonly string[]) {
  return (
    'https://www.google.com/maps/dir/?' +
    new URLSearchParams({
      api: '1',
      origin: places[0],
      destination: places[places.length - 1],
      travelmode: 'walking',
      ...(places.length > 2 ? { waypoints: places.slice(1, -1).join('|') } : {}),
    })
  );
}
