import test from 'node:test';
import assert from 'node:assert/strict';
import {
  CatalogueWriter,
  CityCatalogues,
  cityCatalogueKey,
  LEGACY_CATALOGUE_KEY,
  mergeBeerTypes,
  type CatalogueRequest,
  type CityCatalogueDeps,
} from '../src/lib/catalogue-query';
import { BOOTSTRAP_CITIES } from '../src/lib/cities';
import type { Catalogue } from '../src/lib/domain';

const response: Catalogue = { fetchedAt: '2026-10-19T00:00:00Z', source: 'Server', venues: [] };

for (const firstFails of [false, true])
  test(`offline catalogue writes preserve response order after a ${firstFails ? 'failed' : 'slow'} write`, async () => {
    let finishFirst!: () => void;
    const pending = new Promise<void>((resolve) => {
      finishFirst = resolve;
    });
    const started: string[] = [];
    const saved: string[] = [];
    const writer = new CatalogueWriter(
      async (catalogue: Catalogue) => {
        started.push(catalogue.source);
        if (catalogue.source === 'First') {
          await pending;
          if (firstFails) throw new Error('Disk full');
        }
        saved.push(catalogue.source);
      },
      async () => {},
    );
    const first = writer.save({ ...response, source: 'First' });
    const firstResult = firstFails ? assert.rejects(first, /Disk full/) : first;
    const second = writer.save({ ...response, source: 'Second' });
    await new Promise<void>((resolve) => setImmediate(resolve));
    assert.deepEqual(started, ['First']);
    finishFirst();
    await Promise.all([firstResult, second]);
    assert.deepEqual(started, ['First', 'Second']);
    assert.deepEqual(saved, firstFails ? ['Second'] : ['First', 'Second']);
  });

// ---------------------------------------------------------------------------
// City-scoped loading

const coverage = ['oslo', 'gothenburg', 'lund'].map((id) => BOOTSTRAP_CITIES[id]);
const venue = (city: string, name: string, price = 80) => ({
  id: `${city}-${name.toLowerCase().replace(/\W+/g, '-')}`,
  city,
  name,
  address: name + ' street',
  latitude: null,
  longitude: null,
  offers: [
    {
      id: `${city}-${name}-offer`,
      beer: 'Pilsner',
      price,
      ml: 500,
      condition: 'All day',
      checkedAt: '2026-10-01',
    },
  ],
});
function packet(cities: string[], venues: ReturnType<typeof venue>[], metadata = coverage) {
  return {
    ...response,
    cities: metadata,
    venues: venues.filter((row) => cities.includes(row.city)),
  };
}
const world = [
  venue('oslo', 'Oslo Pub'),
  venue('oslo', 'Grünerløkka Bar', 90),
  venue('gothenburg', 'Göteborg Ölhall', 70),
  venue('lund', 'Lund Nation', 60),
];

type Handler = (request: CatalogueRequest) => Response | Promise<Response>;
function harness(handler: Handler, options: Partial<CityCatalogueDeps> = {}) {
  const requests: CatalogueRequest[] = [];
  const stored = new Map<string, unknown>();
  const writes: string[] = [];
  const loader = new CityCatalogues({
    request: async (request) => {
      requests.push(request);
      return handler(request);
    },
    read: async (key) => (stored.has(key) ? structuredClone(stored.get(key)) : null),
    write: async (key, value) => {
      writes.push(key);
      stored.set(key, value);
    },
    initialCity: async () => 'oslo',
    idle: async () => {},
    defer: async () => {},
    ...options,
  });
  return { loader, requests, stored, writes };
}
const serve =
  (venues = world, metadata = coverage): Handler =>
  ({ cities }) =>
    Response.json(
      packet(cities === 'all' ? metadata.map((city) => city.id) : [cities], venues, metadata),
      {
        headers: { ETag: `"${cities}-1"` },
      },
    );
const names = (catalogue: Catalogue) => catalogue.venues.map((row) => row.name).sort();
const settle = () => new Promise<void>((resolve) => setImmediate(resolve));
async function waitFor(check: () => boolean) {
  for (let attempt = 0; !check(); attempt++) {
    assert.ok(attempt < 500, 'condition not reached');
    await new Promise((resolve) => setTimeout(resolve, 2));
  }
}

test('the selected city is usable before any other city is requested', async () => {
  let releaseOthers!: () => void;
  const others = new Promise<void>((resolve) => {
    releaseOthers = resolve;
  });
  const h = harness(serve(), { idle: () => others });
  const published = await h.loader.refresh();
  assert.deepEqual(
    h.requests.map((request) => request.cities),
    ['oslo'],
  );
  assert.equal(h.requests[0].background, false);
  assert.deepEqual(names(published), ['Grünerløkka Bar', 'Oslo Pub']);
  assert.equal(h.loader.complete, false);
  releaseOthers();
  const all = await h.loader.settled();
  assert.deepEqual(
    h.requests.map((request) => [request.cities, request.background]),
    [
      ['oslo', false],
      ['gothenburg', true],
      ['lund', true],
    ],
  );
  assert.deepEqual(names(all), names(packet(['oslo', 'gothenburg', 'lund'], world) as Catalogue));
  assert.equal(h.loader.complete, true);
  assert.deepEqual(
    all.beerTypes?.map((beer) => beer.id),
    published.beerTypes?.map((beer) => beer.id),
  );
});

test('a slow or failing city never holds back prices for the selected city', async () => {
  const h = harness((request) =>
    request.cities === 'gothenburg' ? new Promise<Response>(() => {}) : serve()(request),
  );
  const published = await h.loader.refresh();
  assert.deepEqual(names(published), ['Grünerløkka Bar', 'Oslo Pub']);
  await settle();
  assert.equal(h.loader.complete, false);
});

test('selecting another city loads it immediately instead of after the background queue', async () => {
  let release!: () => void;
  const h = harness(serve(), {
    idle: () =>
      new Promise<void>((resolve) => {
        release = resolve;
      }),
  });
  await h.loader.refresh();
  h.loader.prioritize('lund');
  await waitFor(() => names(h.loader.catalogue).includes('Lund Nation'));
  assert.deepEqual(
    h.requests.map((request) => [request.cities, request.background]),
    [
      ['oslo', false],
      ['lund', false],
    ],
  );
  assert.ok(names(h.loader.catalogue).includes('Lund Nation'));
  release();
  await settle();
  release();
  await h.loader.settled();
  // Lund is not requested again by the background pass.
  assert.equal(h.requests.filter((request) => request.cities === 'lund').length, 1);
});

test('saved cities show first and unchanged cities refresh with a 304, not a second download', async () => {
  const first = harness(serve());
  await first.loader.refresh({ all: true });
  await settle();
  const h = harness(({ cities, etag }) =>
    etag === `"${cities}-1"` ? new Response(null, { status: 304 }) : serve()({ cities } as never),
  );
  for (const [key, value] of first.stored) h.stored.set(key, value);
  await h.loader.restoreSaved();
  assert.deepEqual(names(h.loader.catalogue), ['Grünerløkka Bar', 'Oslo Pub']);
  assert.equal(h.loader.syncedAt, 0, 'saved prices are not called synced');
  await h.loader.refresh({ all: true });
  assert.deepEqual(names(h.loader.catalogue), names(first.loader.catalogue));
  assert.ok(h.requests.every((request) => request.etag === `"${request.cities}-1"`));
  assert.ok(h.loader.syncedAt > 0);
  assert.deepEqual(h.writes, [], 'unchanged cities are not encoded and saved again');
});

test('a city packet replaces only its own city: corrections and removals win there, others stay', async () => {
  let venues = world;
  const h = harness(({ cities }) => serve(venues)({ cities } as never));
  await h.loader.refresh({ all: true });
  venues = world.filter((row) => row.name !== 'Oslo Pub');
  await h.loader.refresh();
  assert.deepEqual(
    names(h.loader.catalogue),
    ['Göteborg Ölhall', 'Grünerløkka Bar', 'Lund Nation'].sort(),
  );
  await settle();
  const saved = h.stored.get(cityCatalogueKey('oslo')) as Catalogue;
  assert.deepEqual(
    saved.venues.map((row) => row.name),
    ['Grünerløkka Bar'],
  );
});

test('withdrawn city coverage removes its prices and its saved copy', async () => {
  let metadata = coverage;
  const h = harness(({ cities }) => serve(world, metadata)({ cities } as never));
  await h.loader.refresh({ all: true });
  metadata = coverage.filter((city) => city.id !== 'lund');
  await h.loader.refresh();
  assert.ok(!names(h.loader.catalogue).includes('Lund Nation'));
  await settle();
  assert.equal(h.stored.get(cityCatalogueKey('lund')), null);
  assert.equal(h.loader.complete, true);
});

test('invalid or mismatched packets never replace usable prices', async () => {
  let broken = false;
  const h = harness((request) =>
    broken
      ? Response.json(packet(['gothenburg'], world), { headers: { ETag: '"bad"' } })
      : serve()(request),
  );
  await h.loader.refresh({ all: true });
  const before = h.loader.catalogue;
  broken = true;
  await assert.rejects(h.loader.refresh(), /Invalid catalogue venue city/);
  await h.loader.settled();
  assert.deepEqual(names(h.loader.catalogue), names(before));
  broken = false;
  // The rejected validator is not remembered.
  await h.loader.refresh();
  assert.equal(h.requests.filter((request) => request.cities === 'oslo').at(-1)?.etag, '"oslo-1"');
});

test('a damaged saved city answered with 304 is downloaded again unconditionally', async () => {
  const h = harness(({ cities, etag }) =>
    etag ? new Response(null, { status: 304 }) : serve()({ cities } as never),
  );
  h.stored.set(cityCatalogueKey('oslo'), {
    version: 2,
    city: 'oslo',
    currencies: 'NOK,SEK,DKK,EUR,GBP',
    etag: '"oslo-1"',
    ...response,
    venues: [{ id: 'oslo-broken' }],
  });
  await h.loader.refresh();
  assert.deepEqual(
    h.requests.slice(0, 2).map((request) => request.etag),
    ['"oslo-1"', undefined],
  );
  assert.deepEqual(names(h.loader.catalogue), ['Grünerløkka Bar', 'Oslo Pub']);
});

for (const action of ['select', 'venue link'] as const)
  test(`an offline startup restores another saved city through ${action} without a refresh`, async () => {
    const h = harness(() => {
      throw new Error('Offline startup must not request the network');
    });
    for (const city of ['oslo', 'gothenburg'])
      h.stored.set(cityCatalogueKey(city), {
        version: 2,
        city,
        currencies: 'NOK,SEK,DKK,EUR,GBP',
        ...packet([city], world),
      });
    await h.loader.restoreSaved();
    assert.deepEqual(names(h.loader.catalogue), ['Grünerløkka Bar', 'Oslo Pub']);
    if (action === 'select') {
      h.loader.prioritize('gothenburg');
      await waitFor(() => names(h.loader.catalogue).includes('Göteborg Ölhall'));
    } else await h.loader.ensure('gothenburg');
    assert.deepEqual(names(h.loader.catalogue), ['Grünerløkka Bar', 'Göteborg Ölhall', 'Oslo Pub']);
    assert.deepEqual(h.requests, []);
  });

test('an offline upgrade keeps the whole saved catalogue from the previous version', async () => {
  const h = harness(() => {
    throw new TypeError('Failed to fetch');
  });
  h.stored.set(LEGACY_CATALOGUE_KEY, packet(['oslo', 'gothenburg', 'lund'], world));
  await assert.rejects(h.loader.refresh(), /Failed to fetch/);
  await h.loader.settled();
  assert.deepEqual(
    names(h.loader.catalogue),
    names(packet(['oslo', 'gothenburg', 'lund'], world) as Catalogue),
  );
  await settle();
  assert.ok(h.stored.has(cityCatalogueKey('lund')), 'migrated per city');
  assert.notEqual(h.stored.get(LEGACY_CATALOGUE_KEY), null, 'kept until the network confirms');
});

test('the old whole-world copy is removed once every city has its own saved record', async () => {
  const h = harness(serve());
  h.stored.set(LEGACY_CATALOGUE_KEY, packet(['oslo'], world));
  await h.loader.refresh({ all: true });
  await settle();
  assert.equal(h.stored.get(LEGACY_CATALOGUE_KEY), null);
});

test('a saved city that is no longer published falls back to full coverage', async () => {
  const h = harness((request) =>
    request.cities === 'oslo'
      ? Response.json({ error: 'Unknown city' }, { status: 400 })
      : serve()(request),
  );
  const published = await h.loader.refresh();
  assert.deepEqual(h.requests[1].cities, 'all');
  assert.equal(published.venues.length, world.length);
});

test('per-city beer vocabularies merge into one list with every menu label', () => {
  assert.deepEqual(
    mergeBeerTypes([
      [{ id: 'pils', name: 'Pilsner', aliases: ['Pils'] }],
      [
        { id: 'pils', name: 'Pilsner', aliases: ['Pilsner', 'Lager pils'] },
        { id: 'ipa', name: 'IPA', aliases: [] },
      ],
    ]),
    [
      { id: 'ipa', name: 'IPA', aliases: [] },
      { id: 'pils', name: 'Pilsner', aliases: ['Lager pils', 'Pils'] },
    ],
  );
});

// ---------------------------------------------------------------------------
// Regressions from the full-change review

function savedCity(city: string, etag?: string) {
  return {
    version: 2,
    city,
    currencies: 'NOK,SEK,DKK,EUR,GBP',
    ...(etag ? { etag } : {}),
    ...packet([city], world),
  };
}
const unchanged: Handler = ({ cities, etag }) =>
  etag === `"${cities}-1"` ? new Response(null, { status: 304 }) : serve()({ cities } as never);

test('storage reads that answer in time never count as stuck, so saved validators keep working', async () => {
  const h = harness(unchanged, {
    // Realistic storage answers in a few milliseconds.
    read: (key) =>
      new Promise((resolve) =>
        setTimeout(() => resolve(h.stored.has(key) ? structuredClone(h.stored.get(key)) : null), 5),
      ),
    // A busy start: the background passes run well after the 300 ms patience.
    idle: () => new Promise((resolve) => setTimeout(resolve, 350)),
  });
  for (const city of ['oslo', 'gothenburg', 'lund'])
    h.stored.set(cityCatalogueKey(city), savedCity(city, `"${city}-1"`));
  await h.loader.refresh({ all: true });
  assert.deepEqual(
    h.requests.map((request) => [request.cities, request.etag]),
    [
      ['oslo', '"oslo-1"'],
      ['gothenburg', '"gothenburg-1"'],
      ['lund', '"lund-1"'],
    ],
    'every saved city refreshes with its own validator',
  );
  assert.deepEqual(h.writes, [], 'nothing is downloaded, parsed or saved again');
});

test('a storage read that is really stuck stops holding back the network', async () => {
  const h = harness(unchanged, {
    read: (key) =>
      key === cityCatalogueKey('oslo')
        ? new Promise(() => {})
        : Promise.resolve(h.stored.has(key) ? structuredClone(h.stored.get(key)) : null),
  });
  const started = Date.now();
  const published = await h.loader.refresh();
  assert.ok(Date.now() - started < 1500, 'the selected city did not wait for storage');
  assert.deepEqual(names(published), ['Grünerløkka Bar', 'Oslo Pub']);
  assert.equal(h.requests[0].etag, undefined);
});

test('an offline start restores every saved city, the selected one first, without the network', async () => {
  const restored: string[] = [];
  let releaseRest!: () => void;
  const rest = new Promise<void>((resolve) => {
    releaseRest = resolve;
  });
  const h = harness(
    () => {
      throw new Error('Offline startup must not request the network');
    },
    {
      initialCity: async () => 'gothenburg',
      idle: () => rest,
    },
  );
  for (const city of ['oslo', 'gothenburg', 'lund'])
    h.stored.set(cityCatalogueKey(city), savedCity(city));
  h.loader.subscribe(() => {
    for (const row of h.loader.catalogue.venues)
      if (!restored.includes(row.city!)) restored.push(row.city!);
  });
  await h.loader.restoreSaved();
  assert.deepEqual(restored, ['gothenburg'], 'the saved selected city shows first');
  assert.equal(h.loader.getStatus().working, true, 'the other saved cities are still coming');
  releaseRest();
  await h.loader.settled();
  assert.deepEqual(restored.sort(), ['gothenburg', 'lund', 'oslo']);
  assert.deepEqual(h.requests, []);
  assert.deepEqual(h.loader.getStatus(), {
    working: false,
    missing: [],
    failed: [],
    priority: 'gothenburg',
    prioritySynced: false,
  });
});

test('an offline start with a city that was never saved settles as incomplete instead of loading forever', async () => {
  const h = harness(() => {
    throw new Error('Offline startup must not request the network');
  });
  h.stored.set(cityCatalogueKey('oslo'), savedCity('oslo'));
  await h.loader.restoreSaved();
  await h.loader.settled();
  const status = h.loader.getStatus();
  assert.equal(status.working, false);
  assert.deepEqual(status.missing, ['gothenburg', 'lund']);
});

test('a failed background city is reported as failed, not as still loading or missing a venue', async () => {
  const h = harness((request) =>
    request.cities === 'lund' ? new Response('down', { status: 503 }) : serve()(request),
  );
  await h.loader.refresh({ all: true });
  assert.deepEqual(h.loader.getStatus(), {
    working: false,
    missing: ['lund'],
    failed: ['lund'],
    priority: 'oslo',
    prioritySynced: true,
  });
});

test('a failed city is retried by the next refresh and its failure clears on success', async () => {
  let down = true;
  const h = harness((request) =>
    down && request.cities === 'lund' ? new Response('down', { status: 503 }) : serve()(request),
  );
  await h.loader.refresh({ all: true });
  assert.deepEqual(h.loader.getStatus().failed, ['lund']);
  down = false;
  await h.loader.refresh({ all: true });
  assert.deepEqual(h.loader.getStatus().failed, []);
  assert.deepEqual(h.loader.getStatus().missing, []);
  assert.ok(names(h.loader.catalogue).includes('Lund Nation'));
});

test('a selected-city failure stays reported after other cities publish fresh prices', async () => {
  const h = harness((request) =>
    request.cities === 'oslo' ? new Response('down', { status: 503 }) : serve()(request),
  );
  h.stored.set(cityCatalogueKey('oslo'), savedCity('oslo'));
  await assert.rejects(h.loader.refresh(), /Catalogue unavailable/);
  await h.loader.settled();
  assert.ok(names(h.loader.catalogue).includes('Oslo Pub'), 'saved Oslo prices remain usable');
  assert.ok(names(h.loader.catalogue).includes('Lund Nation'));
  const status = h.loader.getStatus();
  assert.deepEqual(status.failed, ['oslo']);
  assert.equal(status.prioritySynced, false);
});

test('a venue link opened before any refresh loads its city with the selected one, not after the queue', async () => {
  let releaseIdle!: () => void;
  const h = harness(serve(), {
    idle: () =>
      new Promise<void>((resolve) => {
        releaseIdle = resolve;
      }),
  });
  // Cold start: the link resolves its city before Query starts the first refresh.
  await h.loader.ensure('lund');
  assert.equal(h.requests.length, 0, 'no network before the refresh starts (or while offline)');
  await h.loader.refresh();
  await waitFor(() => names(h.loader.catalogue).includes('Lund Nation'));
  assert.deepEqual(
    h.requests.map((request) => [request.cities, request.background]),
    [
      ['lund', false],
      ['oslo', false],
    ],
  );
  assert.equal(h.loader.getStatus().priority, 'oslo', 'the selection does not change');
  releaseIdle();
  await settle();
  releaseIdle();
  await h.loader.settled();
  assert.equal(h.requests.filter((request) => request.cities === 'lund').length, 1);
});

test('the background pass never requests the selected city again after waiting for idle time', async () => {
  let finishOslo!: () => void;
  const osloAnswered = new Promise<void>((resolve) => {
    finishOslo = resolve;
  });
  const h = harness(
    async (request) => {
      if (request.cities === 'oslo') await osloAnswered;
      return serve()(request);
    },
    {
      // Idle time ends only after the selected city finished loading.
      idle: async () => {
        await refreshed;
      },
    },
  );
  // Saved Oslo reveals coverage while its network request is still running.
  h.stored.set(cityCatalogueKey('oslo'), savedCity('oslo'));
  const refreshed: Promise<unknown> = h.loader.refresh();
  await waitFor(() => names(h.loader.catalogue).includes('Oslo Pub'));
  finishOslo();
  await refreshed;
  await h.loader.settled();
  assert.deepEqual(
    h.requests.map((request) => request.cities),
    ['oslo', 'gothenburg', 'lund'],
  );
});

test('a failed offline save is retried on the next unchanged refresh, and errors aggregate per city', async () => {
  let failOslo = true;
  const reports: (string | undefined)[] = [];
  const h = harness(unchanged, {
    saved: (error) => reports.push(error ? String((error as Error).message) : undefined),
  });
  const write = h.loader['deps'].write;
  h.loader['deps'].write = async (key, value) => {
    if (failOslo && key === cityCatalogueKey('oslo')) throw new Error('Disk full');
    return write(key, value);
  };
  await h.loader.refresh({ all: true });
  await settle();
  assert.equal(h.stored.has(cityCatalogueKey('oslo')), false);
  // Gothenburg and Lund saved after Oslo failed: Oslo still lacks its offline copy.
  assert.deepEqual(reports, ['Disk full', 'Disk full', 'Disk full']);
  failOslo = false;
  await h.loader.refresh({ all: true });
  await settle();
  assert.ok(h.stored.has(cityCatalogueKey('oslo')), 'the unchanged packet is saved on 304');
  assert.equal(reports.at(-1), undefined);
  assert.ok(
    h.requests.filter((request) => request.cities === 'oslo').at(-1)?.etag,
    'the retry did not download Oslo again',
  );
  // Saved once; the following unchanged refresh does not save it again.
  const writes = h.writes.length;
  await h.loader.refresh({ all: true });
  await settle();
  assert.equal(h.writes.length, writes);
});
