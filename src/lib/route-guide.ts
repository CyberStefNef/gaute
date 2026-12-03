/**
 * Where the night starts: from the last stop already on Tonight, at a bar near
 * the person, near the city centre, or wherever beer is cheapest.
 */
export type RouteGuideStart = 'last' | 'me' | 'centre' | 'any';
/** The one thing Gaute asks. People know what kind of night it is, not its numbers. */
export type RouteGuideKind = 'one' | 'few' | 'big';
export type RouteGuideStep = 'kind' | 'start' | 'done';

export const ROUTE_GUIDE_STARTS: RouteGuideStart[] = ['last', 'me', 'centre', 'any'];
export const ROUTE_GUIDE_START_LABELS: Record<Exclude<RouteGuideStart, 'last'>, string> = {
  me: 'Near me',
  centre: 'City centre',
  any: 'Anywhere',
};
/** What a kind of night means to the planner; one beer needs no route at all. */
export const ROUTE_GUIDE_NIGHTS: Record<
  Exclude<RouteGuideKind, 'one'>,
  { stops: number; km: number }
> = {
  few: { stops: 3, km: 1.5 },
  big: { stops: 5, km: 3 },
};

/** The kinds on offer and their wording, at the start of a night or once it has stops. */
export function routeGuideKinds(continuing: boolean): { kind: RouteGuideKind; label: string }[] {
  return continuing
    ? [
        { kind: 'one', label: 'One more bar' },
        { kind: 'few', label: 'A few more bars' },
      ]
    : [
        { kind: 'one', label: 'One beer' },
        { kind: 'few', label: 'A few bars' },
        { kind: 'big', label: 'Big night' },
      ];
}

/** A walk clearly shorter than the one on screen, for "that is too far". */
export function shorterWalkKm(meters: number) {
  return Math.max(0.3, Math.round(meters * 0.6) / 1000);
}
