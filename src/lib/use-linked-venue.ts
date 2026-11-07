import { canonicalVenueId } from './venue-id';
import { useShallow } from 'zustand/react/shallow';
import {
  useCatalogueData,
  useCatalogueStatus,
  useCatalogueVenueCity,
} from '@/lib/catalogue-provider';
import { useCallback, useEffect, useRef, useState } from 'react';
import { useStore } from './store';
import { findCityForVenue } from './cities';
import type { Catalogue, Venue } from './domain';

// A link may name a venue published after this device saved its catalogue.
export function useLinkedVenue(id: string | undefined) {
  const { ready } = useStore(useShallow((state) => ({ ready: state.ready })));
  useCatalogueVenueCity(id && canonicalVenueId(id));
  const catalogue = useCatalogueData();
  const { refresh, cataloguePaused } = useCatalogueStatus();
  const attempted = useRef<string | undefined>(undefined);
  const current = useRef(id);
  const latestCatalogue = useRef(catalogue);
  const request = useRef(0);
  const mounted = useRef(false);
  const [result, setResult] = useState<{
    id: string;
    status: 'loading' | 'missing' | 'failed';
    previous?: Catalogue;
    venue?: Venue;
  }>();
  const venue = id
    ? (catalogue.venues.find((row) => row.id === canonicalVenueId(id)) ??
      (result?.id === id && result.previous === catalogue ? result.venue : undefined))
    : undefined;
  useEffect(() => {
    current.current = id;
    request.current++;
  }, [id]);
  useEffect(() => {
    latestCatalogue.current = catalogue;
  }, [catalogue]);
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);
  const retry = useCallback(async () => {
    if (!id || !ready || cataloguePaused) return;
    attempted.current = id;
    const attempt = ++request.current;
    setResult({ id, status: 'loading' });
    try {
      // Only the linked city's own failure makes this lookup fail; an older
      // record without a city prefix may be anywhere, so then any failure counts.
      const venueId = canonicalVenueId(id);
      const city = findCityForVenue({ id: venueId })?.id;
      const latest = await refresh(city && venueId.startsWith(city + '-') ? city : undefined);
      if (mounted.current && current.current === id && request.current === attempt)
        setResult({
          id,
          status: latest ? 'missing' : 'failed',
          previous: latestCatalogue.current,
          venue: latest?.venues.find((row) => row.id === canonicalVenueId(id)),
        });
    } catch {
      if (mounted.current && current.current === id && request.current === attempt)
        setResult({ id, status: 'failed' });
    }
  }, [id, ready, refresh, cataloguePaused]);
  useEffect(() => {
    if (!id || venue) attempted.current = undefined;
    if (id && ready && !venue && attempted.current !== id) void retry();
  }, [id, ready, venue, retry]);
  return {
    venue,
    // Query keeps a paused refetch promise pending until reconnection. Offer
    // recovery immediately while letting any shared request resume normally.
    status: venue
      ? ('found' as const)
      : id && ready && cataloguePaused
        ? ('failed' as const)
        : !id || !ready || result?.id !== id
          ? ('loading' as const)
          : (result?.status ?? ('loading' as const)),
    retry,
  };
}
