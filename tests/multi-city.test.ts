import { test } from 'node:test';
import assert from 'node:assert/strict';
import { syntheticCatalogue } from './fixtures/catalogue';
import { CITIES, CITY_IDS, cityForVenue, withinCity, type CityId } from '../src/lib/cities';
import {
  publicationDate,
  publicOffer,
  publicPlannedBeer,
  publicSavedPlan,
} from '../src/lib/public-prices';
import { searchVenues } from '../src/lib/venue-search';
import { eligible, type Offer, type PlannedBeer, type Venue } from '../src/lib/domain';
import { routeFixture } from './route-fixture';

const expansionVenues = syntheticCatalogue.venues.filter((venue) => venue.city !== 'oslo');
const observed = new Date('2026-10-17T18:00:00Z');
const beer: Offer = {
  id: 'beer',
  beer: 'Pilsner',
  price: 65,
  ml: 500,
  checkedAt: '2026-10-17T01:00:00Z',
  condition: 'Regular price',
  sourceKind: 'menu',
  source: 'https://pub.example/menu',
  currency: 'DKK',
};
const sample = (city: CityId, price: number): Venue => ({
  id: `${city}-sample`,
  city,
  name: 'Example pub',
  address: `${CITIES[city].localName} centre`,
  ...CITIES[city].center,
  offers: [{ ...beer, price, currency: CITIES[city].currency }],
});

test('synthetic catalogue contains discoverable venues and comparable local-currency offers in every destination', () => {
  const ids = syntheticCatalogue.venues.map((venue) => venue.id);
  assert.equal(
    new Set(ids).size,
    ids.length,
    'Expansion must not duplicate existing published IDs',
  );
  for (const city of CITY_IDS) {
    const venues = syntheticCatalogue.venues.filter((venue) => cityForVenue(venue).id === city);
    assert.ok(venues.length > 0, `Missing ${city} catalogue`);
    assert.ok(
      venues.some((venue) => venue.offers.some((offer) => eligible(offer, observed, true))),
      `No comparable regular price for ${city}`,
    );
    assert.ok(
      venues.every((venue) =>
        venue.offers.every((offer) => offer.currency === CITIES[city].currency),
      ),
      `Wrong currency in ${city}`,
    );
  }
  assert.ok(
    expansionVenues.some((venue) => venue.offers.length === 0),
    'Research gaps must remain visible without invented prices',
  );
  for (const venue of expansionVenues) {
    const city = cityForVenue(venue);
    if (venue.latitude !== null || venue.longitude !== null) {
      assert.ok(
        venue.latitude !== null &&
          venue.longitude !== null &&
          withinCity({ latitude: venue.latitude, longitude: venue.longitude }, city.id),
        `${venue.id} lies outside its researched destination`,
      );
    }
    assert.ok(venue.address.length > 5, `${venue.id} lacks an address`);
    for (const offer of venue.offers) {
      assert.ok(offer.price > 0 && offer.ml > 0, `${offer.id} lacks a price and volume`);
      if (offer.priceEstimate) {
        const projected = publicOffer(offer);
        assert.equal(offer.sourceKind, 'imported', `${offer.id} must identify its model origin`);
        assert.equal(projected.source, undefined);
        assert.deepEqual(projected.priceEstimate, offer.priceEstimate);
        assert.match(offer.condition, /estimated price/i);
        assert.doesNotMatch(offer.condition, /regular/i);
        assert.ok(Number.isFinite(Date.parse(offer.checkedAt)), `${offer.id} needs a model date`);
        continue;
      }
      assert.ok(
        offer.sourceKind === 'menu' || offer.sourceKind === 'guide',
        `${offer.id} must retain its actual observation kind`,
      );
      if (offer.sourceKind === 'guide' && offer.sourceDateUnknown) {
        assert.equal(offer.sourcePublishedAt, undefined);
        assert.equal(offer.sourceObservedAt, undefined);
        assert.match(offer.condition, /undated|source date unknown/i);
        assert.equal(eligible(offer, observed, true), false);
      } else if (offer.sourceKind === 'guide')
        assert.match(
          publicationDate(offer.sourcePublishedAt) || publicationDate(offer.sourceObservedAt) || '',
          /^\d{4}-\d{2}-\d{2}$/,
          `${offer.id} needs its guide publication or visit date`,
        );
      assert.ok(offer.source, `${offer.id} lacks its observation link`);
      assert.equal(
        publicOffer(offer).source,
        new URL(offer.source).toString(),
        `${offer.id} has no publishable observation link`,
      );
      assert.ok(
        Number.isFinite(Date.parse(offer.checkedAt)),
        `${offer.id} lacks a dated observation`,
      );
    }
  }
});

test('price-source projection preserves local currency and route city without upgrading an imported observation', () => {
  assert.equal(publicOffer(beer).currency, 'DKK');
  const imported = publicOffer({ ...beer, sourceKind: 'imported' });
  assert.equal(imported.currency, 'DKK');
  assert.equal(imported.sourceKind, 'imported');
  assert.equal(imported.source, undefined);
  const planned: PlannedBeer = {
    ...beer,
    id: 'planned',
    venueId: 'copenhagen-sample',
    venue: 'Example pub',
    city: 'copenhagen',
    addedAt: '2026-10-17T01:00:00Z',
    done: false,
    note: 'Meet here',
  };
  const publicBeer = publicPlannedBeer(planned);
  assert.equal(publicBeer.city, 'copenhagen');
  assert.equal(publicBeer.currency, 'DKK');
  assert.equal(publicBeer.note, 'Meet here');
  const projected = publicSavedPlan(
    routeFixture([{ venue: sample('copenhagen', 65), offer: beer }]),
  );
  assert.equal(projected.stops[0].venue.city, 'copenhagen');
  assert.equal(projected.stops[0].offer.currency, 'DKK');
  assert.deepEqual(projected.stops[0].venue.offers, []);
});

test('city discovery accepts English, local and user-requested spellings while retaining unpriced venues', () => {
  for (const [city, aliases] of [
    ['gothenburg', ['Gothenburg', 'Göteborg', 'Goteborg']],
    ['copenhagen', ['Copenhagen', 'Kopenhagen', 'København', 'Kobenhavn']],
    ['alesund', ['Ålesund', 'Aalesund', 'Alesund']],
  ] as const) {
    const venues = expansionVenues.filter((venue) => cityForVenue(venue).id === city);
    for (const query of aliases) {
      const result = searchVenues(expansionVenues, {
        query,
        date: observed,
        showRestrictedVenues: true,
      });
      const destinationResults = result.filter((item) => cityForVenue(item.venue).id === city);
      assert.equal(destinationResults.length, venues.length, `Incomplete discovery for ${query}`);
      // Street/venue names in another city may also contain this city's name.
      // Global search must retain those valid matches rather than act as a switcher.
    }
  }
});

test('city and beer terms compose in a single search across English and local city aliases', () => {
  const venues = [
    sample('copenhagen', 65),
    sample('gothenburg', 59),
    sample('oslo', 99),
    sample('alesund', 99),
  ];
  for (const [query, city] of [
    ['Copenhagen pilsner', 'copenhagen'],
    ['Kopenhagen pilsner', 'copenhagen'],
    ['Gothenburg pilsner', 'gothenburg'],
    ['Goteborg pilsner', 'gothenburg'],
    ['Ålesund pilsner', 'alesund'],
    ['Aalesund pilsner', 'alesund'],
    ['Alesund pilsner', 'alesund'],
  ] as const) {
    assert.deepEqual(
      searchVenues(venues, { query, date: observed }).map((result) => result.venue.id),
      [`${city}-sample`],
      query,
    );
  }
});

test('price sort groups destinations instead of ranking numeric kroner from different currencies', () => {
  const venues = [sample('copenhagen', 10), sample('gothenburg', 5), sample('oslo', 100)];
  const result = searchVenues(venues, {
    query: '',
    date: observed,
    preferredCity: 'oslo',
    sort: 'price',
  });
  assert.equal(result[0].venue.id, 'oslo-sample');
  assert.equal(result[0].offer?.currency, 'NOK');
});

test('unpriced venues and explicit name aliases remain discoverable across downloads', () => {
  const venues = structuredClone(expansionVenues.slice(0, 2));
  venues[0].offers = [];
  venues[0].name = 'Example Northern Pub';
  venues[0].aliases = ['northern spelling'];
  venues[1].name = 'Example Southern Pub';
  venues[1].latitude = venues[0].latitude! + 0.001;
  const all = searchVenues(venues, { query: '', date: observed });
  assert.ok(all.some((row) => row.venue.id === venues[0].id));
  assert.ok(
    searchVenues(venues, { query: 'northern spelling', date: observed }).some(
      (row) => row.venue.id === venues[0].id,
    ),
  );
  assert.notEqual(venues[0].latitude, venues[1].latitude);
});
