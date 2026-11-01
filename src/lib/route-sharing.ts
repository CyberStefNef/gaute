import { parseInvite, isViewToken } from './shared-protocol';
import { cityForRoutePlace, type RoutePlan } from './routes';
import { isCanonicalCityId, isCurrency, withinCity } from './cities';
import { validPriceEstimate } from './price-estimates';
import { validVenueAccess } from './venue-access';
import { validUndatedPrice, validVolumeEstimate } from './serving-evidence';

// Construct links from the public invite only. Member/admin credentials are
// deliberately dropped even if a caller passes a URL containing extra fields.
export function savedRouteInvite(invite: string, routeId: string): string {
  if (!/^[A-Za-z0-9_-]{1,100}$/.test(routeId)) throw new Error('Invalid saved route.');
  const { baseUrl, token } = parseInvite(invite);
  return (
    baseUrl +
    '/join#' +
    new URLSearchParams({ [isViewToken(token) ? 'view' : 'session']: token, route: routeId })
  );
}
export function isRoutePlan(
  value: unknown,
  { requireCoverage = true }: { requireCoverage?: boolean } = {},
): value is RoutePlan {
  if (!value || typeof value !== 'object') return false;
  const p = value as RoutePlan;
  if (
    p.minSpacingMeters !== undefined &&
    (!Number.isFinite(p.minSpacingMeters) || p.minSpacingMeters < 0 || p.minSpacingMeters > 2000)
  )
    return false;
  if (p.mode !== undefined && p.mode !== 'spread' && p.mode !== 'cheapest') return false;
  if (p.exactHalf !== undefined && typeof p.exactHalf !== 'boolean') return false;
  if (
    p.excludedVenueIds !== undefined &&
    (!Array.isArray(p.excludedVenueIds) ||
      !p.excludedVenueIds.every((id) => typeof id === 'string'))
  )
    return false;
  if (p.start?.city !== undefined && p.end?.city !== undefined && p.start.city !== p.end.city)
    return false;
  const city = p.start && cityForRoutePlace(p.start);
  if (requireCoverage && !city) return false;
  // Shared routes retain their recorded geography even before city metadata is
  // downloaded or after that city leaves current coverage. They remain safe to
  // read; planning actions can separately require active published coverage.
  const point = (value: { latitude: number; longitude: number }) =>
    Number.isFinite(value.latitude) &&
    Math.abs(value.latitude) <= 90 &&
    Number.isFinite(value.longitude) &&
    Math.abs(value.longitude) <= 180 &&
    (!requireCoverage || (!!city && withinCity(value, city.id)));
  const place = (v: unknown) => {
    if (!v || typeof v !== 'object') return false;
    const x = v as RoutePlan['start'];
    return (
      typeof x.id === 'string' &&
      typeof x.name === 'string' &&
      (x.city === undefined ||
        (isCanonicalCityId(x.city) && (!requireCoverage || x.city === city?.id))) &&
      point(x)
    );
  };
  const walk = (v: unknown) => {
    if (!v || typeof v !== 'object') return false;
    const x = v as RoutePlan['walk'];
    return (
      Number.isFinite(x.distance) &&
      x.distance >= 0 &&
      Number.isFinite(x.duration) &&
      x.duration >= 0 &&
      Array.isArray(x.coordinates) &&
      x.coordinates.length >= 2 &&
      x.coordinates.length <= 15000 &&
      x.coordinates.every(
        (c) => Array.isArray(c) && c.length >= 2 && point({ longitude: c[0], latitude: c[1] }),
      )
    );
  };
  return (
    place(p.start) &&
    place(p.end) &&
    walk(p.walk) &&
    walk(p.direct) &&
    Array.isArray(p.stops) &&
    p.stops.length <= 5 &&
    p.stops.every(
      (s) =>
        s?.venue &&
        typeof s.venue.id === 'string' &&
        typeof s.venue.name === 'string' &&
        typeof s.venue.address === 'string' &&
        validVenueAccess(s.venue.access) &&
        Number.isFinite(s.venue.latitude) &&
        Number.isFinite(s.venue.longitude) &&
        point({ latitude: s.venue.latitude!, longitude: s.venue.longitude! }) &&
        s.offer &&
        typeof s.offer.id === 'string' &&
        typeof s.offer.beer === 'string' &&
        typeof s.offer.condition === 'string' &&
        (s.offer.currency === undefined || isCurrency(s.offer.currency)) &&
        Number.isFinite(s.offer.price) &&
        s.offer.price > 0 &&
        validPriceEstimate(s.offer.priceEstimate, s.offer.price) &&
        validVolumeEstimate(s.offer.volumeEstimate) &&
        validUndatedPrice(s.offer) &&
        Number.isFinite(s.offer.ml) &&
        s.offer.ml > 0,
    ) &&
    Number.isInteger(p.requestedStops) &&
    p.requestedStops >= 1 &&
    p.requestedStops <= 5 &&
    Number.isFinite(p.maxExtraSeconds) &&
    p.maxExtraSeconds >= 0
  );
}
