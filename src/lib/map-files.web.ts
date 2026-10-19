import { createStore, get, set, del } from 'idb-keyval';
import { PMTiles } from 'pmtiles';
import { unzipSync } from 'fflate';
import { readState, writeState } from './storage.web';
import { mapURL, resourcePath, type MapAsset } from './map-download-schema';
import type { MapFiles, SavedMaps } from './map-downloads';

const store = createStore('gaute-offline-maps', 'files');
const blobs = new Map<string, Blob>();
const archives = new Map<string, PMTiles>();
export const mapFiles: MapFiles = {
  async load() {
    const value = await readState<SavedMaps>('offlineMaps');
    if (value)
      for (const asset of [
        value.shared?.resources,
        value.shared?.overview,
        ...Object.values(value.cities),
      ])
        if (asset) {
          const blob = await get<Blob>(asset.path, store);
          if (blob && blob.size === asset.bytes) blobs.set(asset.path, blob);
        }
    return value;
  },
  save: (value) => writeState('offlineMaps', value),
  has: async (asset) => blobs.get(asset.path)?.size === asset.bytes,
  hasResources: async (manifest) =>
    !!(await (
      await caches.open('gaute-map-resources')
    ).match(mapURL(manifest.resources).replace('resources.zip', 'sprites/dark@2x.png'))),
  async download(asset, signal, progress) {
    if (blobs.get(asset.path)?.size === asset.bytes) {
      progress(asset.bytes);
      return;
    }
    const response = await fetch(mapURL(asset), { signal });
    if (!response.ok || !response.body)
      throw new Error('Map download failed. Check your connection and try again.');
    const reader = response.body.getReader();
    const chunks: Uint8Array<ArrayBuffer>[] = [];
    let size = 0;
    try {
      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        size += value.length;
        if (size > asset.bytes) throw new Error('Invalid map download size.');
        chunks.push(value);
        progress(size);
      }
    } catch (error) {
      await reader.cancel().catch(() => {});
      throw error;
    } finally {
      reader.releaseLock();
    }
    const blob = new Blob(chunks);
    const digest = new Uint8Array(await crypto.subtle.digest('SHA-256', await blob.arrayBuffer()));
    if (
      blob.size !== asset.bytes ||
      Array.from(digest, (value) => value.toString(16).padStart(2, '0')).join('') !== asset.sha256
    )
      throw new Error('The downloaded map could not be verified. Try again.');
    signal.throwIfAborted();
    await set(asset.path, blob, store);
    blobs.set(asset.path, blob);
    archives.delete(asset.path);
    void navigator.storage?.persist?.().catch(() => {});
  },
  async extract(asset, signal) {
    const entries = unzipSync(new Uint8Array(await blobs.get(asset.path)!.arrayBuffer()));
    if (
      Object.keys(entries).length > 2048 ||
      Object.values(entries).reduce((sum, bytes) => sum + bytes.length, 0) > 32_000_000
    )
      throw new Error('Invalid map resources.');
    const cache = await caches.open('gaute-map-resources');
    const base = mapURL(asset).slice(0, -'resources.zip'.length);
    for (const [name, bytes] of Object.entries(entries)) {
      signal.throwIfAborted();
      const type = name.endsWith('.png')
        ? 'image/png'
        : name.endsWith('.json')
          ? 'application/json'
          : 'application/x-protobuf';
      await cache.put(
        new URL(base + resourcePath(name)).href,
        new Response(bytes, { headers: { 'Content-Type': type } }),
      );
    }
  },
  async remove(asset) {
    await del(asset.path, store);
    blobs.delete(asset.path);
    for (const key of archives.keys()) if (key.startsWith(asset.path + ':')) archives.delete(key);
  },
  async removeResources(manifest) {
    const cache = await caches.open('gaute-map-resources');
    const prefix = mapURL(manifest.resources).replace('resources.zip', '');
    for (const request of await cache.keys())
      if (request.url.startsWith(prefix)) await cache.delete(request);
    for (const file of [manifest.resources, manifest.overview]) {
      await del(file.path, store);
      blobs.delete(file.path);
      for (const key of archives.keys()) if (key.startsWith(file.path + ':')) archives.delete(key);
    }
  },
  sourceURL: (asset) => 'pmtiles://' + mapURL(asset),
  resourcesURL: (manifest) => mapURL(manifest.resources).slice(0, -'resources.zip'.length - 1),
  archive(asset: MapAsset, installed) {
    const key = asset.path + ':' + installed;
    let archive = archives.get(key);
    if (!archive) {
      archive = new PMTiles(
        installed && blobs.has(asset.path)
          ? {
              getKey: () => mapURL(asset),
              getBytes: async (offset, length, signal) => {
                signal?.throwIfAborted();
                const blob = blobs.get(asset.path);
                if (!blob) throw new Error('The downloaded map has been removed.');
                return { data: await blob.slice(offset, offset + length).arrayBuffer() };
              },
            }
          : mapURL(asset),
      );
      archives.set(key, archive);
    }
    return archive;
  },
};
