import { validateCities, type City } from '../src/lib/cities';

export function mapCities(value: unknown): City[] {
  const cities = Array.isArray(value)
    ? value
    : value && typeof value === 'object' && 'cities' in value
      ? value.cities
      : undefined;
  if (cities === undefined) throw new Error('Map preparation requires published city metadata.');
  return validateCities(cities);
}
