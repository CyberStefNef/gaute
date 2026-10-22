import test from 'node:test';
import assert from 'node:assert/strict';
import { QueryClient } from '@tanstack/react-query';
import { CatalogueWriter, catalogueOptions, catalogueQueryKey } from '../src/lib/catalogue-query';
import { clientCatalogue } from '../src/lib/client-catalogue';
import type { Catalogue } from '../src/lib/domain';

const response: Catalogue = { fetchedAt: '2026-10-19T00:00:00Z', source: 'Server', venues: [] };
const previous = clientCatalogue({
  ...response,
  venues: [
    {
      id: 'removed',
      name: 'Removed bar',
      address: 'Oslo',
      latitude: null,
      longitude: null,
      offers: [],
    },
  ],
});

for (const firstFails of [false, true])
  test(`offline catalogue writes preserve response order after a ${firstFails ? 'failed' : 'slow'} write`, async () => {
    let finishFirst!: () => void;
    const pending = new Promise<void>((resolve) => {
      finishFirst = resolve;
    });
    const started: string[] = [];
    const saved: string[] = [];
    const writer = new CatalogueWriter(
      async (catalogue) => {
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

for (const idleAvailable of [false, true])
  test(`prices are published before synchronous persistence work ${idleAvailable ? 'while idle' : 'in the timer fallback'}`, async (t) => {
    const original = Object.getOwnPropertyDescriptor(globalThis, 'requestIdleCallback');
    let idle: (() => void) | undefined;
    let timeout: number | undefined;
    Object.defineProperty(globalThis, 'requestIdleCallback', {
      configurable: true,
      value: idleAvailable
        ? (callback: () => void, options: IdleRequestOptions) => {
            idle = callback;
            timeout = options.timeout;
            return 1;
          }
        : undefined,
    });
    t.after(() => {
      if (original) Object.defineProperty(globalThis, 'requestIdleCallback', original);
      else Reflect.deleteProperty(globalThis, 'requestIdleCallback');
    });
    if (!idleAvailable) t.mock.timers.enable({ apis: ['setTimeout'] });
    const client = new QueryClient({ defaultOptions: { queries: { gcTime: Infinity } } });
    t.after(() => client.clear());
    t.mock.method(globalThis, 'fetch', async () => Response.json(response));
    let started = false;
    let pending: Promise<void> | undefined;
    const writer = new CatalogueWriter(async () => {
      started = true;
      JSON.stringify(response);
    });
    const catalogue = await client.fetchQuery(
      catalogueOptions('https://gaute.beer', (value) => (pending = writer.save(value))),
    );
    assert.equal(client.getQueryData(catalogueQueryKey), catalogue);
    assert.equal(started, false, 'The query must settle before synchronous storage work starts');
    assert.ok(pending);
    if (idleAvailable) {
      assert.equal(timeout, 1000, 'Offline saving cannot wait indefinitely for idle time');
      assert.ok(idle);
      idle();
    } else t.mock.timers.tick(0);
    await pending;
    assert.equal(started, true);
  });

test('concurrent refreshes share one request and replace the saved catalogue including removals', async (t) => {
  const client = new QueryClient();
  let requests = 0;
  let saved: Catalogue | undefined;
  t.mock.method(globalThis, 'fetch', async (url: string) => {
    requests++;
    assert.equal(new URL(url).searchParams.get('full'), '1');
    assert.equal(new URL(url).searchParams.get('cities'), 'all');
    return Response.json(response);
  });
  const options = catalogueOptions('https://gaute.beer', async (catalogue) => {
    saved = catalogue;
  });
  client.setQueryData(catalogueQueryKey, previous, { updatedAt: 0 });
  try {
    const [a, b] = await Promise.all([client.fetchQuery(options), client.fetchQuery(options)]);
    assert.equal(requests, 1);
    assert.equal(a, b);
    assert.deepEqual(saved?.venues, []);
    assert.deepEqual(client.getQueryData(catalogueQueryKey), saved);
    await client.fetchQuery(options);
    assert.equal(requests, 1, 'Fresh data is reused without a request');
  } finally {
    client.clear();
  }
});

test('downloaded prices become usable while offline persistence is still pending', async (t) => {
  const client = new QueryClient();
  let finishSave!: () => void;
  const pendingSave = new Promise<void>((resolve) => {
    finishSave = resolve;
  });
  t.mock.method(globalThis, 'fetch', async () => Response.json(response));
  try {
    const request = client.fetchQuery(catalogueOptions('https://gaute.beer', () => pendingSave));
    const available = await Promise.race([
      request.then(() => true),
      new Promise<boolean>((resolve) => setImmediate(() => resolve(false))),
    ]);
    assert.equal(available, true, 'Rendering prices must not wait for a native storage write');
    assert.deepEqual(client.getQueryData<Catalogue>(catalogueQueryKey)?.venues, []);
    assert.equal(client.isFetching({ queryKey: catalogueQueryKey }), 0);
  } finally {
    finishSave();
    client.clear();
  }
});

test('an offline persistence failure does not discard a successful price download', async (t) => {
  const client = new QueryClient();
  let requests = 0;
  t.mock.method(globalThis, 'fetch', async () => {
    requests++;
    return Response.json(response);
  });
  try {
    const catalogue = await client.fetchQuery({
      ...catalogueOptions('https://gaute.beer', async () => {
        throw new Error('Storage full');
      }),
      retryDelay: 0,
    });
    assert.deepEqual(catalogue.venues, []);
    assert.equal(requests, 1, 'Storage failures must not retry the network request');
    assert.equal(client.getQueryData(catalogueQueryKey), catalogue);
  } finally {
    client.clear();
  }
});

test('failed refreshes retry with Query while preserving the last usable offline catalogue', async (t) => {
  const client = new QueryClient();
  let requests = 0;
  let writes = 0;
  t.mock.method(globalThis, 'fetch', async () => {
    requests++;
    return Response.json({}, { status: 503 });
  });
  const options = catalogueOptions('https://gaute.beer', async () => {
    writes++;
  });
  client.setQueryData(catalogueQueryKey, previous, { updatedAt: 0 });
  try {
    await assert.rejects(client.fetchQuery({ ...options, retryDelay: 0 }), /Catalogue unavailable/);
    assert.equal(requests, 3);
    assert.equal(writes, 0);
    assert.deepEqual(client.getQueryData(catalogueQueryKey), previous);
  } finally {
    client.clear();
  }
});

test('invalid remote data never overwrites the offline catalogue', async (t) => {
  const client = new QueryClient();
  let writes = 0;
  t.mock.method(globalThis, 'fetch', async () => Response.json({ venues: [null] }));
  client.setQueryData(catalogueQueryKey, previous, { updatedAt: 0 });
  try {
    await assert.rejects(
      client.fetchQuery({
        ...catalogueOptions('https://gaute.beer', async () => {
          writes++;
        }),
        retry: false,
      }),
      /Invalid catalogue/,
    );
    assert.equal(writes, 0);
    assert.deepEqual(client.getQueryData(catalogueQueryKey), previous);
  } finally {
    client.clear();
  }
});

test('Query cancellation aborts the catalogue request before writing offline storage', async (t) => {
  const client = new QueryClient();
  let signal: AbortSignal | undefined;
  let writes = 0;
  t.mock.method(globalThis, 'fetch', (_url: unknown, init: RequestInit) => {
    signal = init.signal!;
    return new Promise((_resolve, reject) =>
      signal!.addEventListener('abort', () => reject(signal!.reason), { once: true }),
    );
  });
  const request = client.fetchQuery(
    catalogueOptions('https://gaute.beer', async () => {
      writes++;
    }),
  );
  const rejected = assert.rejects(request);
  await client.cancelQueries({ queryKey: catalogueQueryKey });
  await rejected;
  assert.equal(signal?.aborted, true);
  assert.equal(writes, 0);
  client.clear();
});
