import { queryOptions, replaceEqualDeep } from '@tanstack/react-query';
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
  // Retain only the last validated response. An unchanged refresh must not parse,
  // canonicalize, install and encode the whole multi-city catalogue again.
  type Retained = { etag: string; catalogue: Catalogue; saved: boolean; saving: boolean };
  let previous: Retained | undefined;
  const persist = (packet: Retained) => {
    if (packet.saved || packet.saving) return;
    packet.saving = true;
    void save(packet.catalogue)
      .then(() => {
        packet.saved = true;
      })
      .catch(() => {})
      .finally(() => {
        packet.saving = false;
      });
  };
  return queryOptions({
    queryKey: catalogueQueryKey,
    queryFn: async ({ signal }) => {
      const params = new URLSearchParams({ full: '1', cities: 'all' });
      const response = await fetch(base + '/api/catalogue?' + params, {
        signal: AbortSignal.any([signal, AbortSignal.timeout(12000)]),
        headers: previous ? { 'If-None-Match': previous.etag } : undefined,
      });
      if (response.status === 304 && previous) {
        // A failed offline write may recover even when the prices are unchanged.
        persist(previous);
        return previous.catalogue;
      }
      if (!response.ok) throw new Error('Catalogue unavailable');
      const catalogue = clientCatalogue(await response.json());
      installCatalogueCities(catalogue);
      const etag = response.headers.get('ETag');
      previous = etag ? { etag, catalogue, saved: false, saving: false } : undefined;
      // Offline persistence must not keep usable prices in a loading state.
      // The caller reports storage failures independently of network failures.
      if (previous) persist(previous);
      else void save(catalogue).catch(() => {});
      return catalogue;
    },
    structuralSharing: (oldData, newData): Catalogue => {
      const shared = replaceEqualDeep(oldData, newData) as Catalogue;
      // Query can retain offline objects or merge changed branches. Point the
      // validator at that result so 304s take the identity fast path and do not
      // retain a second full packet. External cache writes invalidate the tag.
      if (previous && previous.catalogue === newData) previous.catalogue = shared;
      else previous = undefined;
      return shared;
    },
    staleTime: 5 * 60000,
    refetchInterval: 5 * 60000,
    retry: 2,
  });
}
