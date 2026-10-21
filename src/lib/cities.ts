export type CityId = 'oslo' | 'gothenburg' | 'copenhagen' | 'alesund' | 'lund' | 'malmo';
export type Currency = 'NOK' | 'SEK' | 'DKK';
export type City = {
  id: CityId;
  name: string;
  localName: string;
  aliases?: string[];
  country: string;
  countryCode: string;
  currency: Currency;
  timeZone: string;
  center: { latitude: number; longitude: number };
  bounds: [number, number, number, number];
};
export const CITIES: Record<CityId, City> = {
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
    aliases: ['Malmo', 'Malmoe'],
    country: 'Sweden',
    countryCode: 'SE',
    currency: 'SEK',
    timeZone: 'Europe/Stockholm',
    center: { latitude: 55.605, longitude: 13.0038 },
    bounds: [12.85, 55.49, 13.18, 55.65],
  },
};
export const CITY_IDS = Object.keys(CITIES) as CityId[];
export function isCityId(value: unknown): value is CityId {
  return typeof value === 'string' && Object.hasOwn(CITIES, value);
}
export function isCurrency(value: unknown): value is Currency {
  return value === 'NOK' || value === 'SEK' || value === 'DKK';
}
export function cityForVenue(venue: { id: string; city?: CityId }): City {
  if (isCityId(venue.city)) return CITIES[venue.city];
  return CITIES[CITY_IDS.find((id) => venue.id.startsWith(`${id}-`)) || 'oslo'];
}
export function withinCity(point: { latitude: number; longitude: number }, city: CityId): boolean {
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
