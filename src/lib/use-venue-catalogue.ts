import { useCallback } from 'react';
import { useCatalogueData } from './catalogue-provider';
import { useStore } from './store';
import { visibleVenue } from './venue-access';
import type { Catalogue } from './domain';

export function useVisibleVenues() {
  const showRestrictedVenues = useStore((state) => state.showRestrictedVenues);
  return useCatalogueData(
    useCallback(
      (catalogue: Catalogue) =>
        catalogue.venues.filter((venue) => visibleVenue(venue, showRestrictedVenues)),
      [showRestrictedVenues],
    ),
  );
}
