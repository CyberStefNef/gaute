import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import {
  unpricedMapVenue,
  mapPointsForResults,
  visibleMapPoints,
  groupMapPoints,
  type Bounds,
  type MapPoint,
  type MapVenuePoint,
} from '../src/lib/map-points';
import { mapClusterSize } from '../src/lib/map-markers';
import { searchVenues } from '../src/lib/venue-search';
import { clientCatalogue } from '../src/lib/client-catalogue';
import { createHostedApp } from '../server/hosted';
import type { Catalogue, Offer, Venue } from '../src/lib/domain';

const bounds: Bounds = [11.96, 57.68, 11.99, 57.72];
const date = new Date('2026-10-18T18:00:00Z');
const service: NonNullable<Venue['beerService']> = {
  status: 'confirmed',
  checkedAt: '2026-10-18T10:00:00Z',
  source: 'https://pub.example/drinks',
};
const pub = (id: string, extra: Partial<Venue> = {}): Venue => ({
  id,
  name: id,
  city: 'gothenburg',
  address: 'Centralgatan 1, Göteborg',
  latitude: 57.7,
  longitude: 11.975,
  offers: [],
  beerService: service,
  ...extra,
});
const beer = (extra: Partial<Offer> = {}): Offer => ({
  id: 'lager',
  beer: 'Lager',
  price: 65,
  ml: 400,
  currency: 'SEK',
  condition: 'Regular price',
  sourceKind: 'menu',
  source: 'https://pub.example/menu',
  checkedAt: '2026-10-18',
  ...extra,
});
const catalogue = (venues: Venue[]): Catalogue => ({
  fetchedAt: '2026-10-18T10:00:00Z',
  source: 'Reviewed current venues',
  venues,
});

test('catalogued places without prices appear nearby with usable coordinates, including restaurants and licence records', () => {
  const confirmed = pub('confirmed'),
    licenceOnly = pub('licence-only', { beerService: undefined });
  const distant = pub('distant', { longitude: 12.1 });
  assert.deepEqual(visibleMapPoints([], [confirmed, licenceOnly, distant], 16, bounds), []);
  assert.deepEqual(visibleMapPoints([], [confirmed], 18), []);
  assert.deepEqual(
    visibleMapPoints([], [confirmed, licenceOnly, distant], 17, bounds).map(
      (point) => point.venue.id,
    ),
    ['confirmed', 'licence-only'],
  );
  const invalid: Venue[] = [
    pub('closed', {
      availability: {
        status: 'temporarily-closed',
        checkedAt: service.checkedAt,
        source: service.source,
      },
    }),
    pub('permanently-closed', {
      availability: {
        status: 'permanently-closed',
        checkedAt: service.checkedAt,
        source: service.source,
      },
    }),
    pub('no-point', { latitude: null }),
    pub('invalid-point', { longitude: NaN }),
    pub('outside-earth', { latitude: 100 }),
  ];
  for (const venue of invalid) assert.equal(unpricedMapVenue(venue), false, venue.id);
});

test('filtering a known price never relabels it as an unknown-price discovery', () => {
  const venues = [
    pub('small-serving', { offers: [beer()] }),
    pub('happy-hour', { offers: [beer({ ml: 500, condition: 'Monday before 18' })] }),
    pub('membership', { offers: [beer({ condition: 'Members only' })] }),
    pub('museum', {
      offers: [beer({ condition: 'Museum admission required; public access unconfirmed' })],
    }),
    pub('seasonal', { offers: [beer({ condition: 'Seasonal opening; selected dates' })] }),
  ];
  for (const options of [{ exact: true }, { regular: true }, { max: 1 }]) {
    const results = searchVenues(venues, { query: '', date, ...options });
    const priced: MapPoint[] = results.flatMap((result) =>
      result.offer ? [{ venue: result.venue, offer: result.offer }] : [],
    );
    const unpriced = results.filter((result) => !result.offer).map((result) => result.venue);
    assert.ok(
      unpriced.length,
      'The search still exposes unavailable prices and filter explanations',
    );
    const map = visibleMapPoints(priced, unpriced, 18, bounds);
    assert.ok(
      map.every((point) => !!point.offer),
      'Only genuine priced results appear; no filtered venue becomes a name-only marker',
    );
  }
  assert.deepEqual(visibleMapPoints([], venues, 18, bounds), []);
});

test('an access-restricted estimate keeps its existing place marker without publishing a numeric comparison', () => {
  const estimate = beer({
    sourceKind: 'imported',
    source: undefined,
    condition: 'Estimated price and serving size; ticket/admission required',
    priceEstimate: {
      low: 50,
      high: 90,
      basis: 'Comparable menus; venue amount unknown',
      confidence: 'low',
      sources: ['https://pub.example/menu'],
    },
  });
  const venue = pub('event-place', { offers: [estimate] });
  const result = searchVenues([venue], { query: '', date });
  assert.equal(result[0].offer, undefined);
  const visible = visibleMapPoints(
    [],
    result.map((r) => r.venue),
    18,
    bounds,
  );
  assert.equal(visible.length, 1);
  assert.equal(visible[0].venue.id, venue.id);
  assert.equal(visible[0].offer, undefined);
  assert.equal(unpricedMapVenue({ ...venue, offers: [estimate, beer()] }), false);
});

test('unpriced venues never cluster or contribute to price bubbles, including identical coordinates', () => {
  const cheapest: MapPoint = { venue: pub('cheap'), offer: beer({ price: 50, ml: 500 }) };
  const expensive: MapPoint = { venue: pub('expensive'), offer: beer({ price: 90, ml: 500 }) };
  const unknown = pub('unknown'),
    another = pub('another');
  for (const points of [
    [expensive, cheapest],
    [cheapest, expensive],
  ]) {
    for (const zoom of [17, 18, 19]) {
      const merged = visibleMapPoints(
        points,
        [unknown, another, unknown, cheapest.venue],
        zoom,
        bounds,
      );
      const groups = groupMapPoints(merged, zoom, 'unknown');
      const priced = groups.filter((group) => group.point.offer);
      const unpriced = groups.filter((group) => !group.point.offer);
      assert.equal(priced.length, 1);
      assert.equal(priced[0].point.offer?.price, 50);
      assert.equal(priced[0].count, 2);
      assert.deepEqual(
        priced[0].members.map((member) => member.venue.id),
        ['cheap', 'expensive'],
      );
      assert.equal(unpriced.length, 2);
      assert.ok(unpriced.every((group) => group.count === 1 && group.members.length === 1));
      assert.deepEqual(unpriced.map((group) => group.point.venue.id).sort(), [
        'another',
        'unknown',
      ]);
      assert.ok(
        unpriced.every(
          (group) =>
            group.point.venue.latitude === unknown.latitude &&
            group.point.venue.longitude === unknown.longitude,
        ),
      );
    }
  }
  const onlyUnpriced = groupMapPoints(visibleMapPoints([], [unknown, another], 18, bounds), 18);
  assert.equal(onlyUnpriced.length, 2);
  assert.ok(onlyUnpriced.every((group) => group.count === 1 && !group.point.offer));
  assert.deepEqual(
    visibleMapPoints([], [unknown], 18, bounds, unknown.id),
    [],
    'The existing selected target marker owns that venue',
  );
});

test('a compact unpriced pill does not change numeric marker collisions', () => {
  const zoom = 14,
    scale = 512 * 2 ** zoom;
  const points: MapPoint[] = [
    { venue: pub('left'), offer: beer({ price: 55, ml: 500 }) },
    {
      venue: pub('right', { longitude: 11.975 + (82 / scale) * 360 }),
      offer: beer({ price: 75, ml: 500 }),
    },
  ];
  const size = mapClusterSize(['55', '75']);
  const before = groupMapPoints(points, zoom, undefined, undefined, size);
  const name: MapVenuePoint = { venue: pub('a very long restaurant name', { longitude: 12.05 }) };
  const after = groupMapPoints<MapVenuePoint>([...points, name], zoom, undefined, undefined, size);
  assert.equal(before.length, 2);
  assert.deepEqual(
    after
      .filter((group) => group.point.offer)
      .map((group) => group.members.map((member) => member.venue.id)),
    before.map((group) => group.members.map((member) => member.venue.id)),
  );
  const nearName: MapVenuePoint = {
    venue: pub('a very long restaurant name', { longitude: 11.975 + (30 / scale) * 360 }),
  };
  assert.equal(
    groupMapPoints<MapVenuePoint>([points[0], nearName], zoom, undefined, undefined, size).length,
    2,
    'A nearby unpriced pill remains independent from a priced bubble',
  );
  const foreign: MapVenuePoint = { venue: pub('foreign', { city: 'oslo' }) };
  assert.equal(
    groupMapPoints<MapVenuePoint>([points[0], foreign], zoom).length,
    2,
    'Different local currencies are still kept separate',
  );
});

test('downloaded and offline-restored catalogues retain the independently dated service fact', () => {
  const received = clientCatalogue(catalogue([pub('downloaded')]));
  const offline = clientCatalogue(JSON.parse(JSON.stringify(received)));
  assert.deepEqual(offline.venues[0].beerService, service);
  assert.deepEqual(offline.venues[0].offers, []);
  assert.equal(visibleMapPoints([], offline.venues, 18, bounds)[0].venue.id, 'downloaded');
});

test('both hosted catalogue projections expose a confirmed venue without inventing a price', async () => {
  const directory = mkdtempSync(path.join(tmpdir(), 'gaute-service-api-'));
  const catalogueFile = path.join(directory, 'catalogue.json');
  writeFileSync(catalogueFile, JSON.stringify(catalogue([pub('public-api')])));
  const app = createHostedApp({
    host: '127.0.0.1',
    port: 0,
    dataDir: path.join(directory, 'data'),
    webDir: path.join(directory, 'web'),
    updatesDir: path.join(directory, 'updates'),
    catalogueFile,
    androidReleaseFile: path.join(directory, 'play-release.json'),
  });
  try {
    for (const query of ['', '?full=1']) {
      const response = await app.fetch(new Request('http://localhost/api/catalogue' + query));
      assert.equal(response.status, 200);
      const received = clientCatalogue(await response.json());
      assert.deepEqual(received.venues[0].beerService, service);
      assert.deepEqual(received.venues[0].offers, []);
      assert.equal(visibleMapPoints([], received.venues, 18, bounds)[0].venue.id, 'public-api');
    }
  } finally {
    app.close();
    rmSync(directory, { recursive: true, force: true });
  }
});

test('maps retain observed offers while hiding cheaper preliminary and filtered prices', () => {
  const estimated = beer({
    price: 40,
    ml: 500,
    priceEstimate: {
      low: 30,
      high: 60,
      confidence: 'low',
      basis: 'Unconfirmed',
      sources: ['https://pub.example'],
    },
  });
  const observed = beer({ id: 'observed', price: 80, ml: 500 });
  const venues = [
    pub('mixed', { offers: [estimated, observed] }),
    pub('estimated-only', { offers: [estimated] }),
  ];
  const results = searchVenues(venues, { query: '', date });
  assert.equal(results.find((r) => r.venue.id === 'mixed')?.offer, observed);
  const points = mapPointsForResults(results, date);
  assert.equal(points.length, 1);
  assert.equal(points[0].offer, observed);
  assert.equal(mapPointsForResults(results, date).length, 1);
  assert.deepEqual(
    visibleMapPoints(
      [{ venue: venues[0], offer: observed, comparisonEligible: false }],
      [],
      14,
      bounds,
    ),
    [],
  );
  const nearby = visibleMapPoints(points, venues, 18, bounds);
  assert.equal(nearby.find((point) => point.venue.id === 'estimated-only')?.offer, undefined);
  assert.deepEqual(visibleMapPoints([{ venue: venues[1], offer: estimated }], [], 14, bounds), []);
  assert.equal(
    mapPointsForResults(searchVenues(venues, { query: '', date, max: 60 }), date, false).length,
    0,
  );
  assert.equal(
    mapPointsForResults(searchVenues(venues, { query: 'different beer', date }), date).length,
    0,
  );
});
