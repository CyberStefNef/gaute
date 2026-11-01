import type { RoutePlan, RouteStop } from '../src/lib/routes';

export function routeFixture(stops: RouteStop[] = []): RoutePlan {
  const start = { id: 'start', name: 'Start', latitude: 59.91, longitude: 10.75 };
  const end = { id: 'end', name: 'End', latitude: 59.92, longitude: 10.76 };
  const walk = {
    coordinates: [
      [10.75, 59.91],
      [10.76, 59.92],
    ] as [number, number][],
    distance: 1000,
    duration: 600,
  };
  return {
    start,
    end,
    stops,
    walk,
    direct: walk,
    considered: stops.length,
    requestedStops: Math.max(1, stops.length),
    maxExtraSeconds: 300,
  };
}
