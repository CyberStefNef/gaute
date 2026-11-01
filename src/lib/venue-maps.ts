import { cityForVenue } from './cities';
import type { Venue } from './domain';

function text(value: string) {
  return value
    .replace(/[\u0000-\u001f\u007f]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function identity(venue: Venue): string {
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

// Official Maps URLs are cross-platform and do not require an API key:
// https://developers.google.com/maps/documentation/urls/get-started
export function venueGoogleMapsUrl(venue: Venue): string {
  const query = identity(venue);
  const url = new URL('https://www.google.com/maps/search/');
  url.searchParams.set('api', '1');
  url.searchParams.set('query', query);
  return url.toString();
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
