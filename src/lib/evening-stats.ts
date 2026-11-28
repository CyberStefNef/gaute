import { findCityForVenue } from './cities';

export type StripStop = { key: string; name: string };
export type StripSlot =
  | { kind: 'stop'; stop: StripStop; index: number }
  | { kind: 'more'; count: number };

/** At most five slots fit 390 px: long evenings keep both ends and fold the middle. */
export function stripSlots(stops: StripStop[], max = 5): StripSlot[] {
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

/** v1 areas are cities: the catalogue has no neighbourhoods. */
export function eveningArea(stops: { venueId: string }[]) {
  const cities = [
    ...new Set(stops.map((stop) => findCityForVenue({ id: stop.venueId })?.localName)),
  ].filter((name): name is string => Boolean(name));
  return cities.join(' · ');
}
