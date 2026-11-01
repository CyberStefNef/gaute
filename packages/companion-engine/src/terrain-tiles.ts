import { VectorTile } from '@mapbox/vector-tile';
import { PbfReader } from 'pbf';
import {
  classifyTerrainTile,
  type TerrainCoordinate,
  type TerrainSample,
  type TerrainTile,
} from './terrain';

const unknown: TerrainSample = { kind: 'unknown', clearance: 0 };
export function decodeTerrainTile(bytes: Uint8Array): TerrainTile {
  const tile = new VectorTile(new PbfReader(bytes));
  if (!Object.keys(tile.layers).length) throw new Error('Empty terrain tile');
  const water = tile.layers.water,
    transportation = tile.layers.roads;
  const result: TerrainTile = {
    extent: water?.extent ?? transportation?.extent ?? 4096,
    water: [],
    bridges: [],
  };
  for (let i = 0; i < (water?.length ?? 0); i++) {
    const feature = water.feature(i);
    if (feature.type === 3 && !feature.properties.tunnel && !feature.properties.intermittent)
      result.water.push(feature.loadGeometry());
  }
  for (let i = 0; i < (transportation?.length ?? 0); i++) {
    const feature = transportation.feature(i);
    if (feature.type === 2 && feature.properties.is_bridge && feature.properties.kind !== 'ferry')
      result.bridges.push({
        lines: feature.loadGeometry(),
        halfWidth: feature.properties.kind === 'path' ? 3 : 7,
      });
  }
  return result;
}

/** Bounded cache over the application's map archive reader. No separate tile host. */
export class VectorTerrainProvider {
  private cache = new Map<string, { tile?: TerrainTile; retryAt?: number }>();
  private pending = new Map<string, Promise<TerrainTile | undefined>>();
  private requests = new Set<AbortController>();
  private lastSample?: {
    tile: TerrainTile;
    x: number;
    y: number;
    metresPerUnit: number;
    sample: TerrainSample;
  };
  private disposed = false;
  private readonly clock: () => number;
  private readonly decode: typeof decodeTerrainTile;
  private readonly maxTiles: number;
  private readonly timeout: number;
  constructor(
    private readonly options: {
      tile: (
        z: number,
        x: number,
        y: number,
        signal: AbortSignal,
      ) => Promise<Uint8Array | undefined>;
      sourceKey: () => string;
      clock?: () => number;
      decode?: typeof decodeTerrainTile;
      maxTiles?: number;
      timeoutMs?: number;
    },
  ) {
    this.clock = options.clock ?? Date.now;
    this.decode = options.decode ?? decodeTerrainTile;
    this.maxTiles = Math.max(1, options.maxTiles ?? 24);
    this.timeout = options.timeoutMs ?? 8000;
  }
  private async load(key: string, z: number, x: number, y: number) {
    const cached = this.cache.get(key);
    if (cached?.tile) {
      this.cache.delete(key);
      this.cache.set(key, cached);
      return cached.tile;
    }
    if (cached?.retryAt && cached.retryAt > this.clock()) return undefined;
    if (this.pending.has(key)) return this.pending.get(key);
    if (this.pending.size >= 2 || this.disposed) return undefined;
    const controller = new AbortController();
    this.requests.add(controller);
    const timer = setTimeout(() => controller.abort(), this.timeout);
    const request = this.options
      .tile(z, x, y, controller.signal)
      .then((bytes) => {
        controller.signal.throwIfAborted();
        const tile = bytes && bytes.length <= 4_000_000 ? this.decode(bytes) : undefined;
        if (!this.disposed)
          this.cache.set(key, tile ? { tile } : { retryAt: this.clock() + 30_000 });
        return tile;
      })
      .catch(() => {
        if (!this.disposed) this.cache.set(key, { retryAt: this.clock() + 30_000 });
        return undefined;
      })
      .finally(() => {
        clearTimeout(timer);
        this.requests.delete(controller);
        this.pending.delete(key);
        while (this.cache.size > this.maxTiles) this.cache.delete(this.cache.keys().next().value!);
      });
    this.pending.set(key, request);
    return request;
  }
  async sample(coordinate: TerrainCoordinate, zoom: number): Promise<TerrainSample> {
    if (
      this.disposed ||
      !Number.isFinite(zoom) ||
      zoom < 10 ||
      !Number.isFinite(coordinate.latitude) ||
      Math.abs(coordinate.latitude) > 85.05112878 ||
      !Number.isFinite(coordinate.longitude)
    )
      return unknown;
    const z = Math.max(10, Math.min(14, Math.floor(zoom))),
      n = 2 ** z;
    const longitude = (((coordinate.longitude + 180) % 360) + 360) % 360;
    const latitude = (coordinate.latitude * Math.PI) / 180;
    const tx = (longitude / 360) * n,
      ty = ((1 - Math.asinh(Math.tan(latitude)) / Math.PI) / 2) * n;
    const x = Math.floor(tx),
      y = Math.max(0, Math.min(n - 1, Math.floor(ty)));
    const tile = await this.load(`${this.options.sourceKey()}:${z}/${x}/${y}`, z, x, y);
    if (!tile || this.disposed) {
      this.lastSample = undefined;
      return unknown;
    }
    const localX = (tx - x) * tile.extent,
      localY = (ty - y) * tile.extent,
      metresPerUnit = (Math.cos(latitude) * 40075016.686) / n / tile.extent;
    const previous = this.lastSample;
    if (
      previous?.tile === tile &&
      previous.x === localX &&
      previous.y === localY &&
      previous.metresPerUnit === metresPerUnit
    )
      return previous.sample;
    const sample = classifyTerrainTile(tile, { x: localX, y: localY }, metresPerUnit);
    this.lastSample = { tile, x: localX, y: localY, metresPerUnit, sample };
    return sample;
  }
  dispose() {
    this.disposed = true;
    this.lastSample = undefined;
    for (const request of this.requests) request.abort();
    this.cache.clear();
  }
}
