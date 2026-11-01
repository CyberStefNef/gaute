import React, { createContext, useContext, useEffect, useMemo, useState } from 'react';
import { Platform } from 'react-native';
import Constants from 'expo-constants';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { CatalogueWriter, catalogueOptions, catalogueQueryKey } from './catalogue-query';
import { clientCatalogueInBackground, emptyCatalogue } from './client-catalogue';
import { installCatalogueCities } from './cities';
import { readState, writeState } from './storage';
import { PRICE_REFRESH_FAILED } from './copy';
import type { Catalogue } from './domain';

const OptionsContext = createContext<ReturnType<typeof catalogueOptions> | null>(null);
const ApiBaseContext = createContext<string>('');
export const useCatalogueApiBase = () => useContext(ApiBaseContext);
const StorageErrorContext = createContext('');

export function CatalogueProvider({ children }: { children: React.ReactNode }) {
  const client = useQueryClient();
  const [storageError, setStorageError] = useState('');
  const [writer] = useState(
    () =>
      new CatalogueWriter(async (catalogue) => {
        try {
          await writeState('catalogue', catalogue);
          setStorageError('');
        } catch (error) {
          setStorageError(
            'Latest prices loaded, but could not be saved for offline use. Check available storage.',
          );
          throw error;
        }
      }),
  );
  const base =
    Platform.OS === 'web' &&
    typeof window !== 'undefined' &&
    (process.env.EXPO_PUBLIC_PREVIEW === '1' ||
      !['localhost', '127.0.0.1'].includes(window.location.hostname))
      ? window.location.origin
      : Constants.expoConfig?.extra?.apiUrl;
  const options = useMemo(() => catalogueOptions(base, writer.save), [base, writer]);
  // Keep one app-wide observer alive independently of mounted route screens.
  useQuery(options);
  useEffect(() => {
    const controller = new AbortController();
    void readState('catalogue')
      .then(async (value) => {
        if (!value || controller.signal.aborted || client.getQueryData(catalogueQueryKey)) return;
        const restored = await clientCatalogueInBackground(value, controller.signal);
        if (controller.signal.aborted || client.getQueryData(catalogueQueryKey)) return;
        installCatalogueCities(restored);
        client.setQueryData(catalogueQueryKey, restored, { updatedAt: 0 });
      })
      .catch(() => {});
    return () => controller.abort();
  }, [client]);
  return (
    <ApiBaseContext.Provider value={base}>
      <OptionsContext.Provider value={options}>
        <StorageErrorContext.Provider value={storageError}>{children}</StorageErrorContext.Provider>
      </OptionsContext.Provider>
    </ApiBaseContext.Provider>
  );
}

function useCatalogueOptions() {
  const options = useContext(OptionsContext);
  if (!options) throw new Error('CatalogueProvider is missing');
  return options;
}
const catalogueData = (catalogue: Catalogue) => catalogue;
export function useCatalogueData<T = Catalogue>(
  select: (catalogue: Catalogue) => T = catalogueData as (catalogue: Catalogue) => T,
): T {
  const query = useQuery({
    ...useCatalogueOptions(),
    refetchInterval: false,
    refetchOnMount: false,
    select,
  });
  const empty = useMemo(() => select(emptyCatalogue), [select]);
  return query.data ?? empty;
}

export function useCatalogueStatus() {
  const query = useQuery({
    ...useCatalogueOptions(),
    refetchInterval: false,
    refetchOnMount: false,
  });
  const storageError = useContext(StorageErrorContext);
  const { refetch } = query;
  const refresh = React.useCallback(async () => {
    const result = await refetch({ cancelRefetch: false });
    return result.isSuccess ? result.data : undefined;
  }, [refetch]);
  return {
    refresh,
    refreshing: query.isFetching,
    cataloguePaused: query.fetchStatus === 'paused',
    message:
      storageError ||
      (query.isError
        ? PRICE_REFRESH_FAILED
        : query.dataUpdatedAt > 0
          ? 'Prices synced'
          : query.data
            ? 'Saved prices'
            : 'Loading prices…'),
  };
}
