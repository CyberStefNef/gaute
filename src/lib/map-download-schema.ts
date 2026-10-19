import * as v from 'valibot';
import { CITY_IDS, type CityId } from './cities';

export const MAP_ORIGIN = 'https://gaute.beer';
export const MAP_MANIFEST_URL = MAP_ORIGIN + '/maps/manifest.json';
const asset = v.object({
  path: v.pipe(
    v.string(),
    v.regex(/^releases\/[a-zA-Z0-9_-]+\/(?:[a-z]+\.pmtiles|resources\.zip)$/),
  ),
  bytes: v.pipe(v.number(), v.integer(), v.minValue(1), v.maxValue(150_000_000)),
  sha256: v.pipe(v.string(), v.regex(/^[a-f0-9]{64}$/)),
});
export const mapManifestSchema = v.object({
  version: v.pipe(v.string(), v.regex(/^[a-zA-Z0-9_-]+$/)),
  createdAt: v.string(),
  resources: asset,
  overview: asset,
  cities: v.record(v.pipe(v.string(), v.regex(/^[a-z]+$/)), asset),
});
export type MapAsset = v.InferOutput<typeof asset>;
export type MapManifest = v.InferOutput<typeof mapManifestSchema>;
export type MapId = CityId | 'overview';
export const MAP_IDS: MapId[] = ['overview', ...CITY_IDS];
export const mapURL = (file: MapAsset) => MAP_ORIGIN + '/maps/' + file.path;
export const mapAsset = (manifest: MapManifest, id: MapId) =>
  id === 'overview' ? manifest.overview : manifest.cities[id];
export function parseMapManifest(value: unknown): MapManifest {
  const result = v.parse(mapManifestSchema, value);
  for (const file of [result.resources, result.overview, ...Object.values(result.cities)])
    if (!file.path.startsWith('releases/' + result.version + '/'))
      throw new Error('Map files must belong to the published version.');
  return result;
}
export function resourcePath(path: string): string {
  if (
    !/^(fonts\/Noto [A-Za-z0-9 ]+\/\d+-\d+\.pbf|sprites\/(?:light|dark)(?:@2x)?\.(?:json|png)|licenses\/(?:basemaps|fonts|sprites)\.txt)$/.test(
      path,
    )
  )
    throw new Error('Invalid map resource path.');
  return path;
}
