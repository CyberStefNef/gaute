export type MapFilterValues = {
  time: string;
  regular: boolean;
  beerId: string | null;
  budget: { amount: number; currency: string } | null;
};
export const DEFAULT_MAP_FILTERS: MapFilterValues = {
  time: 'now',
  regular: false,
  beerId: null,
  budget: null,
};

export function budgetPresets(currency: string): number[] {
  if (currency === 'EUR') return [7, 10, 15];
  if (currency === 'GBP') return [5, 6, 7];
  if (currency === 'USD') return [8, 10, 15];
  if (currency === 'DKK') return [50, 75, 100];
  return [75, 100, 150];
}

export function parseFilterTime(value: string): string | null {
  const match = value.trim().match(/^(\d{1,2}):?(\d{2})$/);
  if (!match || +match[1] > 23 || +match[2] > 59) return null;
  return match[1].padStart(2, '0') + ':' + match[2];
}

// A chosen time is today at the bar, including either side of a DST change.
// Reject skipped clock times instead of silently using a different hour.
export function filterOfferDate(time: string, now: Date, timeZone: string): Date | null {
  if (time === 'now') return now;
  const parsed = parseFilterTime(time);
  if (!parsed) return null;
  const formatter = new Intl.DateTimeFormat('sv-SE', {
    timeZone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    hourCycle: 'h23',
  });
  const parts = (date: Date) =>
    Object.fromEntries(formatter.formatToParts(date).map((part) => [part.type, part.value]));
  const today = parts(now);
  const [hour, minute] = parsed.split(':').map(Number);
  const target = Date.UTC(+today.year, +today.month - 1, +today.day, hour, minute);
  let candidate = target;
  for (let attempt = 0; attempt < 3; attempt++) {
    const local = parts(new Date(candidate));
    const wallTime = Date.UTC(
      +local.year,
      +local.month - 1,
      +local.day,
      +local.hour,
      +local.minute,
    );
    if (wallTime === target) return new Date(candidate);
    candidate += target - wallTime;
  }
  return null;
}

export function activeMapFilterCount(filters: MapFilterValues): number {
  return (
    Number(filters.regular) +
    Number(filters.beerId !== null) +
    Number(filters.time !== 'now') +
    Number(filters.budget !== null)
  );
}
