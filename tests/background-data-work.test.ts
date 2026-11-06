import test from 'node:test';
import assert from 'node:assert/strict';
import { replaceEqualDeep } from '@tanstack/react-query';
import { parseJsonInBackground, encodeJsonInBackground } from '../src/lib/cooperative-json';
import {
  finishSteps,
  runSteps,
  shareSteps,
  sortSteps,
  yieldToInput,
} from '../src/lib/cooperative-work';
import { clientCatalogue, clientCatalogueInBackground } from '../src/lib/client-catalogue';
import { searchVenues, searchVenuesInBackground } from '../src/lib/venue-search';
import { beerOptions, beerOptionsInBackground } from '../src/lib/beers';

test('CPU prefetch uses the browser idle scheduler and cancels a superseded waiting task', async (t) => {
  const keys = ['requestIdleCallback', 'cancelIdleCallback', 'document'];
  const descriptors = keys.map((key) => Object.getOwnPropertyDescriptor(globalThis, key));
  t.after(() => {
    for (const [i, key] of keys.entries()) {
      if (descriptors[i]) Object.defineProperty(globalThis, key, descriptors[i]!);
      else Reflect.deleteProperty(globalThis, key);
    }
  });
  let callback!: () => void;
  let cancelled = 0;
  Object.defineProperty(globalThis, 'document', { configurable: true, value: {} });
  Object.defineProperty(globalThis, 'requestIdleCallback', {
    configurable: true,
    value: (next: () => void, options: { timeout: number }) => {
      assert.equal(options.timeout, 50);
      callback = next;
      return 42;
    },
  });
  Object.defineProperty(globalThis, 'cancelIdleCallback', {
    configurable: true,
    value: (id: number) => {
      assert.equal(id, 42);
      cancelled++;
    },
  });
  let resumed = false;
  const pending = yieldToInput().then(() => {
    resumed = true;
  });
  await Promise.resolve();
  assert.equal(resumed, false);
  callback();
  await pending;
  assert.equal(resumed, true);
  const controller = new AbortController();
  const waiting = yieldToInput(controller.signal);
  controller.abort();
  await assert.rejects(waiting, { name: 'AbortError' });
  assert.equal(cancelled, 1);
});

test('native CPU work yields on a timer so storage replies are not starved', async (t) => {
  const keys = ['requestIdleCallback', 'document'];
  const descriptors = keys.map((key) => Object.getOwnPropertyDescriptor(globalThis, key));
  t.after(() => {
    for (const [i, key] of keys.entries()) {
      if (descriptors[i]) Object.defineProperty(globalThis, key, descriptors[i]!);
      else Reflect.deleteProperty(globalThis, key);
    }
  });
  // React Native exposes requestIdleCallback without a document.
  Reflect.deleteProperty(globalThis, 'document');
  Object.defineProperty(globalThis, 'requestIdleCallback', {
    configurable: true,
    value: () => assert.fail('Native work must not wait for idle callbacks.'),
  });
  await yieldToInput();
});

test('background JSON decoding preserves Unicode across chunks and JSON property semantics', async () => {
  for (const offset of [8180, 8181, 8182, 8183, 8190]) {
    const text = JSON.stringify({
      pad: 'x'.repeat(offset),
      name: '🍺 København · Göteborg · Å',
      values: [null, true, -1.2e8],
    });
    assert.deepEqual(await parseJsonInBackground(text), JSON.parse(text));
  }
  const special = '{"__proto__":{"polluted":true},"constructor":"bar","venues":[]}';
  const parsed = (await parseJsonInBackground(special)) as object;
  assert.deepEqual(parsed, JSON.parse(special));
  assert.equal(Object.getPrototypeOf(parsed), Object.prototype);
  for (const text of ['{"venues":[', '{"venues":[],}', '{"a":1} {"a":2}', ''])
    await assert.rejects(parseJsonInBackground(text));
});

test('background catalogue encoding matches JSON.stringify, including omitted and array values', async () => {
  const value = {
    source: '🍺',
    fetchedAt: '2026-10-23',
    ignored: undefined,
    venues: [undefined, null, { name: 'A', price: NaN }],
    cities: [],
  };
  assert.equal(await encodeJsonInBackground(value), JSON.stringify(value));
});

test('batched JSON decoding keeps native grammar, duplicate keys and malformed-container behavior', async () => {
  const valid = [
    'null',
    'true',
    '-1.2e+3',
    '"🍺\\n"',
    '[]',
    '{}',
    ' { "venues" : [{"nested":[1,{"a":"\\\" \\\\ ] } ,"}]}], "a":2, "a":3 } ',
    '{"venues":[],"__proto__":1,"__proto__":null,"constructor":true}',
    '[[],{},[1,2],"\\uD83C\\uDF7A",null,false]',
  ];
  const invalid = [
    '',
    ' ',
    '[,]',
    '[1,]',
    '{"x":1,}',
    '{x:1}',
    '{"x" 1}',
    '{"x":}',
    '{"x":[1,2}}',
    '[{]',
    '[[1,2]}',
    '{"x":true false}',
    '[01]',
    '[+1]',
    '[NaN]',
    '[Infinity]',
    '[undefined]',
    '[1 2]',
    '{"x":"\\q"}',
    '{"x":"a\tb"}',
    '[] []',
    '{}x',
    '\ufeff{}',
    '["unterminated]',
    '[' + Array(64).fill('1').join(',') + ',]',
    '[' + JSON.stringify('x'.repeat(8192)) + ', ]',
  ];
  let seed = 73;
  const source = '{"venues":[{"id":"a","nested":[1,true,null,"x\\\"y"]}],"cities":[]}';
  const mutations: string[] = [];
  for (let i = 0; i < 400; i++) {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
    const index = seed % source.length;
    const token = ['}', ']', '"', '\\', ',', ':', 'x', ' ', '\n', '0'][i % 10];
    mutations.push(source.slice(0, index) + token + source.slice(index + 1));
  }
  for (const text of [...valid, ...invalid, ...mutations]) {
    let expected: unknown;
    try {
      expected = JSON.parse(text);
    } catch {
      await assert.rejects(parseJsonInBackground(text), { name: 'SyntaxError' });
      continue;
    }
    assert.deepEqual(await parseJsonInBackground(text), expected, text);
  }
});

test('large background jobs allow input turns and cancellation stops their remaining work', async () => {
  let processed = 0,
    turns = 0;
  const controller = new AbortController();
  function* work(): Generator<void, number> {
    for (let i = 0; i < 100_000; i++) {
      processed++;
      yield;
    }
    return processed;
  }
  const pending = runSteps(work(), controller.signal, async () => {
    turns++;
    if (turns === 3) controller.abort();
  });
  assert.equal(processed, 0, 'The caller returns before any CPU processing');
  await assert.rejects(pending, { name: 'AbortError' });
  assert.ok(processed > 0 && processed < 100_000);
  const atAbort = processed;
  await new Promise<void>((resolve) => setImmediate(resolve));
  assert.equal(processed, atAbort);
});

test('background sorting is stable and structural sharing preserves unchanged branches', () => {
  const rows = Array.from({ length: 3000 }, (_, id) => ({ id, price: id % 17 }));
  const compare = (a: (typeof rows)[number], b: (typeof rows)[number]) => a.price - b.price;
  assert.deepEqual(finishSteps(sortSteps(rows, compare)), rows.toSorted(compare));
  assert.deepEqual(finishSteps(sortSteps(rows, () => NaN)), rows);
  const old = {
    venues: [
      { id: 'a', offers: [] },
      { id: 'b', offers: [{ price: 50 }] },
    ],
  };
  const changed = {
    venues: [
      { id: 'a', offers: [] },
      { id: 'b', offers: [{ price: 60 }] },
    ],
  };
  const shared = finishSteps(shareSteps(old, changed));
  assert.deepEqual(shared, replaceEqualDeep(old, changed));
  assert.equal(shared.venues[0], old.venues[0]);
  assert.notEqual(shared.venues[1], old.venues[1]);
  assert.equal(finishSteps(shareSteps(old, structuredClone(old))), old);
});

test('prefetched catalogue validation and projections keep the complete synchronous results', async () => {
  const packet = {
    fetchedAt: '2026-10-23T00:00:00Z',
    source: 'Test',
    venues: Array.from({ length: 1600 }, (_, i) => ({
      id: 'bar-' + i,
      name: 'Bar ' + i,
      address: 'Oslo',
      city: 'oslo',
      latitude: null,
      longitude: null,
      offers: [
        {
          id: 'offer-' + i,
          beer: i % 2 ? 'Frydenlund Pilsner' : 'Ringnes Pils',
          condition: 'Regular',
          checkedAt: '2026-10-22',
          ml: 500,
          price: 50 + (i % 20),
        },
      ],
    })),
  };
  const signal = new AbortController().signal;
  let inputTurns = 0;
  const input = setInterval(() => inputTurns++, 0);
  try {
    const catalogue = await clientCatalogueInBackground(packet, signal);
    assert.deepEqual(catalogue, clientCatalogue(packet));
    const options = { query: 'Bar', date: new Date('2026-10-23T12:00:00Z'), preferredCity: 'oslo' };
    assert.deepEqual(
      await searchVenuesInBackground(catalogue.venues, options, signal),
      searchVenues(catalogue.venues, options),
    );
    assert.deepEqual(
      await beerOptionsInBackground(catalogue.venues, catalogue.beerTypes ?? [], signal),
      beerOptions(catalogue.venues, catalogue.beerTypes),
    );
    assert.ok(inputTurns > 2, 'Input/timer turns run while the large job is still being prepared');
    const cancelled = new AbortController();
    cancelled.abort();
    await assert.rejects(clientCatalogueInBackground(packet, cancelled.signal), {
      name: 'AbortError',
    });
  } finally {
    clearInterval(input);
  }
});
