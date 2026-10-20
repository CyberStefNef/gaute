import type { RoutePlan } from './routes';

export const GPS_ROUTE_SHARING_ERROR =
  'Choose a start and destination on the map or by searching, then calculate a new route before sharing.';

// Swapping endpoints can move the GPS position to the destination. Reject the
// entire plan: changing its label or endpoint alone would leave GPS in both paths.
export function hasGpsRouteEndpoint(plan: Pick<RoutePlan, 'start' | 'end'>): boolean {
  return [plan?.start?.id, plan?.end?.id].some((id) => id === 'gps' || id === 'my-position');
}

export function assertShareableRoute(plan: Pick<RoutePlan, 'start' | 'end'>): void {
  if (hasGpsRouteEndpoint(plan)) throw new Error(GPS_ROUTE_SHARING_ERROR);
}
