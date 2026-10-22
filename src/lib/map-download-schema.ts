import * as v from 'valibot';
import type { CityId } from './cities';

export const MAP_ORIGIN = 'https://gaute.beer';
export const MAP_MANIFEST_URL = MAP_ORIGIN + '/maps/manifest.json';
const reservedMapIds = new Set(['overview', 'resources', 'constructor', 'prototype', '__proto__']);
const asset = v.object({
  path: v.pipe(
    v.string(),
    v.regex(
      /^releases\/[a-zA-Z0-9_-]+\/(?:[a-z][a-z0-9]*(?:-[a-z0-9]+)*\.pmtiles|resources\.zip)$/,
    ),
  ),
  bytes: v.pipe(v.number(), v.integer(), v.minValue(1), v.maxValue(150_000_000)),
  sha256: v.pipe(v.string(), v.regex(/^[a-f0-9]{64}$/)),
});
const cityId = v.pipe(
  v.string(),
  v.maxLength(64),
  v.regex(/^[a-z][a-z0-9]*(?:-[a-z0-9]+)*$/),
  v.check((id) => !reservedMapIds.has(id)),
);
const longitude = v.pipe(v.number(), v.minValue(-180), v.maxValue(180));
const latitude = v.pipe(v.number(), v.minValue(-90), v.maxValue(90));
const bounds = v.pipe(
  v.tuple([longitude, latitude, longitude, latitude]),
  v.check(([west, south, east, north]) => west < east && south < north),
);
export const mapManifestSchema = v.object({
  version: v.pipe(v.string(), v.regex(/^[a-zA-Z0-9_-]+$/)),
  createdAt: v.string(),
  resources: asset,
  overview: asset,
  cities: v.record(cityId, asset),
  cityBounds: v.optional(v.record(cityId, bounds)),
});
export type MapAsset = v.InferOutput<typeof asset>;
export type MapManifest = v.InferOutput<typeof mapManifestSchema>;
export type MapBounds = v.InferOutput<typeof bounds>;
export type MapId = CityId | 'overview';
export function mapIds(data: { manifest?: MapManifest; cities: Record<string, unknown> }): MapId[] {
  return [
    'overview',
    ...new Set([...Object.keys(data.manifest?.cities ?? {}), ...Object.keys(data.cities)]),
  ];
}
export const mapURL = (file: MapAsset) => MAP_ORIGIN + '/maps/' + file.path;
export const mapAsset = (manifest: MapManifest, id: MapId) =>
  id === 'overview' ? manifest.overview : manifest.cities[id];
export function parseMapCityAsset(id: string, value: unknown): MapAsset {
  v.parse(cityId, id);
  const file = v.parse(asset, value);
  if (!file.path.endsWith('/' + id + '.pmtiles'))
    throw new Error('City maps must use the published city identifier.');
  return file;
}
export function parseMapManifest(value: unknown): MapManifest {
  if (
    value &&
    typeof value === 'object' &&
    ['cities', 'cityBounds'].some((field) => {
      const record = (value as Record<string, unknown>)[field];
      return (
        record &&
        typeof record === 'object' &&
        Object.keys(record).some((id) => reservedMapIds.has(id))
      );
    })
  )
    throw new Error('Invalid map city identifier.');
  const result = v.parse(mapManifestSchema, value);
  for (const file of [result.resources, result.overview, ...Object.values(result.cities)])
    if (!file.path.startsWith('releases/' + result.version + '/'))
      throw new Error('Map files must belong to the published version.');
  for (const [id, file] of Object.entries(result.cities)) parseMapCityAsset(id, file);
  for (const id of Object.keys(result.cityBounds ?? {}))
    if (!Object.hasOwn(result.cities, id))
      throw new Error('Map bounds require a published city archive.');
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
