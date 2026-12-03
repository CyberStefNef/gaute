/** Where Gaute starts the night: at a bar near the person, near the centre, or anywhere cheap. */
export type RouteGuideStart = 'me' | 'centre' | 'any';
export type RouteGuideAnswers = { start: RouteGuideStart; stops: number; km: number };

export const ROUTE_GUIDE_KEY = 'routeGuide';
export const ROUTE_GUIDE_STARTS: RouteGuideStart[] = ['me', 'centre', 'any'];
export const ROUTE_GUIDE_START_LABELS: Record<RouteGuideStart, string> = {
  me: 'Near me',
  centre: 'City centre',
  any: 'Anywhere',
};
export const ROUTE_GUIDE_STOPS = [2, 3, 4, 5];
export const ROUTE_GUIDE_KM = [1, 2, 4];
/** The step after the last question, where the answers sit above the route. */
export const ROUTE_GUIDE_DONE = 3;

/** Reads last time's answers. Anything the questions could not have produced asks again. */
export function routeGuideAnswers(saved: unknown): RouteGuideAnswers | undefined {
  if (!saved || typeof saved !== 'object') return;
  const { start, stops, km } = saved as Record<string, unknown>;
  if (
    ROUTE_GUIDE_STARTS.includes(start as RouteGuideStart) &&
    ROUTE_GUIDE_STOPS.includes(stops as number) &&
    ROUTE_GUIDE_KM.includes(km as number)
  )
    return { start: start as RouteGuideStart, stops: stops as number, km: km as number };
}
