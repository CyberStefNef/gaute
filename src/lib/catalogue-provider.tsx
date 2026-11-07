import React, {
  createContext,
  useContext,
  useEffect,
  useMemo,
  useState,
  useSyncExternalStore,
} from 'react';
import { Platform } from 'react-native';
import Constants from 'expo-constants';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import {
  CityCatalogues,
  catalogueOptions,
  catalogueRequest,
  publishCatalogue,
  refreshCatalogue,
} from './catalogue-query';
import { emptyCatalogue } from './client-catalogue';
import { findCityForVenue, type CityId } from './cities';
import { readState, writeState } from './storage';
import { PRICE_REFRESH_FAILED } from './copy';
import type { Catalogue } from './domain';

type CatalogueRuntime = {
  loader: CityCatalogues;
  options: ReturnType<typeof catalogueOptions>;
};
const RuntimeContext = createContext<CatalogueRuntime | null>(null);
const ApiBaseContext = createContext<string>('');
export const useCatalogueApiBase = () => useContext(ApiBaseContext);
const StorageErrorContext = createContext('');

export function CatalogueProvider({ children }: { children: React.ReactNode }) {
  const client = useQueryClient();
  const [storageError, setStorageError] = useState('');
  const base =
    Platform.OS === 'web' &&
    typeof window !== 'undefined' &&
    (process.env.EXPO_PUBLIC_PREVIEW === '1' ||
      !['localhost', '127.0.0.1'].includes(window.location.hostname))
      ? window.location.origin
      : Constants.expoConfig?.extra?.apiUrl;
  const runtime = useMemo(() => {
    const loader = new CityCatalogues({
      request: catalogueRequest(base),
      read: readState,
      write: writeState,
      initialCity: () => readState<CityId>('city'),
      saved: (error) =>
        setStorageError(
          error
            ? 'Latest prices loaded, but could not be saved for offline use. Check available storage.'
            : '',
        ),
    });
    return { loader, options: catalogueOptions(loader) };
  }, [base]);
  useEffect(() => {
    const { loader } = runtime;
    const stop = publishCatalogue(client, loader);
    // Saved prices do not wait for the network or its offline pause.
    void loader.restoreSaved().catch(() => {});
    // The loader lives as long as the app; in-flight cities may still finish.
    return stop;
  }, [client, runtime]);
  // Keep one app-wide observer alive independently of mounted route screens.
  useQuery(runtime.options);
  return (
    <ApiBaseContext.Provider value={base}>
      <RuntimeContext.Provider value={runtime}>
        <StorageErrorContext.Provider value={storageError}>{children}</StorageErrorContext.Provider>
      </RuntimeContext.Provider>
    </ApiBaseContext.Provider>
  );
}

function useCatalogueRuntime() {
  const runtime = useContext(RuntimeContext);
  if (!runtime) throw new Error('CatalogueProvider is missing');
  return runtime;
}

/**
 * Load this city first: the selected city never waits for other cities. Pass
 * `undefined` while the selection is still a placeholder, e.g. before the saved
 * city has been read, so a default city does not jump ahead of it.
 */
export function useCatalogueCityPriority(city: CityId | undefined) {
  const { loader } = useCatalogueRuntime();
  useEffect(() => {
    if (city) loader.prioritize(city);
  }, [loader, city]);
}

/** Load the city a venue link points at first, without changing the selection. */
export function useCatalogueVenueCity(venueId: string | undefined) {
  const { loader } = useCatalogueRuntime();
  useEffect(() => {
    if (!venueId) return;
    const city = findCityForVenue({ id: venueId });
    if (city) void loader.ensure(city.id);
  }, [loader, venueId]);
}

const catalogueData = (catalogue: Catalogue) => catalogue;
export function useCatalogueData<T = Catalogue>(
  select: (catalogue: Catalogue) => T = catalogueData as (catalogue: Catalogue) => T,
): T {
  const query = useQuery({
    ...useCatalogueRuntime().options,
    refetchInterval: false,
    refetchOnMount: false,
    select,
  });
  const empty = useMemo(() => select(emptyCatalogue), [select]);
  return query.data ?? empty;
}

export function useCatalogueStatus() {
  const { loader, options } = useCatalogueRuntime();
  const query = useQuery({
    ...options,
    refetchInterval: false,
    refetchOnMount: false,
  });
  // Every published packet marks the query successful, which also clears its
  // error. Failures and progress therefore come from the loader itself.
  const status = useSyncExternalStore(loader.subscribeStatus, loader.getStatus);
  const storageError = useContext(StorageErrorContext);
  const { refetch } = query;
  const refresh = React.useCallback(
    (city?: CityId) => refreshCatalogue(loader, () => refetch({ cancelRefetch: false }), city),
    [refetch, loader],
  );
  const loaded = !!query.data?.fetchedAt;
  const missing = loaded && status.missing.length > 0;
  const partial = missing && (status.working || query.isFetching);
  const priorityFailed = !!status.priority && status.failed.includes(status.priority);
  return {
    refresh,
    refreshing: query.isFetching,
    /** Other cities are still loading; a missing match may still arrive. */
    partial,
    /** Some cities have no prices and nothing is loading them now (offline or failed). */
    incomplete: missing && !partial,
    cataloguePaused: query.fetchStatus === 'paused',
    message:
      storageError ||
      (priorityFailed || (query.isError && !status.prioritySynced)
        ? PRICE_REFRESH_FAILED
        : status.prioritySynced
          ? 'Prices synced'
          : query.data
            ? 'Saved prices'
            : 'Loading prices…'),
  };
}
