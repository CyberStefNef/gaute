import { test } from 'node:test';
import assert from 'node:assert/strict';
import { bundledCatalogue, expansionVenues } from '../src/lib/catalogue';
import {
  CITIES,
  CITY_IDS,
  cityForVenue,
  currencyTotals,
  withinCity,
  type CityId,
} from '../src/lib/cities';
import {
  publicationDate,
  publicOffer,
  publicPlannedBeer,
  publicSavedPlan,
} from '../src/lib/public-prices';
import { searchVenues } from '../src/lib/venue-search';
import { eligible, type Offer, type PlannedBeer, type Venue } from '../src/lib/domain';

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

test('bundled research contains discoverable venues and comparable local-currency offers in every destination', () => {
  const ids = bundledCatalogue.venues.map((venue) => venue.id);
  assert.equal(
    new Set(ids).size,
    ids.length,
    'Expansion must not duplicate existing published IDs',
  );
  for (const city of CITY_IDS) {
    const venues = bundledCatalogue.venues.filter((venue) => cityForVenue(venue).id === city);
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
    } else {
      assert.ok(
        venue.discoveryUrl && venue.reviewNotes,
        `${venue.id} must document its source when a location is unresolved`,
      );
    }
    assert.ok(
      venue.address.length > 5 && /^https?:\/\//.test(venue.website || venue.discoveryUrl || ''),
      `${venue.id} lacks a public discovery source`,
    );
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
  const projected = publicSavedPlan({
    stops: [{ venue: sample('copenhagen', 65), offer: beer }],
  }) as { stops: { venue: Venue; offer: Offer }[] };
  assert.equal(projected.stops[0].venue.city, 'copenhagen');
  assert.equal(projected.stops[0].offer.currency, 'DKK');
  assert.deepEqual(projected.stops[0].venue.offers, []);
});

test('mixed plans show separate currency totals including older rows without city or currency metadata', () => {
  const totals = currencyTotals([
    { venueId: '759', price: 99 },
    { venueId: 'old-oslo', price: 89 },
    { venueId: 'gothenburg-olde-beefeater', price: 59 },
    { venueId: 'another-venue', city: 'gothenburg', price: 69 },
    { venueId: 'copenhagen-cocks-and-cows-sp34', price: 65 },
    { venueId: 'copenhagen-old', currency: 'DKK', price: 55 },
  ]);
  assert.deepEqual(totals, [
    { currency: 'NOK', total: 188 },
    { currency: 'SEK', total: 128 },
    { currency: 'DKK', total: 120 },
  ]);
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

test('Gothenburg pub names reported missing remain searchable and included in an unfiltered browse', () => {
  const all = searchVenues(expansionVenues, { query: '', date: observed });
  for (const [query, id] of [
    ['Paddingtons', 'gothenburg-permit-34801412'],
    ['oelkompaniet', 'gothenburg-permit-34803368'],
    ['kingshead', 'gothenburg-permit-34801140'],
    ['queens head', 'gothenburg-osm-node-2663748926'],
    ['Bar Kino', 'gothenburg-permit-34807700'],
    ['Kafé Magasinet', 'gothenburg-osm-node-3593342138'],
    ['7an', 'gothenburg-olhallen-7an'],
  ]) {
    assert.ok(
      searchVenues(expansionVenues, { query, date: observed }).some(
        (result) => result.venue.id === id,
      ),
      query,
    );
    assert.ok(
      all.some((result) => result.venue.id === id),
      `${query} must remain visible without a price`,
    );
  }
  const kings = expansionVenues.find((venue) => venue.id === 'gothenburg-permit-34801140')!;
  const queens = expansionVenues.find((venue) => venue.id === 'gothenburg-osm-node-2663748926')!;
  assert.equal(
    kings.openingHours,
    undefined,
    'Queen’s community schedule must not be applied to Kings',
  );
  assert.equal(queens.openingHours?.source, 'https://www.openstreetmap.org/node/2663748926');
  assert.notEqual(
    kings.latitude,
    queens.latitude,
    'Distinct sister pubs retain their actual sourced map points',
  );
});
