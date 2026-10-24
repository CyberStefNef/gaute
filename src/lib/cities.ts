// Server metadata defines the supported destinations; IDs are stable URL slugs.
export type CityId = string;
export const CATALOGUE_CURRENCIES = ['NOK', 'SEK', 'DKK', 'EUR'] as const;
export type Currency = (typeof CATALOGUE_CURRENCIES)[number];
export type City = {
  id: CityId;
  name: string;
  localName: string;
  aliases?: string[];
  country: string;
  countryCode: string;
  currency: Currency;
  timeZone: string;
  municipalityCode?: string;
  center: { latitude: number; longitude: number };
  bounds: [number, number, number, number];
};
// These destinations only bootstrap fresh/offline installs and old catalogue files.
// Publishing a catalogue with city metadata replaces this fallback at runtime.
export const BOOTSTRAP_CITIES: Readonly<Record<CityId, City>> = {
  oslo: {
    id: 'oslo',
    name: 'Oslo',
    localName: 'Oslo',
    country: 'Norway',
    countryCode: 'NO',
    currency: 'NOK',
    timeZone: 'Europe/Oslo',
    center: { latitude: 59.908, longitude: 10.741 },
    bounds: [10.58, 59.8, 10.98, 60.04],
  },
  gothenburg: {
    id: 'gothenburg',
    name: 'Gothenburg',
    localName: 'Göteborg',
    municipalityCode: '1480',
    country: 'Sweden',
    countryCode: 'SE',
    currency: 'SEK',
    timeZone: 'Europe/Stockholm',
    center: { latitude: 57.699, longitude: 11.963 },
    bounds: [11.23, 57.499, 12.242, 57.867],
  },
  copenhagen: {
    id: 'copenhagen',
    name: 'Copenhagen',
    localName: 'København',
    aliases: ['Kopenhagen'],
    country: 'Denmark',
    countryCode: 'DK',
    currency: 'DKK',
    timeZone: 'Europe/Copenhagen',
    center: { latitude: 55.681, longitude: 12.56 },
    bounds: [12.4, 55.55, 12.73, 55.8],
  },
  alesund: {
    id: 'alesund',
    name: 'Ålesund',
    localName: 'Ålesund',
    aliases: ['Aalesund', 'Alesund'],
    country: 'Norway',
    countryCode: 'NO',
    currency: 'NOK',
    timeZone: 'Europe/Oslo',
    center: { latitude: 62.472, longitude: 6.155 },
    // Greater Ålesund: urban islands, Sula/Giske/Vigra, and east through Skodje/Sjøholt.
    bounds: [5.94, 62.4, 6.92, 62.6],
  },
  lund: {
    id: 'lund',
    name: 'Lund',
    localName: 'Lund',
    municipalityCode: '1281',
    country: 'Sweden',
    countryCode: 'SE',
    currency: 'SEK',
    timeZone: 'Europe/Stockholm',
    center: { latitude: 55.7047, longitude: 13.191 },
    // Municipal coverage includes Dalby, Genarp, Veberöd and Södra Sandby.
    bounds: [13.08, 55.53, 13.67, 55.87],
  },
  malmo: {
    id: 'malmo',
    name: 'Malmö',
    localName: 'Malmö',
    municipalityCode: '1280',
    aliases: ['Malmo', 'Malmoe'],
    country: 'Sweden',
    countryCode: 'SE',
    currency: 'SEK',
    timeZone: 'Europe/Stockholm',
    center: { latitude: 55.605, longitude: 13.0038 },
    bounds: [12.85, 55.49, 13.18, 55.65],
  },
};
const citySlug = /^[a-z][a-z0-9]*(?:-[a-z0-9]+)*$/;
const mapLatitudeLimit = 85.051129;
const reservedCityIds = new Set(['overview', 'resources', 'constructor', 'prototype']);
export function isCanonicalCityId(value: unknown): value is CityId {
  return (
    typeof value === 'string' &&
    value.length <= 64 &&
    citySlug.test(value) &&
    !reservedCityIds.has(value)
  );
}
const validTimeZones = new Set<string>();
function validLabel(value: unknown): value is string {
  return typeof value === 'string' && !!value.trim() && value.length <= 160;
}
function validTimeZone(value: unknown): value is string {
  if (typeof value !== 'string' || !value || value.length > 100) return false;
  if (validTimeZones.has(value)) return true;
  try {
    new Intl.DateTimeFormat('en', { timeZone: value }).format(0);
    validTimeZones.add(value);
    return true;
  } catch {
    return false;
  }
}
/** Pure packet validation: never changes the destinations used by the running app. */
export function validateCities(value: unknown): City[] {
  const cities = value === undefined ? Object.values(BOOTSTRAP_CITIES) : value;
  if (!Array.isArray(cities) || !cities.length) throw new Error('Invalid catalogue cities');
  const ids = new Set<string>();
  return cities.map((city: City) => {
    if (
      !city ||
      typeof city !== 'object' ||
      Array.isArray(city) ||
      !isCanonicalCityId(city.id) ||
      ids.has(city.id) ||
      !validLabel(city.name) ||
      !validLabel(city.localName) ||
      !validLabel(city.country) ||
      typeof city.countryCode !== 'string' ||
      !/^[A-Z]{2}$/.test(city.countryCode) ||
      !isCurrency(city.currency) ||
      !validTimeZone(city.timeZone) ||
      (city.municipalityCode !== undefined &&
        (city.countryCode !== 'SE' ||
          typeof city.municipalityCode !== 'string' ||
          !/^\d{4}$/.test(city.municipalityCode))) ||
      (city.aliases !== undefined &&
        (!Array.isArray(city.aliases) || !city.aliases.every(validLabel))) ||
      !city.center ||
      typeof city.center !== 'object' ||
      !Number.isFinite(city.center.latitude) ||
      !Number.isFinite(city.center.longitude) ||
      !Array.isArray(city.bounds) ||
      city.bounds.length !== 4 ||
      !city.bounds.every(Number.isFinite)
    )
      throw new Error('Invalid catalogue cities');
    const [west, south, east, north] = city.bounds;
    if (
      west < -180 ||
      east > 180 ||
      south < -mapLatitudeLimit ||
      north > mapLatitudeLimit ||
      west >= east ||
      south >= north ||
      city.center.latitude < south ||
      city.center.latitude > north ||
      city.center.longitude < west ||
      city.center.longitude > east
    )
      throw new Error('Invalid catalogue cities');
    ids.add(city.id);
    return {
      id: city.id,
      name: city.name,
      localName: city.localName,
      ...(city.aliases ? { aliases: [...city.aliases] } : {}),
      country: city.country,
      countryCode: city.countryCode,
      currency: city.currency,
      timeZone: city.timeZone,
      ...(city.municipalityCode ? { municipalityCode: city.municipalityCode } : {}),
      center: { ...city.center },
      bounds: [...city.bounds],
    };
  });
}
export let CITIES: Record<CityId, City> = Object.fromEntries(
  validateCities(undefined).map((city) => [city.id, city]),
);
export let CITY_IDS = Object.keys(CITIES);
let activeCityIds = new Set(CITY_IDS);
let revision = 0;
let installedCities = JSON.stringify(Object.values(CITIES));
const listeners = new Set<() => void>();
export const getCitiesRevision = () => revision;
export function subscribeCities(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}
/** Install only after validating the complete catalogue and saving its metadata. */
export function installCatalogueCities(catalogue: { cities?: City[] }): void {
  const cities = validateCities(catalogue.cities);
  const encoded = JSON.stringify(cities);
  if (encoded === installedCities) return;
  // Keep prior lookup definitions while React hands the old venue data over to
  // the new packet. Only CITY_IDS remains selectable/visible as active coverage.
  CITIES = { ...CITIES, ...Object.fromEntries(cities.map((city) => [city.id, city])) };
  CITY_IDS = cities.map((city) => city.id);
  activeCityIds = new Set(CITY_IDS);
  installedCities = encoded;
  revision++;
  for (const listener of listeners) listener();
}
export function isCityId(value: unknown): value is CityId {
  return typeof value === 'string' && activeCityIds.has(value);
}
export function isCurrency(value: unknown): value is Currency {
  return CATALOGUE_CURRENCIES.some((currency) => currency === value);
}
/** Saved/shared records may arrive before their catalogue city metadata. */
export function findCityForVenue(
  venue: { id: string; city?: CityId },
  registry: Readonly<Record<CityId, City>> = CITIES,
): City | undefined {
  if (venue.city !== undefined)
    return typeof venue.city === 'string' && Object.hasOwn(registry, venue.city)
      ? registry[venue.city]
      : undefined;
  const inferred = Object.keys(registry)
    .sort((a, b) => b.length - a.length)
    .find((id) => venue.id.startsWith(`${id}-`));
  if (inferred) return registry[inferred];
  // Original Oslo records predate explicit city IDs and retain unprefixed IDs.
  return Object.hasOwn(registry, 'oslo') ? registry.oslo : undefined;
}
export function cityForVenue(
  venue: { id: string; city?: CityId },
  registry: Readonly<Record<CityId, City>> = CITIES,
): City {
  const city = findCityForVenue(venue, registry);
  if (!city) throw new Error('Invalid catalogue venue city');
  return city;
}
/** An unknown destination cannot establish the currency of a saved amount. */
export function plannedCurrency(beer: {
  currency?: Currency;
  venueId: string;
  city?: CityId;
}): Currency | undefined {
  return isCurrency(beer.currency)
    ? beer.currency
    : findCityForVenue({ id: beer.venueId, city: beer.city })?.currency;
}
export function withinCity(point: { latitude: number; longitude: number }, city: CityId): boolean {
  if (!Object.hasOwn(CITIES, city)) return false;
  const [west, south, east, north] = CITIES[city].bounds;
  return (
    Number.isFinite(point.latitude) &&
    Number.isFinite(point.longitude) &&
    point.latitude >= south &&
    point.latitude <= north &&
    point.longitude >= west &&
    point.longitude <= east
  );
}
export function cityAtPosition(point: { latitude: number; longitude: number }): City | undefined {
  const longitudeScale = Math.cos((point.latitude * Math.PI) / 180);
  const distance = (city: City) =>
    (city.center.latitude - point.latitude) ** 2 +
    ((city.center.longitude - point.longitude) * longitudeScale) ** 2;
  // Neighbouring municipal rectangles overlap; prefer the nearest city centre.
  return CITY_IDS.map((id) => CITIES[id])
    .filter((city) => withinCity(point, city.id))
    .sort((a, b) => distance(a) - distance(b))[0];
}
export function beerCurrency(beer: {
  currency?: Currency;
  venueId: string;
  city?: CityId;
}): Currency {
  return isCurrency(beer.currency)
    ? beer.currency
    : cityForVenue({ id: beer.venueId, city: beer.city }).currency;
}
export function currencyTotals(
  beers: { price: number; venueId: string; currency?: Currency; city?: CityId }[],
): { currency: Currency; total: number }[] {
  const totals = new Map<Currency, number>();
  for (const beer of beers) {
    const currency = beerCurrency(beer);
    totals.set(currency, (totals.get(currency) || 0) + beer.price);
  }
  return [...totals].map(([currency, total]) => ({ currency, total }));
}
