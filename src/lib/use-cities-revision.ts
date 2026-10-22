import { useSyncExternalStore } from 'react';
import { getCitiesRevision, subscribeCities } from './cities';

export function useCitiesRevision() {
  return useSyncExternalStore(subscribeCities, getCitiesRevision, getCitiesRevision);
}
