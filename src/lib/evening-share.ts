import type { Venue } from './domain';
import { venueGoogleMapsUrl, venueIdentity } from './venue-maps';

/** Google Maps directions take an origin, a destination and up to eight waypoints. */
export const MAX_SHARED_STOPS = 10;

/**
 * A walking route through an evening's stops in Google Maps, which opens in the
 * app or browser on every platform. Places are named, never located from the
 * device. Returns null when no stop is in the catalogue.
 */
export function googleWalkingUrl(venues: readonly (Venue | undefined)[]): string | null {
  const stops = venues
    .filter((venue): venue is Venue => Boolean(venue))
    .filter((venue, index, all) => index === 0 || all[index - 1].id !== venue.id)
    .slice(0, MAX_SHARED_STOPS);
  if (!stops.length) return null;
  if (stops.length === 1) return venueGoogleMapsUrl(stops[0]);
  // https://developers.google.com/maps/documentation/urls/get-started#directions-action
  const url = new URL('https://www.google.com/maps/dir/');
  url.searchParams.set('api', '1');
  url.searchParams.set('travelmode', 'walking');
  url.searchParams.set('origin', venueIdentity(stops[0]));
  url.searchParams.set('destination', venueIdentity(stops[stops.length - 1]));
  if (stops.length > 2)
    url.searchParams.set('waypoints', stops.slice(1, -1).map(venueIdentity).join('|'));
  return url.toString();
}

/** A share-sheet message: one summary line and the numbered stops. */
export function eveningShareText(summary: string, stopNames: readonly string[]) {
  const shown = stopNames.slice(0, MAX_SHARED_STOPS);
  const lines = shown.map((name, index) => `${index + 1}. ${name.replace(/\s+/g, ' ').trim()}`);
  if (stopNames.length > shown.length) lines.push(`+${stopNames.length - shown.length}`);
  return [summary, ...lines].join('\n');
}

/** Everything a shared evening image shows: the person's own stops and stats. */
export type EveningCard = {
  heading: string;
  date: string;
  stops: string[];
  more: number;
  stats: { value: string; label: string }[];
  record?: string;
  footer: string;
};

/** The image fits six stops; longer evenings show the first five and a count. */
export const CARD_STOPS = 6;

export function eveningCard(
  input: Omit<EveningCard, 'stops' | 'more'> & { stops: readonly string[] },
): EveningCard {
  const names = input.stops.map((name) => name.replace(/\s+/g, ' ').trim());
  const fits = names.length <= CARD_STOPS;
  const stops = fits ? names : names.slice(0, CARD_STOPS - 1);
  return { ...input, stops, more: names.length - stops.length };
}

/** Brand colours for the image, identical in light and dark mode. */
export const CARD_COLORS = {
  background: '#6A0DAD',
  foreground: '#FFFFFF',
  muted: '#E3CCF3',
  accent: '#FFD700',
  accentForeground: '#6A0DAD',
} as const;
/** Layout size in card units; the shared PNG is `scale` times larger, 1080 × 1920. */
export const CARD_SIZE = { width: 270, height: 480, scale: 4 } as const;

/**
 * Positions and type sizes in card units, shared by the native card and the
 * web canvas so both images match. Every line has a fixed height, so the
 * fullest card (two-line heading, two-line record, six stops) still fits above
 * the stats: 60 + 2·30 + 8 + (8 + 2·16) + 16 + 6·32 = 376 ≤ 386.
 */
export const CARD_LAYOUT = {
  pad: 20,
  brand: { size: 18, line: 22 },
  date: { size: 12, line: 16, top: 4 },
  heading: { top: 60, size: 24, line: 30, lines: 2, after: 8 },
  record: {
    size: 12,
    line: 16,
    lines: 2,
    padX: 12,
    padY: 4,
    radius: 12,
    after: 16,
  },
  stop: { row: 32, size: 14, line: 18, dot: 12, rail: 2, text: 24 },
  stats: {
    top: 386,
    gap: 12,
    value: { size: 18, line: 24 },
    label: { size: 12, line: 16 },
  },
  footer: { top: 444, size: 12, line: 16 },
} as const;
