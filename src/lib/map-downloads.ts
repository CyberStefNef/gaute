import type { PMTiles } from 'pmtiles';
import type { CityId } from './cities';
import {
  MAP_MANIFEST_URL,
  mapAsset,
  parseMapManifest,
  type MapAsset,
  type MapId,
  type MapManifest,
} from './map-download-schema';

export type SavedMaps = {
  manifest?: MapManifest;
  shared?: MapManifest;
  cities: Partial<Record<CityId, MapAsset>>;
};
export type MapFiles = {
  manifestHeaders?: Record<string, string>;
  load(): Promise<SavedMaps | null>;
  save(value: SavedMaps): Promise<void>;
  has(file: MapAsset): Promise<boolean>;
  hasResources(manifest: MapManifest): Promise<boolean>;
  download(file: MapAsset, signal: AbortSignal, progress: (bytes: number) => void): Promise<void>;
  extract(file: MapAsset, signal: AbortSignal): Promise<void>;
  remove(file: MapAsset): Promise<void>;
  removeResources(manifest: MapManifest): Promise<void>;
  archive(file: MapAsset, installed: boolean): PMTiles;
  sourceURL(file: MapAsset, installed: boolean): string;
  resourcesURL(manifest: MapManifest, installed: boolean): string;
};
export type MapDownloadState = SavedMaps & {
  ready: boolean;
  refreshing: boolean;
  active?: { city: CityId; bytes: number; total: number };
  removing?: CityId;
  error?: string;
};

export function createMapDownloads(
  files: MapFiles,
  fetcher: typeof fetch = fetch,
  now: () => number = Date.now,
) {
  let state: MapDownloadState = { cities: {}, ready: false, refreshing: false };
  let initialization: Promise<void> | undefined;
  let manifestChecked = false;
  let manifestRequest: Promise<boolean> | undefined;
  let lastManifestCheck: number | undefined;
  let requestedCities = new Set<string>();
  let controller: AbortController | undefined;
  const listeners = new Set<() => void>();
  const update = (value: Partial<MapDownloadState>) => {
    state = { ...state, ...value };
    for (const listener of listeners) listener();
  };
  const saved = (value: SavedMaps = state): SavedMaps => ({
    manifest: value.manifest,
    shared: value.shared,
    cities: value.cities,
  });
  let saves = Promise.resolve();
  function commit(change: () => Partial<SavedMaps>) {
    const task = saves
      .catch(() => {})
      .then(async () => {
        const next = saved({ ...state, ...change() });
        await files.save(next);
        update(next);
      });
    saves = task;
    return task;
  }
  function refresh() {
    if (manifestRequest) return manifestRequest;
    lastManifestCheck = now();
    update({ refreshing: true, error: undefined });
    manifestRequest = Promise.resolve().then(async () => {
      try {
        const response = await fetcher(MAP_MANIFEST_URL, {
          signal: AbortSignal.timeout(8000),
          cache: 'no-store',
          headers: files.manifestHeaders,
        });
        if (!response.ok) throw new Error('Map manifest request failed');
        const manifest = parseMapManifest(await response.json());
        if (JSON.stringify(state.manifest) !== JSON.stringify(manifest))
          await commit(() => ({ manifest }));
        return true;
      } catch {
        update({
          error: 'Map downloads are unavailable. Check your connection and try again.',
        });
        return false;
      } finally {
        manifestRequest = undefined;
        update({ refreshing: false });
      }
    });
    return manifestRequest;
  }
  async function restore() {
    if (!initialization)
      initialization = (async () => {
        try {
          const stored = await files.load();
          if (stored) {
            const manifest = stored.manifest && parseMapManifest(stored.manifest);
            const shared = stored.shared && parseMapManifest(stored.shared);
            const cities: SavedMaps['cities'] = {};
            const ids = new Set([
              ...Object.keys(manifest?.cities ?? {}),
              ...Object.keys(shared?.cities ?? {}),
            ]);
            for (const id of ids)
              if (stored.cities[id] && (await files.has(stored.cities[id]!)))
                cities[id] = stored.cities[id];
            update({
              manifest,
              shared:
                shared &&
                (await files.has(shared.resources)) &&
                (await files.has(shared.overview)) &&
                (await files.hasResources(shared))
                  ? shared
                  : undefined,
              cities,
            });
          }
        } catch {
          update({ error: 'Saved maps could not be loaded. Try downloading the city again.' });
        }
        update({ ready: true });
      })();
    return initialization;
  }
  async function initialize() {
    await restore();
    if (manifestChecked && state.manifest) return;
    manifestChecked = true;
    await refresh();
  }
  async function download(city: CityId) {
    if (controller) return;
    const operation = new AbortController();
    controller = operation;
    let candidate: MapManifest | undefined;
    try {
      await initialize();
      operation.signal.throwIfAborted();
      if (!state.manifest)
        throw new Error('Map downloads are unavailable. Check your connection and try again.');
      const manifest = state.manifest!;
      candidate = manifest;
      if (!manifest.cities[city])
        throw new Error('Map downloads are unavailable. Check your connection and try again.');
      const common =
        state.shared?.version === manifest.version ? [] : [manifest.resources, manifest.overview];
      const list = [...common, manifest.cities[city]];
      const total = list.reduce((sum, file) => sum + file.bytes, 0);
      let completed = 0;
      let lastProgress = 0;
      update({ active: { city, bytes: 0, total }, error: undefined });
      for (const file of list) {
        operation.signal.throwIfAborted();
        await files.download(file, operation.signal, (bytes) => {
          if (bytes === file.bytes || Date.now() - lastProgress >= 100) {
            lastProgress = Date.now();
            update({ active: { city, bytes: completed + bytes, total } });
          }
        });
        if (file === manifest.resources) await files.extract(file, operation.signal);
        completed += file.bytes;
      }
      operation.signal.throwIfAborted();
      const previous = state.cities[city];
      const previousShared = state.shared;
      // Publish the installed record only after every file is verified and saved.
      await commit(() => ({
        shared: manifest,
        cities: { ...state.cities, [city]: manifest.cities[city] },
      }));
      if (previous && previous.path !== manifest.cities[city].path)
        await files.remove(previous).catch(() => {});
      if (previousShared && previousShared.version !== manifest.version)
        await files.removeResources(previousShared).catch(() => {});
    } catch (error) {
      if (candidate) {
        const file = candidate.cities[city];
        if (file && file.path !== state.cities[city]?.path)
          await files.remove(file).catch(() => {});
        if (candidate.version !== state.shared?.version)
          await files.removeResources(candidate).catch(() => {});
      }
      if (!operation.signal.aborted)
        update({
          error:
            error instanceof Error &&
            error.message === 'The downloaded map could not be verified. Try again.'
              ? error.message
              : 'Map download failed. Check storage space and your connection, then try again.',
        });
    } finally {
      controller = undefined;
      update({ active: undefined });
    }
  }
  async function remove(city: CityId) {
    if (controller) return;
    const previous = state.cities[city];
    if (!previous) return;
    controller = new AbortController();
    update({ removing: city });
    try {
      const oldShared = state.shared;
      await commit(() => {
        const cities = { ...state.cities };
        delete cities[city];
        return { cities, shared: Object.keys(cities).length ? state.shared : undefined };
      });
      update({ error: undefined });
      await files.remove(previous);
      if (!state.shared && oldShared) await files.removeResources(oldShared);
    } catch {
      update({ error: 'The map could not be removed. Try again.' });
    } finally {
      controller = undefined;
      update({ removing: undefined });
    }
  }
  function file(id: MapId) {
    if (id === 'overview') return state.shared?.overview ?? state.manifest?.overview;
    return state.cities[id] ?? (state.manifest && mapAsset(state.manifest, id));
  }
  const installed = (id: MapId) => (id === 'overview' ? !!state.shared : !!state.cities[id]);
  return {
    initialize,
    download,
    remove,
    cancel: () => controller?.abort(),
    refresh: async () => {
      await restore();
      manifestChecked = true;
      await refresh();
    },
    recover: async (cities: readonly CityId[] = []) => {
      if (!state.ready) return;
      // New catalogue cities need their map manifest immediately. Otherwise,
      // foreground/connectivity events revalidate at most every five minutes.
      const newCity = cities.some((id) => !requestedCities.has(id) && !state.manifest?.cities[id]);
      if (
        (state.manifest || state.shared) &&
        !newCity &&
        lastManifestCheck !== undefined &&
        now() - lastManifestCheck < 5 * 60_000
      )
        return;
      // Failed attempts must leave new cities eligible for the next genuine
      // foreground/connectivity event. Pending events still share one request.
      if (await refresh()) requestedCities = new Set(cities);
    },
    getSnapshot: () => state,
    subscribe: (listener: () => void) => {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
    sourceURL: (id: MapId) => {
      const asset = file(id);
      return asset ? files.sourceURL(asset, installed(id)) : undefined;
    },
    archive: (id: MapId) => {
      const asset = file(id);
      return asset ? files.archive(asset, installed(id)) : undefined;
    },
    resourcesURL: () => {
      const manifest = state.shared ?? state.manifest;
      return manifest && files.resourcesURL(manifest, !!state.shared);
    },
  };
}
