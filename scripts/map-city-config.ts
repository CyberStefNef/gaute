import { validateCities, type City } from '../src/lib/cities';
import { bytesToHeader } from 'pmtiles';
import type { MapBounds } from '../src/lib/map-download-schema';

export function mapCities(value: unknown): City[] {
  const cities = Array.isArray(value)
    ? value
    : value && typeof value === 'object' && 'cities' in value
      ? value.cities
      : undefined;
  if (cities === undefined) throw new Error('Map preparation requires published city metadata.');
  return validateCities(cities);
}

export function mapArchiveBounds(bytes: Uint8Array, expected: readonly number[]): MapBounds {
  if (
    bytes.length < 127 ||
    new TextDecoder().decode(bytes.subarray(0, 7)) !== 'PMTiles' ||
    bytes[7] !== 3
  )
    throw new Error('Map preparation requires a PMTiles v3 archive.');
  const header = bytesToHeader(Uint8Array.from(bytes.subarray(0, 127)).buffer);
  const bounds: MapBounds = [header.minLon, header.minLat, header.maxLon, header.maxLat];
  // The extraction tool stores geographic bounds as E7 integers.
  const tolerance = 0.000001;
  if (
    bounds[0] > expected[0] + tolerance ||
    bounds[1] > expected[1] + tolerance ||
    bounds[2] < expected[2] - tolerance ||
    bounds[3] < expected[3] - tolerance
  )
    throw new Error(
      'Prepared map archive does not cover the published city bounds. Use a new map version.',
    );
  return bounds;
}
