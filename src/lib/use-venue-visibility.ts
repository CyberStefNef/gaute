import { useCallback, useEffect, useRef, useState } from 'react';
import { readState, writeState } from './storage';
import { venueVisibilityPreference } from './venue-access';

const STORAGE_KEY = 'show-restricted-venues';

export function useVenueVisibility() {
  const [showRestrictedVenues, update] = useState(false);
  const [error, setError] = useState('');
  const revision = useRef(0);
  const writes = useRef(Promise.resolve());

  useEffect(() => {
    let active = true;
    const request = revision.current;
    void readState<unknown>(STORAGE_KEY)
      .then((value) => {
        if (active && request === revision.current) update(venueVisibilityPreference(value));
      })
      .catch(() => {
        if (active && request === revision.current)
          setError('Venue visibility could not be loaded. Choose again to save it.');
      });
    return () => {
      active = false;
    };
  }, []);

  const setShowRestrictedVenues = useCallback((value: boolean) => {
    const request = ++revision.current;
    const next = venueVisibilityPreference(value);
    update(next);
    setError('');
    writes.current = writes.current.catch(() => {}).then(() => writeState(STORAGE_KEY, next));
    void writes.current.catch(() => {
      if (request === revision.current)
        setError(
          'Venue visibility could not be saved. This choice applies until you close the app.',
        );
    });
  }, []);

  const flushVenueVisibility = useCallback(() => writes.current, []);
  return {
    showRestrictedVenues,
    setShowRestrictedVenues,
    venueVisibilityError: error,
    flushVenueVisibility,
  };
}
