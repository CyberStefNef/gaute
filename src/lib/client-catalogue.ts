import { canonicalBeerSteps } from './beers';
import { finishSteps, runSteps } from './cooperative-work';
import type { Catalogue, Venue } from './domain';
import { cityForVenue, isCurrency, validateCities } from './cities';
import { publicOffer } from './public-prices';
import { validPriceEstimate } from './price-estimates';
import { validVenueAccess } from './venue-access';
import { validVenueClassification } from './venue-classification';
import { validUndatedPrice, validUnsizedPrices, validVolumeEstimate } from './serving-evidence';
import { validAlcoholLicences } from './alcohol-licences';
import { validMunicipalAlcoholEvidence } from './municipal-alcohol-evidence';
import { validSwedishAlcoholLicences, validSwedishAlcoholReview } from './swedish-alcohol-licences';

// Research seeds belong to the server. A fresh install downloads the current
// catalogue; subsequent launches can immediately use the last saved response.
export const emptyCatalogue: Catalogue = { fetchedAt: '', source: '', venues: [] };

export function clientCatalogue(value: unknown): Catalogue {
  return finishSteps(catalogueSteps(value));
}
export function clientCatalogueInBackground(value: unknown, signal?: AbortSignal) {
  return runSteps(catalogueSteps(value), signal);
}
function* catalogueSteps(value: unknown): Generator<void, Catalogue> {
  if (!value || typeof value !== 'object') throw new Error('Invalid catalogue');
  const catalogue = value as Catalogue;
  if (
    typeof catalogue.fetchedAt !== 'string' ||
    !Number.isFinite(Date.parse(catalogue.fetchedAt)) ||
    typeof catalogue.source !== 'string' ||
    !Array.isArray(catalogue.venues)
  ) {
    throw new Error('Invalid catalogue');
  }
  if (
    catalogue.beerTypes != null &&
    (!Array.isArray(catalogue.beerTypes) ||
      !catalogue.beerTypes.every(
        (beer) =>
          beer &&
          typeof beer.id === 'string' &&
          !!beer.id &&
          typeof beer.name === 'string' &&
          !!beer.name &&
          Array.isArray(beer.aliases) &&
          beer.aliases.every((alias) => typeof alias === 'string'),
      ) ||
      new Set(catalogue.beerTypes.map((beer) => beer.id)).size !== catalogue.beerTypes.length)
  )
    throw new Error('Invalid beer catalogue');
  const cities = validateCities(catalogue.cities);
  const registry = Object.fromEntries(cities.map((city) => [city.id, city]));
  const ids = new Set<string>();
  const venues: Venue[] = [];
  for (const venue of catalogue.venues) {
    yield;
    if (
      !venue ||
      typeof venue.id !== 'string' ||
      !venue.id ||
      ids.has(venue.id) ||
      typeof venue.name !== 'string' ||
      !venue.name ||
      typeof venue.address !== 'string' ||
      !validAlcoholLicences(venue.alcoholLicences) ||
      !validMunicipalAlcoholEvidence(venue.municipalAlcoholEvidence) ||
      !validSwedishAlcoholLicences(venue.swedishAlcoholLicences) ||
      !validSwedishAlcoholReview(venue.swedishAlcoholReview) ||
      (!!venue.swedishAlcoholLicences?.length && !!venue.swedishAlcoholReview) ||
      !validVenueAccess(venue.access) ||
      !validVenueClassification(venue.venueClassification) ||
      !validUnsizedPrices(venue.unsizedPrices) ||
      venue.unsizedPrices?.some(
        (price) => price.currency !== undefined && !isCurrency(price.currency),
      ) ||
      (venue.aliases != null &&
        (!Array.isArray(venue.aliases) ||
          !venue.aliases.every((alias) => typeof alias === 'string'))) ||
      !(
        venue.latitude === null ||
        (Number.isFinite(venue.latitude) && Math.abs(venue.latitude) <= 90)
      ) ||
      !(
        venue.longitude === null ||
        (Number.isFinite(venue.longitude) && Math.abs(venue.longitude) <= 180)
      ) ||
      !Array.isArray(venue.offers) ||
      !venue.offers.every(
        (offer) =>
          offer &&
          typeof offer.id === 'string' &&
          typeof offer.beer === 'string' &&
          (offer.currency === undefined || isCurrency(offer.currency)) &&
          (offer.beerTypeId == null || typeof offer.beerTypeId === 'string') &&
          (offer.menuBeer == null || typeof offer.menuBeer === 'string') &&
          typeof offer.condition === 'string' &&
          typeof offer.checkedAt === 'string' &&
          Number.isFinite(offer.price) &&
          offer.price > 0 &&
          validPriceEstimate(offer.priceEstimate, offer.price) &&
          validVolumeEstimate(offer.volumeEstimate) &&
          validUndatedPrice(offer) &&
          Number.isFinite(offer.ml) &&
          offer.ml > 0,
      )
    ) {
      throw new Error('Invalid catalogue venue');
    }
    ids.add(venue.id);
    if (
      catalogue.cities !== undefined &&
      venue.city === undefined &&
      !cities.some((city) => venue.id.startsWith(`${city.id}-`))
    )
      throw new Error('Invalid catalogue venue city');
    const city = cityForVenue(venue, registry);
    if (
      ((venue.swedishAlcoholLicences?.length || venue.swedishAlcoholReview) &&
        city.countryCode !== 'SE') ||
      venue.swedishAlcoholLicences?.some(
        (reference) => reference.municipalityCode !== city.municipalityCode,
      )
    )
      throw new Error('Invalid catalogue venue municipality');
    venues.push({
      ...venue,
      city: city.id,
      offers: venue.offers.map((offer) =>
        publicOffer({ ...offer, currency: offer.currency ?? city.currency }),
      ),
      ...(venue.unsizedPrices
        ? {
            unsizedPrices: venue.unsizedPrices.map((price) => ({
              ...price,
              currency: price.currency ?? city.currency,
            })),
          }
        : {}),
    });
  }
  // Replace the cache as a whole: server corrections and removals must win.
  return yield* canonicalBeerSteps({ ...catalogue, cities, venues });
}
