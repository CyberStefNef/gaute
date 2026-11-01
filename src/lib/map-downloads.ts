import type { PMTiles } from 'pmtiles';
import type { CityId } from './cities';
import {
  MAP_MANIFEST_URL,
  mapAsset,
  parseMapCityAsset,
  parseMapManifest,
  type MapAsset,
  type MapId,
  type MapManifest,
} from './map-download-schema';

export type SavedMaps = {
  manifest?: MapManifest;
  shared?: MapManifest;
  cities: Partial<Record<CityId, MapAsset>>;
  cleanup?: Partial<Record<CityId, { file: MapAsset; shared?: MapManifest }>>;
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
  online: boolean;
  ready: boolean;
  refreshing: boolean;
  active?: { city: CityId; bytes: number; total: number };
  removing?: CityId;
  error?: string;
};

export function selectedMapAsset(data: SavedMaps, id: MapId, online = true) {
  const installed =
    id === 'overview' ? data.shared?.overview : data.cleanup?.[id] ? undefined : data.cities[id];
  const offered = data.manifest && mapAsset(data.manifest, id);
  if (installed && (!online || !offered || installed.path === offered.path))
    return { asset: installed, installed: true };
  return offered ? { asset: offered, installed: false } : undefined;
}

export function selectedMapResources(data: SavedMaps, online = true) {
  if (data.shared && (!online || !data.manifest || data.shared.version === data.manifest.version))
    return { manifest: data.shared, installed: true };
  return data.manifest && { manifest: data.manifest, installed: false };
}

export function createMapDownloads(
  files: MapFiles,
  fetcher: typeof fetch = fetch,
  now: () => number = Date.now,
) {
  let state: MapDownloadState = { cities: {}, ready: false, refreshing: false, online: true };
  let initialization: Promise<void> | undefined;
  let manifestChecked = false;
  let manifestRequest: Promise<boolean> | undefined;
  let manifestFailed = false;
  let lastManifestCheck: number | undefined;
  let requestedCities = new Set<string>();
  let requestedRevision: number | undefined;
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
    cleanup: value.cleanup,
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
        manifestFailed = false;
        return true;
      } catch {
        manifestFailed = true;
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
            // Older city archives can remain installed after a city is retired
            // or shared resources are upgraded. Keep them available for offline
            // use and deletion, independently of the latest manifest's keys.
            for (const [id, value] of Object.entries(stored.cities ?? {})) {
              try {
                const file = parseMapCityAsset(id, value);
                if (await files.has(file)) cities[id] = file;
              } catch {
                // One obsolete/corrupt record must not hide other saved maps.
              }
            }
            const cleanup: NonNullable<SavedMaps['cleanup']> = {};
            for (const [id, value] of Object.entries(stored.cleanup ?? {})) {
              try {
                if (!value) continue;
                const file = parseMapCityAsset(id, value.file);
                cleanup[id] = { file, shared: value.shared && parseMapManifest(value.shared) };
                // Keep failed removals selectable for retry even when files are partly gone.
                cities[id] = file;
              } catch {
                /* Invalid records cannot authorize file deletion. */
              }
            }
            update({
              cleanup,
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
      for (const pending of Object.keys(state.cleanup ?? {})) await finishRemoval(pending);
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
  async function finishRemoval(city: CityId) {
    const job = state.cleanup?.[city];
    if (!job) return;
    // Adapters treat already-missing files as success, so retries are idempotent.
    await files.remove(job.file);
    if (job.shared) await files.removeResources(job.shared);
    await commit(() => {
      const cities = { ...state.cities },
        cleanup = { ...state.cleanup };
      delete cities[city];
      delete cleanup[city];
      return {
        cities,
        cleanup,
        shared: Object.keys(cities).length ? state.shared : undefined,
      };
    });
  }
  async function remove(city: CityId) {
    if (controller) return;
    controller = new AbortController();
    update({ removing: city });
    try {
      await restore();
      for (const pending of Object.keys(state.cleanup ?? {}))
        if (pending !== city) await finishRemoval(pending);
      const previous = state.cities[city];
      if (!previous) return;
      if (!state.cleanup?.[city])
        await commit(() => ({
          shared: Object.keys(state.cities).length === 1 ? undefined : state.shared,
          cleanup: {
            ...state.cleanup,
            [city]: {
              file: previous,
              shared: Object.keys(state.cities).length === 1 ? state.shared : undefined,
            },
          },
        }));
      await finishRemoval(city);
      update({ error: undefined });
    } catch {
      update({ error: 'The map could not be removed. Try again.' });
    } finally {
      controller = undefined;
      update({ removing: undefined });
    }
  }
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
    recover: async (cities: readonly CityId[] = [], citiesRevision?: number) => {
      if (!state.ready) return;
      if (requestedRevision === undefined) requestedRevision = citiesRevision;
      // New catalogue cities need their map manifest immediately. Otherwise,
      // foreground/connectivity events revalidate at most every five minutes.
      const newCity = cities.some((id) => !requestedCities.has(id) && !state.manifest?.cities[id]);
      const changedCoverage = citiesRevision !== undefined && citiesRevision !== requestedRevision;
      if (
        (state.manifest || state.shared) &&
        !newCity &&
        !changedCoverage &&
        !manifestFailed &&
        lastManifestCheck !== undefined &&
        now() - lastManifestCheck < 5 * 60_000
      )
        return;
      // Failed attempts must leave new cities eligible for the next genuine
      // foreground/connectivity event. Pending events still share one request.
      if (await refresh()) {
        requestedCities = new Set(cities);
        requestedRevision = citiesRevision;
      }
    },
    getSnapshot: () => state,
    setOnline: (online: boolean) => {
      if (state.online !== online) update({ online });
    },
    subscribe: (listener: () => void) => {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
    sourceURL: (id: MapId) => {
      const selected = selectedMapAsset(state, id, state.online);
      return selected && files.sourceURL(selected.asset, selected.installed);
    },
    archive: (id: MapId) => {
      const selected = selectedMapAsset(state, id, state.online);
      return selected && files.archive(selected.asset, selected.installed);
    },
    resourcesURL: () => {
      const selected = selectedMapResources(state, state.online);
      return selected && files.resourcesURL(selected.manifest, selected.installed);
    },
  };
}
