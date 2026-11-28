import type { QueryCtx } from './_generated/server';
import type { Doc, Id } from './_generated/dataModel';
import { ROUTE_STOPS } from './communityModel';
import { summarizeNight } from './eveningModel';
import { venueById } from './venueIdentity';

const DAY = 86_400_000;
/** Visits read for one year; far beyond any real year of evenings out. */
export const YEAR_VISIT_LIMIT = 4000;

/**
 * A private look back at one calendar year of the person's own visits: places,
 * cities, evenings and favourites. Exploration only, never drinks or money.
 * Nights belong to the year of their local date. Withdrawn visits are left out.
 */
export async function yearInReview(
  ctx: Pick<QueryCtx, 'db'>,
  owner: Id<'people'>,
  year: number,
  now = Date.now(),
) {
  const visits = (
    await ctx.db
      .query('visits')
      .withIndex('ownerTime', (q) =>
        q
          .eq('ownerId', owner)
          .gte('occurredAt', Date.UTC(year, 0, 1) - DAY)
          .lt('occurredAt', Date.UTC(year + 1, 0, 1) + DAY),
      )
      .take(YEAR_VISIT_LIMIT)
  ).filter((visit) => visit.withdrawnAt === undefined && visit.night.date.startsWith(`${year}-`));
  if (!visits.length) return null;

  const nights = new Map<number, Doc<'visits'>[]>();
  for (const visit of visits)
    nights.set(visit.night.startsAt, [...(nights.get(visit.night.startsAt) ?? []), visit]);
  let longestBars: { value: number; date: string } | null = null;
  let longestTime: { minutes: number; date: string } | null = null;
  const barNights = new Map<string, { name: string; nights: number }>();
  const routeNights = new Map<string, { names: string[]; nights: number }>();
  for (const night of nights.values()) {
    const summary = summarizeNight(night, now);
    const date = night[0].night.date;
    if (!longestBars || summary.bars > longestBars.value)
      longestBars = { value: summary.bars, date };
    const minutes = Math.round((summary.endedAt - summary.startedAt) / 60_000);
    // Check-ins logged together are not a length of evening worth showing.
    if (summary.bars > 1 && minutes > 0 && (!longestTime || minutes > longestTime.minutes))
      longestTime = { minutes, date };
    for (const stop of new Map(summary.stops.map((stop) => [stop.venueId, stop])).values()) {
      const bar = barNights.get(stop.venueId) ?? { name: stop.venueName, nights: 0 };
      barNights.set(stop.venueId, { name: stop.venueName, nights: bar.nights + 1 });
    }
    const seen = new Set<string>();
    for (let length = ROUTE_STOPS.min; length <= ROUTE_STOPS.max; length++)
      for (let start = 0; start + length <= summary.stops.length; start++) {
        const stops = summary.stops.slice(start, start + length);
        const key = stops.map((stop) => stop.venueId).join('>');
        if (new Set(stops.map((stop) => stop.venueId)).size !== length || seen.has(key)) continue;
        seen.add(key);
        const route = routeNights.get(key) ?? {
          names: stops.map((stop) => stop.venueName),
          nights: 0,
        };
        routeNights.set(key, { ...route, nights: route.nights + 1 });
      }
  }
  // Favourites need at least two nights; ties go to the longer route, then the name.
  const topBar =
    [...barNights.values()]
      .filter((bar) => bar.nights > 1)
      .sort((a, b) => b.nights - a.nights || a.name.localeCompare(b.name))[0] ?? null;
  const topRoute =
    [...routeNights.values()]
      .filter((route) => route.nights > 1)
      .sort(
        (a, b) =>
          b.nights - a.nights ||
          b.names.length - a.names.length ||
          a.names.join().localeCompare(b.names.join()),
      )[0] ?? null;

  // Places in the order first visited this year, each with its city once known.
  const firstSeen = new Map<string, number>();
  for (const visit of [...visits].sort((a, b) => a.occurredAt - b.occurredAt))
    if (!firstSeen.has(visit.venueId)) firstSeen.set(visit.venueId, visit.occurredAt);
  const yearStart = Math.min(...firstSeen.values());
  const cities: string[] = [];
  let newPlaces = 0;
  for (const venueId of firstSeen.keys()) {
    const place = await ctx.db
      .query('personalPlaces')
      .withIndex('ownerVenue', (q) => q.eq('ownerId', owner).eq('venueId', venueId))
      .unique();
    if (place && place.firstVisitAt >= yearStart) newPlaces++;
    const city = place?.city ?? (await venueById(ctx, venueId))?.city;
    if (city && !cities.includes(city)) cities.push(city);
  }
  return {
    year,
    places: firstSeen.size,
    newPlaces,
    cities,
    evenings: nights.size,
    longestBars,
    longestTime,
    topBar,
    topRoute,
  };
}
