import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { transformSync } from 'esbuild';
import { CITY_IDS } from '../src/lib/cities';
import { parseMapManifest } from '../src/lib/map-download-schema';
import { createMapDownloads, type MapFiles } from '../src/lib/map-downloads';

test('real connectivity callbacks switch map sources and reconnect revalidates a previously failed cached manifest', async () => {
  const manifest = (version: string) => {
    const file = (name: string) => ({
      path: `releases/${version}/${name}`,
      bytes: 10,
      sha256: 'a'.repeat(64),
    });
    return parseMapManifest({
      version,
      createdAt: '2026-10-22',
      resources: file('resources.zip'),
      overview: file('overview.pmtiles'),
      cities: Object.fromEntries(CITY_IDS.map((id) => [id, file(id + '.pmtiles')])),
    });
  };
  const old = manifest('old');
  let online = false;
  const onlineListeners = new Set<(online: boolean) => void>();
  const focusListeners = new Set<(focused: boolean) => void>();
  let requests = 0;
  const files = {
    load: async () => ({ manifest: old, shared: old, cities: { oslo: old.cities.oslo } }),
    save: async () => {},
    has: async () => true,
    hasResources: async () => true,
    sourceURL: (file: { path: string }, installed: boolean) =>
      (installed ? 'local:' : 'remote:') + file.path,
  } as unknown as MapFiles;
  const cleanups: (() => void)[] = [];
  const mocks: Record<string, unknown> = {
    react: {
      useSyncExternalStore: (_subscribe: unknown, snapshot: () => unknown) => snapshot(),
      useEffect: (effect: () => () => void) => cleanups.push(effect()),
    },
    '@tanstack/react-query': {
      onlineManager: {
        isOnline: () => online,
        subscribe: (listener: (online: boolean) => void) => {
          onlineListeners.add(listener);
          return () => onlineListeners.delete(listener);
        },
      },
      focusManager: {
        isFocused: () => true,
        subscribe: (listener: (focused: boolean) => void) => {
          focusListeners.add(listener);
          return () => focusListeners.delete(listener);
        },
      },
    },
    './cities': { CITY_IDS },
    './use-cities-revision': { useCitiesRevision: () => 1 },
    './map-files': { mapFiles: files },
    './map-downloads': {
      createMapDownloads: (adapter: MapFiles) =>
        createMapDownloads(adapter, (async () => {
          requests++;
          if (!online) throw Error('offline');
          return Response.json(manifest('new'));
        }) as typeof fetch),
    },
  };
  const code = transformSync(readFileSync('src/lib/offline-maps.ts', 'utf8'), {
    loader: 'ts',
    format: 'cjs',
  }).code;
  const module = { exports: {} as any };
  new Function('require', 'module', 'exports', code)(
    (id: string) => {
      assert.ok(id in mocks, id);
      return mocks[id];
    },
    module,
    module.exports,
  );
  module.exports.useOfflineMaps();
  const manager = module.exports.offlineMaps;
  const flush = () => new Promise((resolve) => setImmediate(resolve));
  try {
    await flush();
    assert.equal(manager.getSnapshot().online, false);
    assert.equal(manager.sourceURL('oslo'), 'local:releases/old/oslo.pmtiles');
    assert.equal(requests, 1);
    online = true;
    for (const listener of onlineListeners) listener(true);
    await flush();
    assert.equal(requests, 2);
    assert.equal(manager.getSnapshot().online, true);
    assert.equal(manager.sourceURL('oslo'), 'remote:releases/new/oslo.pmtiles');
    online = false;
    for (const listener of onlineListeners) listener(false);
    assert.equal(manager.getSnapshot().online, false);
    assert.equal(manager.sourceURL('oslo'), 'local:releases/old/oslo.pmtiles');
    for (const listener of focusListeners) listener(true);
    await flush();
    assert.equal(requests, 2, 'foreground while offline must not poll the server');
  } finally {
    cleanups.forEach((cleanup) => cleanup());
  }
  assert.equal(onlineListeners.size, 0);
  assert.equal(focusListeners.size, 0);
});
