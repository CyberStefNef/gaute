import { Directory, File, Paths } from 'expo-file-system';
import { PMTiles, type Source } from 'pmtiles';
import { unzipSync } from 'fflate';
import { readState, writeState } from './storage';
import { mapURL, resourcePath, type MapAsset, type MapManifest } from './map-download-schema';
import type { MapFiles, SavedMaps } from './map-downloads';
import { prepareOfflineMapStorage } from '../../modules/gaute-offline-storage';

const root = new Directory(Paths.document, 'offline-maps');
const local = (asset: MapAsset) => new File(root, asset.path);
const archives = new Map<string, PMTiles>();

export const mapFiles: MapFiles = {
  // Expo's native fetch ignores Request.cache; revalidate its HTTP cache explicitly.
  manifestHeaders: { 'Cache-Control': 'no-cache' },
  load: async () => {
    await prepareOfflineMapStorage();
    return readState<SavedMaps>('offlineMaps');
  },
  save: (value) => writeState('offlineMaps', value),
  has: async (asset) => local(asset).exists && local(asset).size === asset.bytes,
  hasResources: async (manifest) =>
    new File(root, 'releases', manifest.version, 'fonts/Noto Sans Regular/0-255.pbf').exists &&
    new File(root, 'releases', manifest.version, 'sprites/dark@2x.png').exists,
  async download(asset, signal, progress) {
    await prepareOfflineMapStorage();
    const destination = local(asset);
    if (
      destination.exists &&
      destination.size === asset.bytes &&
      (await destination.digest('SHA-256')) === asset.sha256
    ) {
      progress(asset.bytes);
      return;
    }
    new Directory(destination.parentDirectory).create({ intermediates: true, idempotent: true });
    const temporary = new File(destination.uri + '.part');
    if (temporary.exists) temporary.delete();
    const task = File.createDownloadTask(mapURL(asset), temporary, {
      signal,
      onProgress: ({ bytesWritten }) => progress(Math.min(asset.bytes, bytesWritten)),
    });
    try {
      const result = await task.downloadAsync();
      signal.throwIfAborted();
      if (
        !result ||
        result.size !== asset.bytes ||
        (await result.digest('SHA-256')) !== asset.sha256
      )
        throw new Error('The downloaded map could not be verified. Try again.');
      if (destination.exists) destination.delete();
      await result.move(destination);
    } finally {
      if (temporary.exists) temporary.delete();
    }
  },
  async extract(asset, signal) {
    await prepareOfflineMapStorage();
    const entries = unzipSync(await local(asset).bytes());
    if (
      Object.keys(entries).length > 2048 ||
      Object.values(entries).reduce((sum, bytes) => sum + bytes.length, 0) > 32_000_000
    )
      throw new Error('Invalid map resources.');
    const directory = new Directory(root, asset.path.slice(0, asset.path.lastIndexOf('/')));
    for (const [name, bytes] of Object.entries(entries)) {
      signal.throwIfAborted();
      const destination = new File(directory, resourcePath(name));
      destination.parentDirectory.create({ intermediates: true, idempotent: true });
      await destination.write(bytes);
    }
  },
  async remove(asset) {
    archives.delete(local(asset).uri);
    archives.delete(mapURL(asset));
    if (local(asset).exists) local(asset).delete();
  },
  async removeResources(manifest) {
    for (const name of ['fonts', 'sprites', 'licenses']) {
      const directory = new Directory(root, 'releases', manifest.version, name);
      if (directory.exists) directory.delete();
    }
    for (const file of [manifest.resources, manifest.overview]) {
      archives.delete(local(file).uri);
      archives.delete(mapURL(file));
      if (local(file).exists) local(file).delete();
    }
  },
  sourceURL: (asset, installed) => 'pmtiles://' + (installed ? local(asset).uri : mapURL(asset)),
  resourcesURL: (manifest: MapManifest, installed) => {
    const directory = new Directory(root, 'releases', manifest.version);
    return installed
      ? directory.uri
      : mapURL(manifest.resources).slice(0, -'resources.zip'.length - 1);
  },
  archive(asset, installed) {
    const key = installed ? local(asset).uri : mapURL(asset);
    let archive = archives.get(key);
    if (!archive) {
      const source: Source | string = key.startsWith('file:')
        ? {
            getKey: () => key,
            async getBytes(offset, length, signal) {
              signal?.throwIfAborted();
              const handle = new File(key).open();
              try {
                handle.offset = offset;
                return { data: (await handle.readBytes(length)).buffer };
              } finally {
                handle.close();
              }
            },
          }
        : key;
      archive = new PMTiles(source);
      archives.set(key, archive);
    }
    return archive;
  },
};
