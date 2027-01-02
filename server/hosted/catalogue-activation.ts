import { BOOTSTRAP_CITIES } from '../../src/lib/cities';
import type { Catalogue } from '../../src/lib/domain';
import { parseMapManifest } from '../../src/lib/map-download-schema';

/** A publication replaces the whole catalogue, so a lost city must be deliberate. */
export function assertCitiesRetained(
  active: Catalogue,
  next: Catalogue,
  retireCities: readonly string[] = [],
) {
  const incoming = new Set(next.cities!.map((city) => city.id));
  const omitted = active.cities!.filter(
    (city) => !incoming.has(city.id) && !retireCities.includes(city.id),
  );
  if (omitted.length)
    throw Error(
      'Catalogue activation would omit published cities: ' +
        omitted.map((city) => city.id).join(', ') +
        '. Use the complete active catalogue as the source, or explicitly retire cities with --retire-cities id,id.',
    );
}

/** Every published city needs a downloadable map that covers its bounds. */
export function assertMapCoverage(data: Catalogue, value: unknown) {
  const manifest = parseMapManifest(value);
  const missing = data.cities!.filter((city) => !Object.hasOwn(manifest.cities, city.id));
  if (missing.length)
    throw Error(
      'Missing downloadable maps for catalogue cities: ' +
        missing.map((city) => city.id).join(', ') +
        '. Publish maps from the staged catalogue before activation.',
    );
  const uncovered = data.cities!.filter((city) => {
    // The original six archives predate published coverage metadata. Their
    // reviewed bootstrap bounds are the only safe legacy assumption; future
    // cities and expanded rectangles require explicit archive coverage.
    const coverage = manifest.cityBounds?.[city.id] ?? BOOTSTRAP_CITIES[city.id]?.bounds;
    if (!coverage) return true;
    const [west, south, east, north] = city.bounds;
    // PMTiles headers quantize coordinates to E7 integers. Ignore only a
    // sub-metre rounding difference, never a meaningful coverage expansion.
    const rounding = 0.000001;
    return (
      west + rounding < coverage[0] ||
      south + rounding < coverage[1] ||
      east - rounding > coverage[2] ||
      north - rounding > coverage[3]
    );
  });
  if (uncovered.length)
    throw Error(
      'Downloadable map bounds do not cover catalogue cities: ' +
        uncovered.map((city) => city.id).join(', ') +
        '. Publish maps with explicit bounds from the staged catalogue before activation.',
    );
}
