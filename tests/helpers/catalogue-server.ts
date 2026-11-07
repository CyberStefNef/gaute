import {
  CityCatalogues,
  catalogueRequest,
  type CityCatalogueDeps,
} from '../../src/lib/catalogue-query';
import type { Catalogue } from '../../src/lib/domain';

/**
 * A `fetch` replacement that answers catalogue requests like the hosted API:
 * `cities=<id>` returns every city's metadata with only that city's venues.
 */
export function catalogueServer(
  current: () => Catalogue,
  observe?: (cities: string, init?: RequestInit) => void | Response,
) {
  return async (url: string, init?: RequestInit) => {
    const cities = new URL(url).searchParams.get('cities') ?? 'all';
    const override = observe?.(cities, init);
    if (override) return override;
    const catalogue = current();
    return Response.json(
      cities === 'all'
        ? catalogue
        : { ...catalogue, venues: catalogue.venues.filter((venue) => venue.city === cities) },
    );
  };
}

/** A loader against the real request builder, without idle or storage delays. */
export function testCatalogueLoader(deps: Partial<CityCatalogueDeps> = {}) {
  return new CityCatalogues({
    request: catalogueRequest('https://gaute.beer'),
    read: async () => null,
    write: async () => {},
    idle: async () => {},
    defer: async () => {},
    ...deps,
  });
}
