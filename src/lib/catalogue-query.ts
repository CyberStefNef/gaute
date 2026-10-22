import { queryOptions } from '@tanstack/react-query';
import { clientCatalogue } from './client-catalogue';
import type { Catalogue } from './domain';
import { installCatalogueCities } from './cities';

export const catalogueQueryKey = ['catalogue'] as const;

function deferCatalogueWrite() {
  return new Promise<void>((resolve) => {
    if (typeof globalThis.requestIdleCallback === 'function')
      globalThis.requestIdleCallback(() => resolve(), { timeout: 1000 });
    else setTimeout(resolve, 0);
  });
}

export class CatalogueWriter {
  private pending = Promise.resolve();

  constructor(
    private readonly write: (catalogue: Catalogue) => Promise<void>,
    private readonly defer: () => Promise<void> = deferCatalogueWrite,
  ) {}

  // Refreshes can finish while an earlier offline write is pending.
  // Keep their order so an older response cannot overwrite a newer one.
  save = (catalogue: Catalogue) => {
    this.pending = this.pending
      .catch(() => {})
      .then(async () => {
        // JSON encoding still runs on JS even with async SQLite. Give rendering
        // and input a turn before starting that work, with a bounded idle wait.
        await this.defer();
        await this.write(catalogue);
      });
    return this.pending;
  };
}

export function catalogueOptions(base: string, save: (catalogue: Catalogue) => Promise<void>) {
  return queryOptions({
    queryKey: catalogueQueryKey,
    queryFn: async ({ signal }) => {
      const params = new URLSearchParams({ full: '1', cities: 'all' });
      const response = await fetch(base + '/api/catalogue?' + params, {
        signal: AbortSignal.any([signal, AbortSignal.timeout(12000)]),
      });
      if (!response.ok) throw new Error('Catalogue unavailable');
      const catalogue = clientCatalogue(await response.json());
      installCatalogueCities(catalogue);
      // Offline persistence must not keep usable prices in a loading state.
      // The caller reports storage failures independently of network failures.
      void save(catalogue).catch(() => {});
      return catalogue;
    },
    staleTime: 5 * 60000,
    refetchInterval: 5 * 60000,
    retry: 2,
  });
}
