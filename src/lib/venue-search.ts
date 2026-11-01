import { finishSteps, runSteps, sortSteps } from './cooperative-work';
import { offerBeerId } from './beers';
import { eligibleOffers, distanceKm, perHalf, type Offer, type Venue } from './domain';
import { CITIES, CITY_IDS, cityForVenue, type CityId } from './cities';
import { offerForDisplay } from './price-display';
import { visibleVenue } from './venue-access';
import { approximatePosition, type Position } from './location-accuracy';
import { compareText } from './sort-text';

export function searchText(value: string) {
  return value
    .toLocaleLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/ø/g, 'o')
    .replace(/æ/g, 'ae')
    .replace(/ae/g, 'a')
    .replace(/oe/g, 'o')
    .replace(/[:’']/g, '')
    .replace(/[^\p{L}\p{N}]+/gu, ' ')
    .trim();
}

export function matchesSearch(value: string, query: string) {
  const text = searchText(value);
  return searchText(query)
    .split(' ')
    .every(
      (word) =>
        text.includes(word) ||
        (word.length >= 4 && new RegExp('(?:^| )' + [...word].join(' ?') + '(?: |$)').test(text)),
    );
}
export function venueSearchText(venue: Venue): string {
  const city = cityForVenue(venue);
  return `${venue.name} ${(venue.aliases || []).join(' ')} ${venue.address} ${city.name} ${city.localName} ${city.country} ${(city.aliases || []).join(' ')}`;
}

export type VenueResult = {
  venue: Venue;
  offer?: Offer;
  displayOffer?: Offer;
  distance?: number;
  distanceApproximate?: boolean;
};

export function searchClusterVenues(
  venues: Venue[],
  results: VenueResult[],
  query: string,
  offers: ReadonlyMap<string, Offer | undefined>,
): Venue[] {
  if (!venues.length) return [];
  const matchingIds = new Set(results.map((result) => result.venue.id));
  const hasQuery = !!query.trim();
  return venues
    .filter(
      (venue) =>
        matchingIds.has(venue.id) && (!hasQuery || matchesSearch(venueSearchText(venue), query)),
    )
    .sort((a, b) => {
      const aOffer = offers.get(a.id),
        bOffer = offers.get(b.id);
      return (
        (aOffer ? perHalf(aOffer) : Infinity) - (bOffer ? perHalf(bOffer) : Infinity) ||
        compareText(a.name, b.name)
      );
    });
}

export type VenueSearchOptions = {
  query: string;
  date: Date | null;
  regular?: boolean;
  exact?: boolean;
  beerId?: string | null;
  max?: number;
  position?: Position;
  sort?: 'price' | 'nearby';
  preferredCity?: CityId;
  priceAmount?: (amount: number, currency: string) => number;
  showRestrictedVenues?: boolean;
};

/** @internal Synchronous adapter for deterministic projection tests. */
export function searchVenues(venues: Venue[], options: VenueSearchOptions): VenueResult[] {
  return finishSteps(searchSteps(venues, options));
}
export function searchVenuesInBackground(
  venues: Venue[],
  options: VenueSearchOptions,
  signal: AbortSignal,
) {
  return runSteps(searchSteps(venues, options), signal);
}
function* searchSteps(
  venues: Venue[],
  options: VenueSearchOptions,
): Generator<void, VenueResult[]> {
  const { query, date, regular, exact, beerId, max = Infinity, position, sort } = options;
  const hasQuery = !!query.trim();
  const cityQuery = hasQuery
    ? CITY_IDS.find((id) =>
        [CITIES[id].name, CITIES[id].localName, ...(CITIES[id].aliases ?? [])].some(
          (name) => searchText(name) === searchText(query),
        ),
      )
    : undefined;
  const project = (venue: Venue): VenueResult[] => {
    if (!visibleVenue(venue, options.showRestrictedVenues)) return [];
    // A destination by itself selects that city, even when another city's
    // street address mentions it (for example Copenhagen's Oslo Plads).
    if (cityQuery && cityForVenue(venue).id !== cityQuery) return [];
    const text = hasQuery ? venueSearchText(venue) : '';
    const named = !hasQuery || matchesSearch(text, query);
    const offer = (date ? eligibleOffers(venue, date, regular) : [])
      .filter(
        (o) =>
          (!beerId || offerBeerId(o) === beerId) &&
          (!exact || (o.ml === 500 && !o.volumeEstimate && !o.priceEstimate)) &&
          (options.priceAmount
            ? options.priceAmount(perHalf(o), o.currency || cityForVenue(venue).currency)
            : perHalf(o)) <= max,
      )
      .filter((o) => named || matchesSearch(`${text} ${o.beer} ${o.menuBeer || ''}`, query))
      .sort((a, b) => perHalf(a) - perHalf(b) || a.price - b.price)[0];
    // Every matching place remains discoverable, including an empty search or
    // nearby browse. A missing/filtered price never removes the venue itself.
    // A specific beer selection must not show a different beer or an unknown
    // tap as a match. Unfiltered browsing still retains discoverable places.
    if (beerId ? !offer : !offer && !named) return [];
    const distance =
      position && venue.latitude != null && venue.longitude != null
        ? distanceKm(position, { latitude: venue.latitude, longitude: venue.longitude })
        : undefined;
    return [
      {
        venue,
        offer,
        displayOffer: offer || offerForDisplay(venue, date),
        distance,
        ...(position && approximatePosition(position) ? { distanceApproximate: true } : {}),
      },
    ];
  };
  const results: VenueResult[] = [];
  for (const venue of venues) {
    results.push(...project(venue));
    yield;
  }
  return yield* sortSteps(results, (a, b) => {
    if (sort === 'nearby') {
      const distance = (a.distance ?? Infinity) - (b.distance ?? Infinity);
      if (distance) return distance;
    }
    // Keep local price comparisons together; kroner from different countries
    // are different currencies, with no exchange-rate conversion implied.
    const aCity = cityForVenue(a.venue),
      bCity = cityForVenue(b.venue);
    if (aCity.id !== bCity.id) {
      if (aCity.id === options.preferredCity) return -1;
      if (bCity.id === options.preferredCity) return 1;
      return compareText(aCity.name, bCity.name);
    }
    if (!!a.offer !== !!b.offer) return a.offer ? -1 : 1;
    return (
      (a.offer && b.offer ? perHalf(a.offer) - perHalf(b.offer) : 0) ||
      compareText(a.venue.name, b.venue.name)
    );
  });
}
