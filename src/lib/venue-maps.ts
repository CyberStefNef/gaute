import { cityForVenue } from './cities';
import type { Venue } from './domain';

type MapsVenue = Venue & { googleMapsUrl?: string; googlePlaceId?: string };
const GOOGLE_DOMAINS = new Set([
  'google.com',
  'google.no',
  'google.se',
  'google.dk',
  'google.co.uk',
  'google.de',
  'google.fr',
]);
const PRIVATE_PARAMETER =
  /^(?:key|api[_-]?key|x-goog-api-key|access_token|id_token|token|auth|authuser|sid|session|email|mid)$/i;
const COORDINATES = /^(?:loc:)?\s*-?\d+(?:\.\d+)?\s*,\s*-?\d+(?:\.\d+)?\s*$/i;

function text(value: string) {
  return value
    .replace(/[\u0000-\u001f\u007f]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function placeId(venue: MapsVenue) {
  const id = venue.googlePlaceId?.trim();
  // Google IDs have several prefixes and variable lengths. Do not assume ChIJ.
  return id && /^[A-Za-z0-9_-]{8,}$/.test(id) && id.length < 1800 ? id : undefined;
}

function identity(venue: MapsVenue): string {
  const name = text(venue.name),
    address = text(venue.address);
  const city = cityForVenue(venue);
  if (name || address)
    return [name, address, city.localName, city.country].filter(Boolean).join(', ');
  if (
    venue.latitude != null &&
    venue.longitude != null &&
    Number.isFinite(venue.latitude) &&
    Number.isFinite(venue.longitude) &&
    Math.abs(venue.latitude) <= 90 &&
    Math.abs(venue.longitude) <= 180
  )
    return `${venue.latitude},${venue.longitude}`;
  return `${city.localName}, ${city.country}`;
}

function listingUrl(value?: string): string | undefined {
  if (!value || /[\u0000-\u001f\u007f<>]/.test(value)) return undefined;
  try {
    const url = new URL(value);
    if (
      url.protocol !== 'https:' ||
      url.username ||
      url.password ||
      url.port ||
      url.href.length > 2048
    )
      return undefined;
    for (const key of url.searchParams.keys()) if (PRIVATE_PARAMETER.test(key)) return undefined;
    if (
      /(?:^|[&#])(?:key|api[_-]?key|access_token|id_token|token|auth|authuser|sid|session|email)=/i.test(
        url.hash,
      )
    )
      return undefined;
    if (/\{\{|\}\}/.test(decodeURIComponent(url.pathname))) return undefined;
    if (url.hostname === 'maps.app.goo.gl')
      return /^\/[A-Za-z0-9_-]+\/?$/.test(url.pathname) ? url.toString() : undefined;
    if (url.hostname === 'goo.gl')
      return /^\/maps\/[A-Za-z0-9_-]+\/?$/.test(url.pathname) ? url.toString() : undefined;
    const host = url.hostname.replace(/^(?:www|maps)\./, '');
    if (!GOOGLE_DOMAINS.has(host)) return undefined;
    if (url.hostname.startsWith('maps.')) {
      if (url.pathname !== '/' && !url.pathname.startsWith('/maps')) return undefined;
    } else if (!/^\/maps(?:\/|$)/.test(url.pathname)) return undefined;
    // Embeds, custom/private maps, directions and viewport-only URLs are not
    // business listing links. Keep the user on the venue identity instead.
    if (
      /^\/maps\/(?:embed|d|dir|@)(?:\/|\?|$)/.test(url.pathname) ||
      url.pathname.startsWith('/maps/@')
    )
      return undefined;
    const query = url.searchParams.get('query') || url.searchParams.get('q');
    const hasListingId = !!(
      url.searchParams.get('query_place_id') ||
      url.searchParams.get('cid') ||
      url.searchParams.get('ftid')
    );
    if (query && COORDINATES.test(query) && !hasListingId) return undefined;
    if (!url.pathname.startsWith('/maps/place/') && !query && !hasListingId) return undefined;
    return url.toString();
  } catch {
    return undefined;
  }
}

// Official Maps URLs are cross-platform and do not require an API key:
// https://developers.google.com/maps/documentation/urls/get-started
export function venueGoogleMapsUrl(venue: MapsVenue): string {
  const query = identity(venue);
  const id = placeId(venue);
  const url = new URL('https://www.google.com/maps/search/');
  url.searchParams.set('api', '1');
  url.searchParams.set('query', query);
  if (id) {
    url.searchParams.set('query_place_id', id);
    if (url.href.length <= 2048) return url.toString();
    url.searchParams.delete('query_place_id');
  }
  const observed = listingUrl(venue.googleMapsUrl);
  return observed || url.toString();
}

// Search by business identity so Apple Maps can show its place card rather
// than an anonymous pin. This URL also works on iOS before unified Map URLs.
export function venueAppleMapsUrl(venue: Venue): string {
  const url = new URL('https://maps.apple.com/');
  url.searchParams.set('q', identity(venue));
  return url.toString();
}

export function venueMapsUrl(venue: Venue, platform: 'apple' | 'android' | 'web'): string {
  if (platform === 'apple') return venueAppleMapsUrl(venue);
  if (platform === 'android') return 'geo:0,0?q=' + encodeURIComponent(identity(venue));
  return venueGoogleMapsUrl(venue);
}

export function venueWalkingDirectionsUrl(venue: MapsVenue): string {
  const url = new URL('https://www.google.com/maps/dir/');
  url.searchParams.set('api', '1');
  url.searchParams.set('destination', identity(venue));
  url.searchParams.set('travelmode', 'walking');
  const id = placeId(venue);
  if (id) {
    url.searchParams.set('destination_place_id', id);
    if (url.href.length > 2048) url.searchParams.delete('destination_place_id');
  }
  return url.toString();
}
