import { findCityForVenue } from './cities';
import { distanceKm } from './domain';

export type StripStop = { key: string; name: string };
export type StripSlot =
  | { kind: 'stop'; stop: StripStop; index: number }
  | { kind: 'more'; count: number };

/**
 * At most four slots, so each one-line label stays readable on a 390 px card:
 * longer evenings keep both ends and fold the middle into "+N".
 */
export function stripSlots(stops: StripStop[], max = 4): StripSlot[] {
  const all = stops.map((stop, index) => ({ kind: 'stop' as const, stop, index }));
  if (stops.length <= max) return all;
  return [...all.slice(0, 2), { kind: 'more', count: stops.length - 3 }, all[stops.length - 1]];
}

/** Hours and minutes between the first arrival and the last departure, or now while live. */
export function eveningDuration(
  evening: { startedAt: number; endedAt: number; live?: boolean },
  now: number,
) {
  const end = evening.live ? now : Math.min(Math.max(evening.endedAt, evening.startedAt), now);
  const minutes = Math.max(0, Math.round((end - evening.startedAt) / 60_000));
  return { hours: Math.floor(minutes / 60), minutes: minutes % 60 };
}

type Translate = (key: string, values?: Record<string, string | number>) => string;

/** "45 min", "2 h" or "2 h 15", as every evening card writes durations. */
export function durationText(t: Translate, totalMinutes: number) {
  const hours = Math.floor(totalMinutes / 60),
    minutes = totalMinutes % 60;
  return hours
    ? minutes
      ? t('%{v0} h %{v1}', { v0: hours, v1: minutes })
      : t('%{v0} h', { v0: hours })
    : t('%{v0} min', { v0: minutes });
}

/** v1 areas are cities: the catalogue has no neighbourhoods. */
export function eveningArea(stops: { venueId: string }[]) {
  const cities = [
    ...new Set(stops.map((stop) => findCityForVenue({ id: stop.venueId })?.localName)),
  ].filter((name): name is string => Boolean(name));
  return cities.join(' · ');
}

type Located = { latitude: number | null; longitude: number | null };

/**
 * Straight-line kilometres between consecutive bars, skipping stops without
 * catalogue coordinates. It is not the walked path, so the UI says "km between
 * bars". Null when fewer than two stops can be placed.
 */
export function eveningDistanceKm(
  stops: readonly { venueId: string }[],
  venues: ReadonlyMap<string, Located>,
): number | null {
  const points = stops
    .map((stop) => venues.get(stop.venueId))
    .filter(
      (venue): venue is { latitude: number; longitude: number } =>
        venue?.latitude != null && venue.longitude != null,
    );
  if (points.length < 2) return null;
  let total = 0;
  for (let index = 1; index < points.length; index++)
    total += distanceKm(points[index - 1], points[index]);
  return total;
}
