import { favoritePlaces } from './favorite-places';
import type { PlannedBeer } from './domain';
import { restoreState } from './restore-state';
import { isCityId } from './cities';

export type PrivateSyncState = {
  version: 1;
  favorites?: string[];
  plan: PlannedBeer[];
  settings: {
    appearance: 'system' | 'light' | 'dark';
    language: 'system' | 'en' | 'nb';
    city: string;
    showRestrictedVenues: boolean;
  };
  audience: 'private' | 'friends' | 'group';
};
export async function validatePrivateSync(value: unknown): Promise<PrivateSyncState> {
  const row = value as PrivateSyncState;
  const forbidden =
    /^(?:token|memberToken|adminToken|viewToken|pushToken|cookie|credential|session|password|accessToken|refreshToken|authorization)$/i;
  let nodes = 0;
  function inspect(item: unknown, depth = 0) {
    if (++nodes > 30_000 || depth > 20) throw Error('Private synchronization data is too complex.');
    if (item && typeof item === 'object')
      for (const [key, child] of Object.entries(item)) {
        if (forbidden.test(key))
          throw Error('Credentials cannot be synchronized as personal data.');
        inspect(child, depth + 1);
      }
  }
  inspect(value);
  if (
    !row ||
    row.version !== 1 ||
    Object.keys(row).some(
      (key) => !['version', 'plan', 'settings', 'audience', 'favorites'].includes(key),
    ) ||
    !Array.isArray(row.plan) ||
    row.plan.length > 500 ||
    !row.settings ||
    Object.keys(row.settings).some(
      (key) => !['appearance', 'language', 'city', 'showRestrictedVenues'].includes(key),
    ) ||
    !['system', 'light', 'dark'].includes(row.settings.appearance) ||
    !['system', 'en', 'nb'].includes(row.settings.language) ||
    !isCityId(row.settings.city) ||
    typeof row.settings.showRestrictedVenues !== 'boolean' ||
    !['private', 'friends', 'group'].includes(row.audience)
  )
    throw Error('Invalid private synchronization data.');
  const restored = await restoreState(async <T>(key: string) =>
    key === 'plan' ? (row.plan as T) : null,
  );
  if (!restored.planReadable || new TextEncoder().encode(JSON.stringify(row)).length > 500_000)
    throw Error('Your private plan needs local review before synchronization.');
  if (row.favorites !== undefined) favoritePlaces(row.favorites);
  return structuredClone(row);
}

// Both identity restoration and synchronization checkpoint exactly the same value,
// independent of JSON property insertion order (including older checkpoints).
export function encodePrivateSync(value: PrivateSyncState): string {
  return JSON.stringify({ ...value, favorites: value.favorites ?? [] }, (_key, row) =>
    row && typeof row === 'object' && !Array.isArray(row)
      ? Object.fromEntries(
          Object.keys(row)
            .sort()
            .map((key) => [key, row[key]]),
        )
      : row,
  );
}
