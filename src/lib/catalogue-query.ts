import { queryOptions } from '@tanstack/react-query';
import { clientCatalogue } from './client-catalogue';
import type { Catalogue } from './domain';

export const catalogueQueryKey = ['catalogue'] as const;

export function catalogueOptions(base: string, save: (catalogue: Catalogue) => Promise<void>) {
  return queryOptions({
    queryKey: catalogueQueryKey,
    queryFn: async ({ signal }) => {
      const response = await fetch(base + '/api/catalogue?full=1', {
        signal: AbortSignal.any([signal, AbortSignal.timeout(12000)]),
      });
      if (!response.ok) throw new Error('Catalogue unavailable');
      const catalogue = clientCatalogue(await response.json());
      await save(catalogue);
      return catalogue;
    },
    staleTime: 5 * 60000,
    refetchInterval: 5 * 60000,
    retry: 2,
  });
}
