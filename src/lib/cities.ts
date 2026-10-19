export type CityId = 'oslo' | 'gothenburg' | 'copenhagen' | 'alesund';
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
  return CITY_IDS.map((id) => CITIES[id]).find((city) => withinCity(point, city.id));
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
