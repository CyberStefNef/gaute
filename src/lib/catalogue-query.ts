import { queryOptions } from '@tanstack/react-query';
import { clientCatalogueInBackground } from './client-catalogue';
import { parseJsonInBackground } from './cooperative-json';
import { runSteps, shareSteps } from './cooperative-work';
import type { Catalogue } from './domain';
import { CATALOGUE_CURRENCIES, installCatalogueCities } from './cities';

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
    queryFn: async ({ signal, client }) => {
      // Observer selectors also use structuralSharing. Invalidate the validator
      // only when the actual cached catalogue was replaced, never for a selection.
      if (previous && client && client.getQueryData(catalogueQueryKey) !== previous.catalogue)
        previous = undefined;
      const params = new URLSearchParams({
        full: '1',
        cities: 'all',
        supportedCurrencies: CATALOGUE_CURRENCIES.join(','),
      });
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
      const decoded = await parseJsonInBackground(await response.text(), signal);
      const validated = await clientCatalogueInBackground(decoded, signal);
      const cached = client?.getQueryData(catalogueQueryKey) ?? previous?.catalogue;
      const catalogue = await runSteps<Catalogue>(shareSteps(cached, validated), signal);
      installCatalogueCities(catalogue);
      const etag = response.headers.get('ETag');
      previous = etag ? { etag, catalogue, saved: false, saving: false } : undefined;
      // Offline persistence must not keep usable prices in a loading state.
      // The caller reports storage failures independently of network failures.
      if (previous) persist(previous);
      else void save(catalogue).catch(() => {});
      return catalogue;
    },
    // Cooperative sharing already ran before publication. This callback also
    // receives observer selections, so it must remain a pure identity function.
    structuralSharing: (_oldData, newData): Catalogue => newData as Catalogue,
    staleTime: 5 * 60000,
    refetchInterval: 5 * 60000,
    retry: 2,
  });
}
