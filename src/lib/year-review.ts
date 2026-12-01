/** The year card appears from 1 November and stays until the end of January. */
export function reviewYear(now: number | Date): number | null {
  const date = new Date(now);
  if (date.getMonth() >= 10) return date.getFullYear();
  return date.getMonth() === 0 ? date.getFullYear() - 1 : null;
}

export type YearReview = {
  year: number;
  places: number;
  newPlaces: number;
  cities: string[];
  evenings: number;
  longestBars: { value: number; date: string } | null;
  longestTime: { minutes: number; date: string } | null;
  topBar: { name: string; nights: number } | null;
  topRoute: { names: string[]; nights: number } | null;
};

type Translate = (key: string, values?: Record<string, string | number>) => string;

/**
 * The year's highlights as sentences, shared by the screen and the image.
 * Exploration only: places, cities and evenings, never drinks or money.
 */
export function yearHighlights(
  review: YearReview,
  t: Translate,
  cityName: (id: string) => string | undefined,
  duration: (minutes: number) => string,
) {
  const cities = review.cities.map(cityName).filter((name): name is string => Boolean(name));
  return [
    review.topBar ? t('Most visited: %{v0}', { v0: review.topBar.name }) : null,
    review.topRoute ? t('Favourite route: %{v0}', { v0: review.topRoute.names.join(' → ') }) : null,
    review.longestBars && review.longestBars.value > 1
      ? t('Most bars in one evening: %{v0}', { v0: review.longestBars.value })
      : null,
    review.longestTime
      ? t('Longest evening: %{v0}', { v0: duration(review.longestTime.minutes) })
      : null,
    cities.length ? t('Cities: %{v0}', { v0: cities.join(' · ') }) : null,
  ].filter((line): line is string => Boolean(line));
}
