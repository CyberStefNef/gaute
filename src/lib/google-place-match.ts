export type PlaceCandidate = {
  id: string;
  name: string;
  latitude: number;
  longitude: number;
};
export type PlaceTarget = { name: string; latitude: number; longitude: number };

const WORDS_TO_IGNORE = new Set(['bar', 'pub', 'the', 'restaurant', 'restaurang', 'cafe', 'kafe']);
const words = (value: string) =>
  value
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .toLocaleLowerCase('en')
    .replace(/ø/g, 'o')
    .replace(/æ/g, 'ae')
    .split(/[^a-z0-9]+/)
    .filter((word) => word && !WORDS_TO_IGNORE.has(word));

export function metresBetween(a: PlaceTarget | PlaceCandidate, b: PlaceTarget | PlaceCandidate) {
  const radians = Math.PI / 180,
    x = (b.longitude - a.longitude) * radians * Math.cos(((a.latitude + b.latitude) / 2) * radians),
    y = (b.latitude - a.latitude) * radians;
  return Math.hypot(x, y) * 6371000;
}

/** A wrong listing is worse than a search: both the name and the location must agree. */
export function matchPlace(target: PlaceTarget, candidates: PlaceCandidate[], maxMetres = 150) {
  const expected = words(target.name);
  if (!expected.length) return undefined;
  const matches = candidates.filter((candidate) => {
    const found = new Set(words(candidate.name));
    const shared = expected.filter((word) => found.has(word)).length;
    return (
      metresBetween(target, candidate) <= maxMetres &&
      shared / Math.min(expected.length, found.size || 1) >= 0.75 &&
      shared / Math.max(expected.length, found.size || 1) >= 0.5
    );
  });
  return new Set(matches.map((match) => match.id)).size === 1 ? matches[0] : undefined;
}
