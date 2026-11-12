import test from 'node:test';
import assert from 'node:assert/strict';
import { QueryClient } from '@tanstack/react-query';
import {
  BOOTSTRAP_CITIES,
  CITIES,
  CITY_IDS,
  cityAtPosition,
  cityForVenue,
  getCitiesRevision,
  installCatalogueCities,
  isCityId,
  subscribeCities,
  validateCities,
  type City,
} from '../src/lib/cities';
import { clientCatalogue } from '../src/lib/client-catalogue';
import {
  catalogueOptions,
  catalogueQueryKey,
  cityCatalogueKey,
  publishCatalogue,
} from '../src/lib/catalogue-query';
import { catalogueServer, testCatalogueLoader } from './helpers/catalogue-server';
import type { Catalogue, Venue } from '../src/lib/domain';

// A destination absent from every compiled list in the app.
const newCity: City = {
  id: 'new-swedish-city',
  name: 'New Swedish City',
  localName: 'Ny stad',
  aliases: ['New City'],
  country: 'Sweden',
  countryCode: 'SE',
  currency: 'SEK',
  timeZone: 'Europe/Stockholm',
  center: { latitude: 59.3, longitude: 18.1 },
  bounds: [18, 59.2, 18.2, 59.4],
};
const newVenue: Venue = {
  id: 'new-swedish-city-pub',
  city: newCity.id,
  name: 'New City Pub',
  address: 'Main Street 1',
  ...newCity.center,
  offers: [
    {
      id: 'pilsner',
      beer: 'Pilsner',
      price: 69,
      ml: 400,
      checkedAt: '2026-10-22',
      condition: 'Regular price',
      sourceKind: 'menu',
      source: 'https://pub.example/menu',
    },
  ],
};
function packet(venues: Venue[] = [newVenue]): Catalogue {
  return {
    cities: [...Object.values(BOOTSTRAP_CITIES), newCity],
    fetchedAt: '2026-10-22T12:00:00Z',
    source: 'Server catalogue',
    venues,
  };
}
function restoreRegistry(t: { after: (fn: () => void) => void }) {
  const previous = CITY_IDS.map((id) => CITIES[id]);
  installCatalogueCities({});
  t.after(() => installCatalogueCities({ cities: previous }));
}

test('the same app query discovers a seventh server city and saves it for offline use', async (t) => {
  restoreRegistry(t);
  const client = new QueryClient();
  t.after(() => client.clear());
  let response: Catalogue = {
    cities: Object.values(BOOTSTRAP_CITIES),
    fetchedAt: '2026-10-21T12:00:00Z',
    source: 'Server catalogue',
    venues: [],
  };
  const saved = new Map<string, string>();
  const requests: string[] = [];
  t.mock.method(globalThis, 'fetch', async (url: string, init?: RequestInit) => {
    assert.equal(new URL(url).searchParams.get('supportedCurrencies'), 'NOK,SEK,DKK,EUR,GBP');
    return catalogueServer(
      () => response,
      (cities) => void requests.push(cities),
    )(url, init);
  });
  // One loader, created before the server adds its new city.
  const loader = testCatalogueLoader({
    write: async (key, value) => void saved.set(key, JSON.stringify(value)),
  });
  publishCatalogue(client, loader);
  const options = catalogueOptions(loader);
  await client.fetchQuery(options);
  await loader.settled();
  assert.equal(isCityId(newCity.id), false);
  response = packet();
  await client.invalidateQueries({ queryKey: catalogueQueryKey });
  await client.fetchQuery(options);
  const downloaded = await loader.settled();
  assert.equal(requests[0], 'oslo', 'the selected city is requested first');
  assert.ok(requests.includes(newCity.id), 'the new city is discovered and loaded');
  assert.equal(CITY_IDS.length, 7);
  assert.equal(isCityId(newCity.id), true);
  assert.equal(CITIES[newCity.id].currency, 'SEK');
  assert.equal(cityAtPosition(newCity.center)?.id, newCity.id);
  const discovered = downloaded.venues.find((venue) => venue.id === newVenue.id)!;
  assert.equal(discovered.offers[0].currency, 'SEK');
  assert.deepEqual(client.getQueryData(catalogueQueryKey), downloaded);
  await new Promise((resolve) => setImmediate(resolve));
  const record = JSON.parse(saved.get(cityCatalogueKey(newCity.id))!);
  assert.deepEqual(record.cities.at(-1), newCity);

  // A later offline launch has only its bootstrap registry plus the saved packet.
  installCatalogueCities({});
  const { version: _v, city: _c, currencies: _cur, etag: _e, ...stored } = record;
  const restored = clientCatalogue(stored);
  assert.equal(isCityId(newCity.id), false, 'Validation has no global registry side effects');
  assert.equal(restored.venues[0].offers[0].currency, 'SEK');
  installCatalogueCities(restored);
  assert.equal(isCityId(newCity.id), true);
  assert.equal(cityForVenue(restored.venues[0]).id, newCity.id);
});

test('packet-local metadata normalizes new cities without changing the active registry or valid currency', (t) => {
  restoreRegistry(t);
  const downloaded = clientCatalogue(
    packet([
      {
        ...newVenue,
        offers: [{ ...newVenue.offers[0], currency: 'DKK' }],
        unsizedPrices: [
          {
            id: 'unsized',
            beer: 'Special beer',
            price: 60,
            checkedAt: '2026-10-22',
            sourceKind: 'menu',
            source: 'https://pub.example/menu',
            condition: 'Regular price',
            currency: 'NOK',
          },
        ],
      },
    ]),
  );
  assert.equal(isCityId(newCity.id), false);
  assert.equal(downloaded.venues[0].city, newCity.id);
  assert.equal(downloaded.venues[0].offers[0].currency, 'DKK');
  assert.equal(downloaded.venues[0].unsizedPrices?.[0].currency, 'NOK');
  assert.throws(
    () => clientCatalogue(packet([{ ...newVenue, city: 'unknown-city' }])),
    /Invalid catalogue venue city/,
  );
  assert.throws(
    () => clientCatalogue(packet([{ ...newVenue, id: 'unidentified-pub', city: undefined }])),
    /Invalid catalogue venue city/,
  );
  assert.throws(
    () => clientCatalogue({ ...packet(), cities: undefined }),
    /Invalid catalogue venue city/,
    'A city absent from metadata cannot silently become Oslo',
  );
});

test('invalid new city packets leave offline storage, the query cache and active cities untouched', async (t) => {
  restoreRegistry(t);
  const client = new QueryClient();
  t.after(() => client.clear());
  let writes = 0;
  let response = packet([{ ...newVenue, city: 'unregistered-city' }]);
  t.mock.method(
    globalThis,
    'fetch',
    catalogueServer(
      () => response,
      // The server would never send this; a corrupted packet must still be rejected.
      (cities) => (cities === 'oslo' ? Response.json(response) : undefined),
    ),
  );
  const loader = testCatalogueLoader({
    write: async () => {
      writes++;
    },
  });
  publishCatalogue(client, loader);
  const options = { ...catalogueOptions(loader), retry: false };
  const revision = getCitiesRevision();
  await assert.rejects(client.fetchQuery(options), /Invalid catalogue venue city/);
  response = { ...packet(), cities: [...packet().cities!, newCity] };
  await assert.rejects(client.fetchQuery(options), /Invalid catalogue cities/);
  await loader.settled();
  assert.equal(writes, 0);
  assert.equal(isCityId(newCity.id), false);
  assert.equal(getCitiesRevision(), revision);
  assert.equal(client.getQueryData(catalogueQueryKey), undefined);
});

test('a failed offline write keeps the complete validated new city usable in the active query', async (t) => {
  restoreRegistry(t);
  const client = new QueryClient();
  t.after(() => client.clear());
  t.mock.method(
    globalThis,
    'fetch',
    catalogueServer(() => packet()),
  );
  const failures: unknown[] = [];
  const loader = testCatalogueLoader({
    write: async () => {
      throw new Error('Disk full');
    },
    saved: (error) => void failures.push(error),
  });
  publishCatalogue(client, loader);
  await client.fetchQuery({ ...catalogueOptions(loader), retry: false });
  const downloaded = await loader.settled();
  assert.equal(isCityId(newCity.id), true);
  assert.deepEqual(CITIES[newCity.id], newCity);
  const discovered = downloaded.venues.find((venue) => venue.id === newVenue.id)!;
  assert.equal(cityForVenue(discovered).id, newCity.id);
  assert.equal(discovered.offers[0].currency, newCity.currency);
  assert.equal(client.getQueryData(catalogueQueryKey), downloaded);
  await new Promise((resolve) => setImmediate(resolve));
  assert.ok(failures.some((error) => error instanceof Error && /Disk full/.test(error.message)));
});

test('city metadata validates identifiers, bounds, labels, and time zones', () => {
  for (const city of [
    { ...newCity, id: '../city' },
    { ...newCity, id: 'overview' },
    { ...newCity, id: 'resources' },
    { ...newCity, id: 'constructor' },
    { ...newCity, id: 'a'.repeat(65) },
    { ...newCity, name: '' },
    { ...newCity, aliases: [null] },
    { ...newCity, countryCode: 'SWE' },
    { ...newCity, currency: 'unknown' },
    { ...newCity, timeZone: 'Unknown/City' },
    { ...newCity, bounds: [18.2, 59.2, 18, 59.4] },
    { ...newCity, bounds: [18, -91, 18.2, 59.4] },
    { ...newCity, center: { latitude: 86, longitude: 18.1 }, bounds: [18, 85, 18.2, 87] },
    { ...newCity, center: { latitude: -86, longitude: 18.1 }, bounds: [18, -87, 18.2, -85] },
    { ...newCity, center: { latitude: 0, longitude: 18.1 } },
    { ...newCity, center: { latitude: 59.3, longitude: Infinity } },
  ])
    assert.throws(() => validateCities([city]), /Invalid catalogue cities/);
  assert.throws(() => validateCities([]), /Invalid catalogue cities/);
  assert.throws(() => validateCities([newCity, newCity]), /Invalid catalogue cities/);
  assert.equal(validateCities(undefined).length, 6);
  assert.deepEqual(validateCities([newCity]), [newCity]);
});

test('city installation publishes one revision only after complete validation and copies its input', (t) => {
  restoreRegistry(t);
  let changes = 0;
  const unsubscribe = subscribeCities(() => {
    changes++;
  });
  t.after(unsubscribe);
  const metadata: Catalogue = JSON.parse(JSON.stringify(packet()));
  const revision = getCitiesRevision();
  installCatalogueCities(metadata);
  assert.equal(changes, 1);
  assert.equal(getCitiesRevision(), revision + 1);
  installCatalogueCities(metadata);
  assert.equal(changes, 1, 'Unchanged metadata does not cause every map to recalculate');
  metadata.cities!.at(-1)!.center.latitude = 0;
  assert.equal(CITIES[newCity.id].center.latitude, 59.3);
  assert.throws(() => installCatalogueCities(metadata), /Invalid catalogue cities/);
  assert.equal(changes, 1);
  assert.equal(CITIES[newCity.id].center.latitude, 59.3);
});

test('retired cities leave active coverage while previous venue lookups remain usable during cache handoff', (t) => {
  restoreRegistry(t);
  installCatalogueCities(packet());
  const previousVenue = clientCatalogue(packet()).venues[0];
  installCatalogueCities({});
  assert.equal(isCityId(newCity.id), false);
  assert.equal(CITY_IDS.includes(newCity.id), false);
  assert.equal(cityAtPosition(newCity.center), undefined);
  assert.equal(cityForVenue(previousVenue).id, newCity.id);
  assert.throws(
    () => clientCatalogue({ ...packet(), cities: Object.values(BOOTSTRAP_CITIES) }),
    /Invalid catalogue venue city/,
    'Previously installed metadata cannot accidentally validate a different packet',
  );
});

test('EUR cities and inherited or explicit EUR prices validate and restore without a bootstrap entry', () => {
  const city = {
    ...newCity,
    id: 'hamburg',
    country: 'Germany',
    countryCode: 'DE',
    currency: 'EUR' as const,
    timeZone: 'Europe/Berlin',
  };
  const venue = {
    ...newVenue,
    id: 'hamburg-pub',
    city: city.id,
    offers: [{ ...newVenue.offers[0], price: 4.5 }],
    unsizedPrices: [
      { ...newVenue.offers[0], id: 'unsized', ml: undefined, currency: 'EUR' as const, price: 5 },
    ],
  };
  const downloaded = clientCatalogue({
    ...packet(),
    cities: [...Object.values(BOOTSTRAP_CITIES), city],
    venues: [venue],
  });
  assert.equal(downloaded.venues[0].offers[0].currency, 'EUR');
  assert.equal(downloaded.venues[0].unsizedPrices![0].currency, 'EUR');
  assert.deepEqual(
    clientCatalogue(JSON.parse(JSON.stringify(downloaded))),
    JSON.parse(JSON.stringify(downloaded)),
  );
  for (const currency of ['USD', 'eur', 'unknown']) {
    assert.throws(
      () =>
        clientCatalogue({
          ...downloaded,
          venues: [{ ...venue, offers: [{ ...venue.offers[0], currency }] }],
        }),
      /Invalid catalogue venue/,
    );
  }
});
