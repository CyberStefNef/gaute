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
/** Layout size in card units; the shared PNG is `scale` times larger, 1080 × 1920. */
export const CARD_SIZE = { width: 270, height: 480, scale: 4 } as const;

/**
 * Positions and type sizes in card units, shared by the native card and the
 * web canvas so both images match. Every line has a fixed height, so the
 * fullest card (two-line heading, two-line record, six lines) still fits above
 * the stats: 60 + 2·30 + 8 + (8 + 2·16) + 16 + 6·32 = 376 ≤ 386. A toast sits
 * just above the stats in the room of two lines: 312 + 2·22 + 12 = 368 ≤ 386.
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
  toast: { size: 18, line: 22, lines: 2, after: 12 },
  stats: {
    top: 386,
    gap: 12,
    value: { size: 18, line: 24 },
    label: { size: 12, line: 16 },
  },
  footer: { top: 444, size: 12, line: 16 },
} as const;
