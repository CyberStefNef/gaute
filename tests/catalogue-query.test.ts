import test from 'node:test';
import assert from 'node:assert/strict';
import { QueryClient } from '@tanstack/react-query';
import { catalogueOptions, catalogueQueryKey } from '../src/lib/catalogue-query';
import { clientCatalogue } from '../src/lib/client-catalogue';
import type { Catalogue } from '../src/lib/domain';
import { CITY_IDS } from '../src/lib/cities';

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

test('concurrent refreshes share one request and replace the saved catalogue including removals', async (t) => {
  const client = new QueryClient();
  let requests = 0;
  let saved: Catalogue | undefined;
  t.mock.method(globalThis, 'fetch', async (url: string) => {
    requests++;
    assert.equal(new URL(url).searchParams.get('full'), '1');
    assert.equal(new URL(url).searchParams.get('cities'), CITY_IDS.join(','));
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
