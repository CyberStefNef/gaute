import test from 'node:test';
import assert from 'node:assert/strict';
import type { PMTiles } from 'pmtiles';
import { CITY_IDS } from '../src/lib/cities';
import { createMapDownloads, type MapFiles, type SavedMaps } from '../src/lib/map-downloads';
import { parseMapManifest, resourcePath } from '../src/lib/map-download-schema';

function manifest(version: string, cities: readonly string[] = CITY_IDS) {
  const file = (name: string) => ({
    path: `releases/${version}/${name}`,
    bytes: 10,
    sha256: 'a'.repeat(64),
  });
  return parseMapManifest({
    version,
    createdAt: '2026-10-19',
    resources: file('resources.zip'),
    overview: file('overview.pmtiles'),
    cities: Object.fromEntries(cities.map((id) => [id, file(id + '.pmtiles')])),
  });
}
function harness(initial?: SavedMaps) {
  let stored = initial;
  let offered = manifest('new');
  let fail = '';
  const present = new Set(
    initial
      ? ([
          initial.shared?.resources.path,
          initial.shared?.overview.path,
          ...Object.values(initial.cities).map((x) => x!.path),
        ].filter(Boolean) as string[])
      : [],
  );
  const downloaded: string[] = [];
  const removed: string[] = [];
  let requests = 0;
  const files: MapFiles = {
    load: async () => stored ?? null,
    save: async (value) => {
      if (fail === 'save' && value.cities.oslo?.path.includes('/new/')) throw Error('disk full');
      stored = structuredClone(value);
    },
    has: async (file) => present.has(file.path),
    hasResources: async (value) => present.has(value.resources.path),
    download: async (file, signal, progress) => {
      downloaded.push(file.path);
      if (fail === 'wait')
        await new Promise((_resolve, reject) =>
          signal.addEventListener('abort', () => reject(Error('aborted')), { once: true }),
        );
      if (fail === 'verify' && file.path.endsWith('oslo.pmtiles'))
        throw Error('The downloaded map could not be verified. Try again.');
      signal.throwIfAborted();
      present.add(file.path);
      progress(file.bytes);
    },
    extract: async () => {},
    remove: async (file) => {
      if (fail === 'remove') throw Error('Could not delete file');
      present.delete(file.path);
      removed.push(file.path);
    },
    removeResources: async (value) => {
      if (fail === 'remove-resources') throw Error('Could not delete resources');
      present.delete(value.resources.path);
      present.delete(value.overview.path);
      removed.push(value.resources.path);
    },
    archive: () => ({}) as PMTiles,
    sourceURL: (file, installed) => (installed ? 'local:' : 'remote:') + file.path,
    resourcesURL: (value, installed) => (installed ? 'local:' : 'remote:') + value.version,
  };
  const manager = createMapDownloads(files, (async () => {
    requests++;
    if (fail === 'manifest') throw Error('Network request failed');
    return Response.json(offered);
  }) as typeof fetch);
  return {
    manager,
    downloaded,
    removed,
    requests: () => requests,
    present,
    stored: () => stored,
    fail: (value: string) => {
      fail = value;
    },
    offer: (value: ReturnType<typeof manifest>) => {
      offered = value;
    },
    files,
  };
}
const old = manifest('old');
const existing: SavedMaps = { manifest: old, shared: old, cities: { oslo: old.cities.oslo } };

test('native startup and refresh bypass a stale HTTP manifest even when fetch ignores its cache option', async () => {
  const h = harness();
  h.files.manifestHeaders = { 'Cache-Control': 'no-cache' };
  const requests: RequestInit[] = [];
  let current = manifest('new');
  const manager = createMapDownloads(h.files, (async (_url, options) => {
    requests.push(options!);
    // Expo's native fetch does not forward RequestInit.cache to its HTTP client.
    const revalidate = new Headers(options?.headers).get('Cache-Control') === 'no-cache';
    return Response.json(revalidate ? current : old);
  }) as typeof fetch);
  await manager.initialize();
  assert.equal(manager.getSnapshot().manifest?.version, 'new');
  current = manifest('newer');
  await manager.refresh();
  assert.equal(manager.getSnapshot().manifest?.version, 'newer');
  assert.equal(requests.length, 2);
  for (const request of requests)
    assert.equal(new Headers(request.headers).get('Cache-Control'), 'no-cache');
});

test('browser manifest requests retain their fetch cache policy without a custom cache header', async () => {
  const h = harness();
  const requests: RequestInit[] = [];
  const manager = createMapDownloads(h.files, (async (_url, options) => {
    requests.push(options!);
    return Response.json(manifest('new'));
  }) as typeof fetch);
  await manager.initialize();
  await manager.refresh();
  assert.equal(requests.length, 2);
  for (const request of requests) {
    assert.equal(request.cache, 'no-store');
    assert.equal(new Headers(request.headers).has('Cache-Control'), false);
  }
});

test('a failed first manifest request is visible and initialization can retry without reloading storage', async () => {
  const h = harness();
  const load = h.files.load;
  let loads = 0;
  h.files.load = async () => {
    loads++;
    return load();
  };
  h.fail('manifest');
  await h.manager.initialize();
  assert.equal(h.manager.getSnapshot().ready, true);
  assert.equal(h.manager.getSnapshot().refreshing, false);
  assert.equal(h.manager.getSnapshot().manifest, undefined);
  assert.equal(
    h.manager.getSnapshot().error,
    'Map downloads are unavailable. Check your connection and try again.',
  );
  assert.equal(h.requests(), 1);
  h.fail('');
  await h.manager.initialize();
  assert.equal(h.manager.getSnapshot().manifest?.version, 'new');
  assert.equal(h.manager.getSnapshot().error, undefined);
  assert.equal(h.requests(), 2);
  assert.equal(loads, 1);
  await h.manager.initialize();
  assert.equal(h.requests(), 2);
});

test('initialization, retry and lifecycle recovery share one pending manifest request', async () => {
  const h = harness();
  let requests = 0;
  let release!: (response: Response) => void;
  const manager = createMapDownloads(h.files, (() => {
    requests++;
    return new Promise<Response>((resolve) => {
      release = resolve;
    });
  }) as typeof fetch);
  const initial = manager.initialize();
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(manager.getSnapshot().refreshing, true);
  const retry = manager.refresh();
  const recover = manager.recover();
  const anotherMap = manager.initialize();
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(requests, 1);
  release(Response.json(manifest('new')));
  await Promise.all([initial, retry, recover, anotherMap]);
  assert.equal(manager.getSnapshot().refreshing, false);
  assert.equal(manager.getSnapshot().manifest?.version, 'new');
  assert.equal(manager.getSnapshot().error, undefined);
});

test('recovery attempts once per event and leaves downloaded maps usable while offline', async () => {
  const missing = harness();
  missing.fail('manifest');
  await missing.manager.initialize();
  await missing.manager.recover();
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(missing.requests(), 2);
  missing.fail('');
  await Promise.all([missing.manager.recover(), missing.manager.recover()]);
  assert.equal(missing.requests(), 3);
  assert.equal(missing.manager.getSnapshot().manifest?.version, 'new');
  assert.equal(missing.manager.getSnapshot().error, undefined);

  const installed = harness(existing);
  installed.fail('manifest');
  await installed.manager.initialize();
  await installed.manager.recover();
  assert.equal(installed.requests(), 2);
  assert.equal(installed.manager.getSnapshot().shared?.version, 'old');
  assert.match(installed.manager.sourceURL('oslo')!, /^local:/);
  assert.ok(installed.manager.getSnapshot().error);
  await installed.manager.refresh();
  assert.equal(installed.requests(), 3);
});

test('city downloads share resources, publish only completed files, and restore offline after restart', async () => {
  const h = harness();
  await h.manager.initialize();
  await h.manager.download('oslo');
  await h.manager.download('gothenburg');
  assert.equal(h.downloaded.filter((x) => x.endsWith('resources.zip')).length, 1);
  assert.equal(h.downloaded.filter((x) => x.endsWith('overview.pmtiles')).length, 1);
  assert.match(h.manager.sourceURL('oslo')!, /^local:/);
  const restored = createMapDownloads(h.files, (async () => {
    throw Error('offline');
  }) as typeof fetch);
  await restored.initialize();
  assert.match(restored.sourceURL('oslo')!, /^local:/);
  assert.match(restored.sourceURL('copenhagen')!, /^remote:/);
  assert.match(restored.resourcesURL()!, /^local:/);
});

test('a city absent from the app bootstrap downloads and restores by its manifest key', async () => {
  const city = 'server-city-7';
  const h = harness();
  h.offer(manifest('expanded', [...CITY_IDS, city]));
  await h.manager.initialize();
  await h.manager.download(city);
  assert.match(h.manager.sourceURL(city)!, /^local:/);
  assert.ok(h.downloaded.includes('releases/expanded/server-city-7.pmtiles'));
  const restored = createMapDownloads(h.files, (async () => {
    throw Error('offline');
  }) as typeof fetch);
  await restored.initialize();
  assert.match(restored.sourceURL(city)!, /^local:/);
  assert.equal(
    restored.getSnapshot().cities[city]?.path,
    'releases/expanded/server-city-7.pmtiles',
  );
  await restored.remove(city);
  assert.equal(restored.getSnapshot().cities[city], undefined);
});

test('new map revisions stream online while downloaded copies remain available offline', async () => {
  const h = harness(existing);
  await h.manager.initialize();
  assert.equal(h.manager.sourceURL('oslo'), 'remote:releases/new/oslo.pmtiles');
  assert.equal(h.manager.sourceURL('overview'), 'remote:releases/new/overview.pmtiles');
  assert.equal(h.manager.resourcesURL(), 'remote:new');
  h.manager.setOnline(false);
  assert.equal(h.manager.sourceURL('oslo'), 'local:releases/old/oslo.pmtiles');
  assert.equal(h.manager.sourceURL('overview'), 'local:releases/old/overview.pmtiles');
  assert.equal(h.manager.resourcesURL(), 'local:old');
  h.manager.setOnline(true);
  assert.equal(h.manager.sourceURL('oslo'), 'remote:releases/new/oslo.pmtiles');
  assert.ok(h.present.has('releases/old/oslo.pmtiles'));
  await h.manager.download('oslo');
  assert.equal(h.manager.sourceURL('oslo'), 'local:releases/new/oslo.pmtiles');
  assert.equal(h.manager.resourcesURL(), 'local:new');
});

test('retired city archives survive a shared-resource upgrade and can still be deleted after restart', async () => {
  const h = harness(existing);
  h.offer(manifest('new', ['gothenburg']));
  await h.manager.initialize();
  await h.manager.download('gothenburg');
  const stored = h.stored()!;
  assert.equal(stored.shared?.version, 'new');
  assert.equal(stored.cities.oslo?.path, 'releases/old/oslo.pmtiles');
  // Invalid obsolete records must not reach the filesystem or hide valid maps.
  stored.cities.escape = { ...old.cities.oslo, path: '../private' };
  const restored = createMapDownloads(h.files, (async () => {
    throw Error('offline');
  }) as typeof fetch);
  restored.setOnline(false);
  await restored.initialize();
  assert.equal(restored.sourceURL('oslo'), 'local:releases/old/oslo.pmtiles');
  assert.equal(restored.getSnapshot().cities.escape, undefined);
  await restored.remove('oslo');
  assert.ok(!h.present.has('releases/old/oslo.pmtiles'));
  assert.equal(restored.getSnapshot().shared?.version, 'new');
  assert.ok(restored.getSnapshot().cities.gothenburg);
});

test('changed existing city metadata revalidates map coverage immediately and retries failed requests', async () => {
  const h = harness(existing);
  let requests = 0,
    offline = false;
  let offered = old;
  const manager = createMapDownloads(
    h.files,
    (async () => {
      requests++;
      if (offline) throw Error('offline');
      return Response.json(offered);
    }) as typeof fetch,
    () => 0,
  );
  await manager.initialize();
  await manager.recover(CITY_IDS, 1);
  assert.equal(requests, 1);
  offline = true;
  await manager.recover(CITY_IDS, 2);
  assert.equal(requests, 2);
  offline = false;
  offered = manifest('new');
  await manager.recover(CITY_IDS, 2);
  assert.equal(requests, 3);
  assert.equal(manager.getSnapshot().manifest?.version, 'new');
  await manager.recover(CITY_IDS, 2);
  assert.equal(requests, 3);
});

test('foreground refresh discovers changed manifests without polling or rebuilding unchanged map sources', async () => {
  const h = harness(existing);
  let now = 0;
  let offered = old;
  let requests = 0;
  const manager = createMapDownloads(
    h.files,
    (async () => {
      requests++;
      return Response.json(offered);
    }) as typeof fetch,
    () => now,
  );
  await manager.initialize();
  const unchanged = manager.getSnapshot().manifest;
  await manager.recover(CITY_IDS);
  assert.equal(requests, 1);
  now = 5 * 60_000;
  await manager.recover(CITY_IDS);
  assert.equal(requests, 2);
  assert.equal(manager.getSnapshot().manifest, unchanged);
  offered = manifest('expanded', [...CITY_IDS, 'server-city-7']);
  await manager.recover([...CITY_IDS, 'server-city-7']);
  assert.equal(requests, 3);
  assert.equal(manager.getSnapshot().manifest?.version, 'expanded');
  assert.ok(manager.getSnapshot().manifest?.cities['server-city-7']);
  assert.match(manager.sourceURL('oslo')!, /^remote:/);
  manager.setOnline(false);
  assert.match(manager.sourceURL('oslo')!, /^local:/);
  await manager.recover([...CITY_IDS, 'server-city-7']);
  assert.equal(requests, 3);
});

test('a failed new-city refresh retries on the next online event without waiting for the freshness window', async () => {
  const h = harness(existing);
  let now = 0;
  let offline = false;
  let offered = old;
  let requests = 0;
  const manager = createMapDownloads(
    h.files,
    (async () => {
      requests++;
      if (offline) throw Error('offline');
      return Response.json(offered);
    }) as typeof fetch,
    () => now,
  );
  await manager.initialize();
  await manager.recover(CITY_IDS);
  offline = true;
  const expanded = [...CITY_IDS, 'server-city-7'];
  await Promise.all([manager.recover(expanded), manager.recover(expanded)]);
  assert.equal(requests, 2);
  assert.equal(manager.getSnapshot().manifest?.version, 'old');
  assert.ok(manager.getSnapshot().error);
  now = 10_000;
  offline = false;
  offered = manifest('expanded', expanded);
  await Promise.all([manager.recover(expanded), manager.recover(expanded)]);
  assert.equal(requests, 3);
  assert.equal(manager.getSnapshot().manifest?.version, 'expanded');
  assert.equal(manager.getSnapshot().error, undefined);
  await manager.recover(expanded);
  assert.equal(requests, 3);
});
for (const failure of ['verify', 'save'])
  test(`a failed ${failure} keeps the previous map and removes incomplete replacement files`, async () => {
    const h = harness(existing);
    await h.manager.initialize();
    h.fail(failure);
    await h.manager.download('oslo');
    assert.equal(h.manager.getSnapshot().cities.oslo?.path, old.cities.oslo.path);
    assert.equal(h.manager.getSnapshot().shared?.version, 'old');
    assert.ok(h.present.has(old.cities.oslo.path));
    assert.ok(!h.present.has(manifest('new').resources.path));
    assert.ok(h.manager.getSnapshot().error);
  });
test('cancel stops the transfer and concurrent requests cannot start a second download', async () => {
  const h = harness();
  await h.manager.initialize();
  h.fail('wait');
  const pending = h.manager.download('oslo');
  await new Promise((resolve) => setImmediate(resolve));
  await h.manager.download('gothenburg');
  h.manager.cancel();
  await pending;
  assert.equal(h.downloaded.length, 1);
  assert.equal(h.manager.getSnapshot().active, undefined);
  assert.equal(h.manager.getSnapshot().error, undefined);
  assert.deepEqual(h.manager.getSnapshot().cities, {});
});
test('deleting the final city also releases shared maps and label assets', async () => {
  const h = harness(existing);
  await h.manager.initialize();
  await h.manager.remove('oslo');
  assert.deepEqual(h.manager.getSnapshot().cities, {});
  assert.equal(h.manager.getSnapshot().shared, undefined);
  assert.equal(h.present.size, 0);
});

test('a manifest refresh cannot overwrite a city installation that finishes while it saves', async () => {
  const h = harness();
  await h.manager.initialize();
  const originalSave = h.files.save;
  let release!: () => void;
  let holding = true;
  h.files.save = async (value) => {
    if (holding && value.manifest?.version === 'newer')
      await new Promise<void>((resolve) => {
        release = resolve;
      });
    await originalSave(value);
  };
  h.offer(manifest('newer'));
  const refresh = h.manager.refresh();
  await new Promise((resolve) => setImmediate(resolve));
  const download = h.manager.download('oslo');
  await new Promise((resolve) => setImmediate(resolve));
  holding = false;
  release();
  await Promise.all([refresh, download]);
  assert.ok(h.stored()?.cities.oslo);
  assert.equal(h.stored()?.manifest?.version, 'newer');
});
test('manifest and resource paths cannot escape map storage or mix release versions', () => {
  const invalid = manifest('new');
  invalid.overview.path = '../private';
  assert.throws(() => parseMapManifest(invalid));
  const mixed = manifest('new');
  mixed.overview.path = 'releases/old/overview.pmtiles';
  assert.throws(() => parseMapManifest(mixed));
  const parent = manifest('new');
  parent.overview.path = 'releases/new/..';
  assert.throws(() => parseMapManifest(parent));
  const mismatchedCity = manifest('new');
  mismatchedCity.cities.oslo.path = 'releases/new/gothenburg.pmtiles';
  assert.throws(() => parseMapManifest(mismatchedCity));
  for (const id of ['overview', 'resources', 'constructor', 'prototype', '../escape']) {
    const invalidCity = manifest('new');
    invalidCity.cities[id] = { ...invalidCity.cities.oslo, path: `releases/new/${id}.pmtiles` };
    assert.throws(() => parseMapManifest(invalidCity));
  }
  for (const path of [
    '../credentials.json',
    '/private',
    'fonts/../../x',
    'sprites/light.png/../../x',
  ])
    assert.throws(() => resourcePath(path));
  assert.equal(
    resourcePath('fonts/Noto Sans Regular/0-255.pbf'),
    'fonts/Noto Sans Regular/0-255.pbf',
  );
});

test('manifest city bounds are preserved and reject invalid or unmatched coverage claims', () => {
  const offered = manifest('new', ['server-city-7']);
  offered.cityBounds = { 'server-city-7': [20, 63.2, 20.5, 63.6] };
  assert.deepEqual(parseMapManifest(offered).cityBounds, offered.cityBounds);
  for (const bounds of [
    [20, 64, 20.5, 63],
    [20, 63, 19, 64],
    [20, 63, Infinity, 64],
    [20, 63, 181, 64],
  ])
    assert.throws(() => parseMapManifest({ ...offered, cityBounds: { 'server-city-7': bounds } }));
  assert.throws(() =>
    parseMapManifest({ ...offered, cityBounds: { other: [20, 63.2, 20.5, 63.6] } }),
  );
});

test('failed city deletion remains durable and retryable after restarting the map manager', async () => {
  const h = harness(existing);
  await h.manager.initialize();
  h.fail('remove');
  await h.manager.remove('oslo');
  assert.equal(h.manager.getSnapshot().error, 'The map could not be removed. Try again.');
  assert.equal(h.stored()!.cleanup?.oslo?.file.path, old.cities.oslo.path);
  assert.equal(h.present.has(old.cities.oslo.path), true);
  const restarted = createMapDownloads(h.files, (async () => Response.json(old)) as typeof fetch);
  await restarted.initialize();
  assert.ok(restarted.getSnapshot().cities.oslo, 'The city remains available for retry');
  h.fail('');
  await restarted.remove('oslo');
  assert.equal(restarted.getSnapshot().cities.oslo, undefined);
  assert.deepEqual(h.stored()!.cleanup, {});
  assert.equal(h.present.has(old.cities.oslo.path), false);
  assert.equal(h.present.has(old.resources.path), false);
  assert.equal(h.present.has(old.overview.path), false);
});

test('shared resource deletion can be retried after the city file is already missing', async () => {
  const h = harness(existing);
  await h.manager.initialize();
  h.fail('remove-resources');
  await h.manager.remove('oslo');
  assert.equal(h.present.has(old.cities.oslo.path), false);
  assert.equal(h.present.has(old.resources.path), true);
  assert.equal(h.stored()!.cleanup?.oslo?.shared?.version, old.version);
  const restarted = createMapDownloads(h.files, (async () => Response.json(old)) as typeof fetch);
  await restarted.initialize();
  assert.ok(restarted.getSnapshot().cities.oslo);
  h.fail('');
  await restarted.remove('oslo');
  assert.equal(h.present.has(old.resources.path), false);
  assert.equal(h.present.has(old.overview.path), false);
  assert.deepEqual(h.stored()!.cleanup, {});
  assert.deepEqual(restarted.getSnapshot().cities, {});
});

test('a failed removal commit retries already-deleted files before a fresh download', async () => {
  const h = harness(existing);
  await h.manager.initialize();
  const save = h.files.save;
  let failFinalCommit = true;
  h.files.save = async (value) => {
    if (failFinalCommit && !value.cities.oslo && !value.cleanup?.oslo) throw Error('Save failed');
    await save(value);
  };
  await h.manager.remove('oslo');
  assert.ok(h.stored()!.cleanup?.oslo);
  assert.equal(h.present.has(old.resources.path), false);
  failFinalCommit = false;
  await h.manager.download('oslo');
  assert.deepEqual(h.stored()!.cleanup, {});
  assert.equal(h.stored()!.cities.oslo?.path, manifest('new').cities.oslo.path);
  assert.equal(h.present.has(manifest('new').resources.path), true);
});

test('removing another city drains an older cleanup before deciding which shared resources to remove', async () => {
  const h = harness({
    ...existing,
    cities: { oslo: old.cities.oslo, gothenburg: old.cities.gothenburg },
  });
  await h.manager.initialize();
  h.fail('remove');
  await h.manager.remove('oslo');
  assert.ok(h.stored()!.cleanup?.oslo);
  h.fail('');
  await h.manager.remove('gothenburg');
  assert.deepEqual(h.stored()!.cities, {});
  assert.deepEqual(h.stored()!.cleanup, {});
  assert.equal(h.present.has(old.resources.path), false);
  assert.equal(h.present.has(old.overview.path), false);
});

test('manifest cache write failure preserves offline metadata and explicit refresh survives restart', async () => {
  const h = harness(existing);
  const save = h.files.save;
  let failing = true;
  h.files.save = async (value) => {
    if (failing && value.manifest?.version === 'new') throw Error('Disk full');
    await save(value);
  };
  await h.manager.initialize();
  assert.equal(h.manager.getSnapshot().manifest?.version, 'old');
  assert.equal(h.stored()!.manifest?.version, 'old');
  assert.ok(h.manager.getSnapshot().error);
  failing = false;
  await h.manager.refresh();
  assert.equal(h.stored()!.manifest?.version, 'new');
  const restored = createMapDownloads(h.files, (async () => {
    throw Error('Offline');
  }) as typeof fetch);
  await restored.initialize();
  assert.equal(restored.getSnapshot().manifest?.version, 'new');
  assert.equal(restored.getSnapshot().cities.oslo?.path, old.cities.oslo.path);
});

test('failed map download retries with verified files and restores the successful installation after restart', async () => {
  const h = harness(existing);
  await h.manager.initialize();
  h.fail('verify');
  await h.manager.download('oslo');
  assert.equal(h.stored()!.cities.oslo?.path, old.cities.oslo.path);
  assert.ok(h.manager.getSnapshot().error);
  h.fail('');
  await h.manager.download('oslo');
  assert.equal(h.stored()!.cities.oslo?.path, manifest('new').cities.oslo.path);
  assert.equal(h.manager.getSnapshot().error, undefined);
  const restored = createMapDownloads(h.files, (async () => {
    throw Error('Offline');
  }) as typeof fetch);
  await restored.initialize();
  assert.equal(restored.getSnapshot().cities.oslo?.path, manifest('new').cities.oslo.path);
});

test('map removal serializes competing actions and cancellation cannot strand a durable cleanup', async () => {
  const h = harness({
    ...existing,
    cities: { oslo: old.cities.oslo, gothenburg: old.cities.gothenburg },
  });
  await h.manager.initialize();
  const remove = h.files.remove;
  let release!: () => void;
  let held = false;
  h.files.remove = async (file) => {
    if (!held) {
      held = true;
      await new Promise<void>((resolve) => {
        release = resolve;
      });
    }
    await remove(file);
  };
  const removing = h.manager.remove('oslo');
  for (let i = 0; !held && i < 20; i++) await new Promise<void>((resolve) => setImmediate(resolve));
  assert.equal(held, true);
  assert.ok(h.stored()!.cleanup?.oslo);
  await h.manager.remove('gothenburg');
  await h.manager.download('gothenburg');
  h.manager.cancel();
  release();
  await removing;
  assert.equal(h.stored()!.cities.oslo, undefined);
  assert.equal(h.stored()!.cleanup?.oslo, undefined);
  assert.equal(h.stored()!.cities.gothenburg?.path, old.cities.gothenburg.path);
  assert.equal(h.present.has(old.resources.path), true);
  await h.manager.remove('gothenburg');
  assert.deepEqual(h.stored()!.cities, {});
  assert.deepEqual(h.stored()!.cleanup, {});
  assert.equal(h.present.has(old.resources.path), false);
});
