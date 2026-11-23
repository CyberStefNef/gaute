/**
 * Everything a shared image shows: a heading, an optional record, a list of
 * lines (an evening's stops, joined like a route, or plain highlights) and
 * up to three stats. The same card serves an evening and a year.
 */
export type ShareCard = {
  heading: string;
  date: string;
  lines: string[];
  more: number;
  /** Lines are consecutive stops, drawn joined like a route. */
  connected: boolean;
  stats: { value: string; label: string }[];
  record?: string;
  /** A toast signing off the card, e.g. "Prost! 🇩🇪". */
  toast?: string;
  footer: string;
};

/** The image fits six lines; longer lists show the first five and a count. */
export const CARD_LINES = 6;
/** A toast takes the room of two lines. */
export const CARD_LINES_WITH_TOAST = 4;

export function shareCard(
  input: Omit<ShareCard, 'lines' | 'more'> & { lines: readonly string[] },
): ShareCard {
  const max = input.toast ? CARD_LINES_WITH_TOAST : CARD_LINES;
  const lines = input.lines.map((line) => line.replace(/\s+/g, ' ').trim());
  const shown = lines.length <= max ? lines : lines.slice(0, max - 1);
  return { ...input, lines: shown, more: lines.length - shown.length };
}

/** Brand colours for the image, identical in light and dark mode. */
export const CARD_COLORS = {
  background: '#6A0DAD',
  foreground: '#FFFFFF',
  muted: '#E3CCF3',
  accent: '#FFD700',
  accentForeground: '#6A0DAD',
} as const;
/** Layout size in points; the shared PNG is 1080 × 1920. */
export const CARD_SIZE = { width: 270, height: 480, scale: 4 } as const;
