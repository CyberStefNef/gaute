import type { PlannedBeer } from './domain';

export const PERSONAL_COUNTER = 'personal';
export type PlannedBar = {
  bar: PlannedBeer;
  entries: PlannedBeer[];
  done: boolean;
};

export function validBeerCounts(value: unknown): value is Record<string, number> | undefined {
  return (
    value === undefined ||
    (!!value &&
      typeof value === 'object' &&
      !Array.isArray(value) &&
      (Object.getPrototypeOf(value) === Object.prototype ||
        Object.getPrototypeOf(value) === null) &&
      Object.keys(value).length <= 50 &&
      Object.entries(value).every(
        ([id, count]) =>
          !!id &&
          id.length <= 160 &&
          !['__proto__', 'constructor', 'prototype'].includes(id) &&
          Number.isInteger(count) &&
          count >= 0 &&
          count <= 999,
      ))
  );
}

// Existing plans can contain several beer entries at one venue. Keep every
// saved entry (notes and counts included), but show one bar in the itinerary.
export function plannedBars(plan: PlannedBeer[]): PlannedBar[] {
  const bars = new Map<string, PlannedBeer[]>();
  for (const item of plan) {
    const entries = bars.get(item.venueId) || [];
    entries.push(item);
    bars.set(item.venueId, entries);
  }
  return [...bars.values()].map((entries) => ({
    bar: entries[0],
    entries,
    done: entries.every((item) => item.done),
  }));
}

/** Stops still ahead tonight; an ended, left or unreachable group has none. */
export function remainingBarCount(state: {
  plan: PlannedBeer[];
  shared: boolean;
  groupClosed: boolean;
  leftTonight: boolean;
  groupUnavailable: boolean;
}): number {
  if (state.shared && (state.groupClosed || state.leftTonight || state.groupUnavailable)) return 0;
  return plannedBars(state.plan).filter((bar) => !bar.done).length;
}

export function beerCount(plan: PlannedBeer[], memberId: string): number {
  return plan.reduce((total, item) => {
    const count = item.beerCounts?.[memberId];
    return (
      total +
      (typeof count === 'number' && Number.isInteger(count) && count >= 0 && count <= 999
        ? count
        : 0)
    );
  }, 0);
}

export function movePlannedBar(plan: PlannedBeer[], venueId: string, delta: number): PlannedBeer[] {
  const bars = plannedBars(plan);
  const index = bars.findIndex(({ bar }) => bar.venueId === venueId);
  if (index < 0) return plan;
  const peers = bars.filter((entry) => entry.done === bars[index].done);
  const peer = peers.findIndex((entry) => entry.bar.venueId === venueId) + delta;
  if (peer < 0 || peer >= peers.length) return plan;
  const next = bars.indexOf(peers[peer]);
  [bars[index], bars[next]] = [bars[next], bars[index]];
  return bars.flatMap(({ entries }) => entries);
}

// Resolve a drop against the latest plan, retaining concurrent counters/additions.
export function reorderPlannedBar(
  plan: PlannedBeer[],
  venueId: string,
  beforeVenueId: string | undefined,
  done: boolean,
): PlannedBeer[] {
  const bars = plannedBars(plan);
  const moved = bars.find((entry) => entry.bar.venueId === venueId);
  if (!moved || moved.done !== done || beforeVenueId === venueId) return plan;
  const peers = bars.filter((entry) => entry.done === done && entry !== moved);
  const target =
    beforeVenueId === undefined
      ? peers.length
      : peers.findIndex((entry) => entry.bar.venueId === beforeVenueId);
  if (target < 0) return plan;
  peers.splice(target, 0, moved);
  let index = 0;
  const ordered = bars.map((entry) => (entry.done === done ? peers[index++] : entry));
  if (ordered.every((entry, i) => entry === bars[i])) return plan;
  return ordered.flatMap((entry) => entry.entries);
}
