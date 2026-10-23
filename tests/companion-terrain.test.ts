import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { classifyTerrainTile, TerrainContact, type TerrainTile } from '@gaute/companion-engine';
import { VectorTerrainProvider, decodeTerrainTile } from '@gaute/companion-engine/terrain';

test('the Protomaps v4 fixture decodes water and bridge geometry from the downloaded map format', () => {
  // OSM-derived Protomaps 2026-10-19, z14/8681/4766; attribution in THIRD_PARTY_NOTICES.json.
  const tile = decodeTerrainTile(readFileSync('tests/fixtures/oslo-terrain.mvt'));
  assert.equal(tile.water.length, 5);
  assert.equal(tile.bridges.length, 21);
});

const ring = (left: number, top: number, right: number, bottom: number) => [
  { x: left, y: top },
  { x: right, y: top },
  { x: right, y: bottom },
  { x: left, y: bottom },
  { x: left, y: top },
];
const water: TerrainTile = {
  extent: 1000,
  water: [[ring(100, 100, 900, 900), ring(400, 400, 600, 600)]],
  bridges: [
    {
      lines: [
        [
          { x: 100, y: 250 },
          { x: 900, y: 250 },
        ],
      ],
      halfWidth: 5,
    },
  ],
};
const ocean: TerrainTile = { extent: 4096, water: [[ring(-4, -4, 4100, 4100)]], bridges: [] };
const point = { latitude: 57.707, longitude: 11.95 };

test('water polygons preserve islands, shores and bridges over water', () => {
  assert.equal(classifyTerrainTile(water, { x: 300, y: 300 }, 1).kind, 'water');
  assert.equal(classifyTerrainTile(water, { x: 500, y: 500 }, 1).kind, 'land');
  assert.equal(classifyTerrainTile(water, { x: 50, y: 300 }, 1).kind, 'land');
  assert.equal(classifyTerrainTile(water, { x: 500, y: 253 }, 1).kind, 'bridge');
  assert.equal(classifyTerrainTile(water, { x: 500, y: 256 }, 1).kind, 'water');
  assert.equal(classifyTerrainTile(water, { x: 105, y: 300 }, 2).clearance, 10);
  assert.equal(classifyTerrainTile(ocean, { x: 0, y: 0 }, 1).clearance, Infinity);
});

test('shoreline jitter and missing data cannot repeatedly toggle transport', () => {
  const contact = new TerrainContact();
  for (let now = 0; now < 2000; now += 100)
    contact.update({ kind: now % 200 ? 'land' : 'water', clearance: 1 }, now);
  assert.equal(contact.afloat, false);
  contact.update({ kind: 'water', clearance: 20 }, 2000);
  contact.update({ kind: 'water', clearance: 20 }, 2250);
  assert.equal(contact.afloat, true);
  contact.update({ kind: 'unknown', clearance: 0 }, 2400);
  contact.update({ kind: 'land', clearance: 1 }, 3000);
  assert.equal(contact.afloat, true);
  contact.update({ kind: 'land', clearance: 20 }, 3100);
  contact.update({ kind: 'land', clearance: 20 }, 3300);
  assert.equal(contact.afloat, false);
});

test('a bridge takes priority immediately without waiting on shoreline hysteresis', () => {
  const contact = new TerrainContact();
  contact.update({ kind: 'water', clearance: 30 }, 0);
  contact.update({ kind: 'water', clearance: 30 }, 250);
  assert.equal(contact.afloat, true);
  contact.update({ kind: 'bridge', clearance: Infinity }, 260);
  assert.equal(contact.afloat, false);
});

test('concurrent terrain reads share archive loading and decoding', async () => {
  let reads = 0,
    decodes = 0;
  const provider = new VectorTerrainProvider({
    sourceKey: () => 'one',
    tile: async () => {
      reads++;
      return new Uint8Array([1]);
    },
    decode: () => {
      decodes++;
      return ocean;
    },
  });
  try {
    const values = await Promise.all([
      provider.sample(point, 14),
      provider.sample(point, 14),
      provider.sample(point, 14),
    ]);
    assert.ok(values.every((x) => x.kind === 'water'));
    await provider.sample(point, 14);
    assert.equal(reads, 1);
    assert.equal(decodes, 1);
  } finally {
    provider.dispose();
  }
});

test('a stationary avatar reuses terrain classification instead of rescanning geometry every tick', async () => {
  let geometryReads = 0;
  const tile = new Proxy(ocean, {
    get(target, key, receiver) {
      if (key === 'water') geometryReads++;
      return Reflect.get(target, key, receiver);
    },
  });
  const provider = new VectorTerrainProvider({
    sourceKey: () => 'one',
    tile: async () => new Uint8Array([1]),
    decode: () => tile,
  });
  try {
    const initial = await provider.sample(point, 14);
    const firstReads = geometryReads;
    assert.ok(firstReads > 0);
    for (let i = 0; i < 500; i++) assert.equal(await provider.sample(point, 14), initial);
    assert.equal(geometryReads, firstReads);
    await provider.sample({ ...point, longitude: point.longitude + 0.00001 }, 14);
    assert.ok(geometryReads > firstReads, 'moving must reclassify the new location');
  } finally {
    provider.dispose();
  }
});

test('stationary terrain results are invalidated when the map source changes', async () => {
  let source = 'water';
  const provider = new VectorTerrainProvider({
    sourceKey: () => source,
    tile: async () => new Uint8Array([1]),
    decode: () => (source === 'water' ? ocean : { extent: 4096, water: [], bridges: [] }),
  });
  try {
    assert.equal((await provider.sample(point, 14)).kind, 'water');
    source = 'land';
    assert.equal((await provider.sample(point, 14)).kind, 'land');
  } finally {
    provider.dispose();
  }
});
test('failed terrain reads back off, invalid coordinates do no work, and old tiles are evicted', async () => {
  let reads = 0,
    now = 0,
    available = false;
  const provider = new VectorTerrainProvider({
    sourceKey: () => 'one',
    clock: () => now,
    maxTiles: 2,
    tile: async () => {
      reads++;
      if (!available) throw Error('offline');
      return new Uint8Array([1]);
    },
    decode: () => ocean,
  });
  try {
    assert.equal((await provider.sample(point, 6)).kind, 'unknown');
    assert.equal((await provider.sample({ ...point, latitude: NaN }, 14)).kind, 'unknown');
    assert.equal(reads, 0);
    await provider.sample(point, 14);
    await provider.sample(point, 14);
    assert.equal(reads, 1);
    now = 31000;
    available = true;
    assert.equal((await provider.sample(point, 14)).kind, 'water');
    await provider.sample({ ...point, longitude: 12.05 }, 14);
    await provider.sample({ ...point, longitude: 12.15 }, 14);
    await provider.sample(point, 14);
    assert.equal(reads, 5);
  } finally {
    provider.dispose();
  }
});
test('terrain timeouts and disposal abort archive requests', async () => {
  let aborted = 0;
  const provider = new VectorTerrainProvider({
    sourceKey: () => 'one',
    timeoutMs: 15,
    tile: (_z, _x, _y, signal) =>
      new Promise((_resolve, reject) =>
        signal.addEventListener('abort', () => {
          aborted++;
          reject(Error('aborted'));
        }),
      ),
  });
  assert.equal((await provider.sample(point, 14)).kind, 'unknown');
  assert.equal(aborted, 1);
  const pending = provider.sample({ ...point, longitude: 12.05 }, 14);
  provider.dispose();
  assert.equal((await pending).kind, 'unknown');
  assert.equal(aborted, 2);
});
test('an old in-flight map cannot overwrite terrain after the archive version changes', async () => {
  let version = 'one';
  let resolveOld!: (bytes: Uint8Array) => void;
  const provider = new VectorTerrainProvider({
    sourceKey: () => version,
    tile: async () =>
      version === 'one' ? new Promise((resolve) => (resolveOld = resolve)) : new Uint8Array([2]),
    decode: (bytes) => (bytes[0] === 1 ? ocean : { extent: 4096, water: [], bridges: [] }),
  });
  try {
    const old = provider.sample(point, 14);
    version = 'two';
    assert.equal((await provider.sample(point, 14)).kind, 'land');
    resolveOld(new Uint8Array([1]));
    await old;
    assert.equal((await provider.sample(point, 14)).kind, 'land');
  } finally {
    provider.dispose();
  }
});
