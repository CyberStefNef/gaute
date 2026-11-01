import { favoritePlaces } from './favorite-places';
import type { AccountNameProfile } from './account-name';
import type { SharedSession } from './shared-protocol';
import type { PlannedBeer } from './domain';
import { validatePrivateSync, type PrivateSyncState } from './private-sync-state';
type ProfileArchive = {
  version: 1;
  plan: PlannedBeer[];
  favorites?: string[];
  favoritesMergedAt?: number;
  settings: PrivateSyncState['settings'];
  profile: AccountNameProfile | null;
};
const scope = (origin: string, personId: string) => `${new URL(origin).origin}:${personId}`;
type Storage = {
  readState: <T>(key: string) => Promise<T | null>;
  writeState: (key: string, value: unknown) => Promise<void>;
};
async function verifiedIdentityWrite(
  key: string,
  value: unknown,
  { readState, writeState }: Storage,
) {
  await writeState(key, value);
  if (JSON.stringify(await readState(key)) !== JSON.stringify(value))
    throw Error('Profile storage could not be verified. Both identities are preserved.');
}
export async function archiveIdentity(
  origin: string,
  personId: string,
  plan: PlannedBeer[],
  storage: Storage,
) {
  const { readState } = storage;
  const key = scope(origin, personId);
  // Snapshot/outbox refs commit only after their credentials are in SecureStore.
  await verifiedIdentityWrite(`identitySession:${key}`, await readState('convexSession'), storage);
  await verifiedIdentityWrite(
    `identityGroups:${key}`,
    (await readState('convexGroupIdentities')) ?? {},
    storage,
  );
  const settings = (
    await validatePrivateSync({
      version: 1,
      plan: [],
      audience: 'private',
      settings: {
        appearance: (await readState('appearance')) ?? 'system',
        language: (await readState('language')) ?? 'system',
        city: (await readState('city')) ?? 'oslo',
        showRestrictedVenues: (await readState('show-restricted-venues')) ?? false,
      },
    })
  ).settings;
  const data: ProfileArchive = {
    version: 1,
    settings,
    plan,
    favorites: favoritePlaces(await readState('favoritePlaces')),
    profile: await readState('profile'),
  };
  await verifiedIdentityWrite(`identityLocal:${key}`, data, storage);
}
export async function readIdentityArchive(
  origin: string,
  personId: string,
  { readState }: Storage,
) {
  const key = scope(origin, personId),
    data = await readState<ProfileArchive>(`identityLocal:${key}`);
  if (data && (data.version !== 1 || !data.settings))
    throw Error('Unsupported saved profile format. Stored data has been preserved.');
  const settings = data
    ? (
        await validatePrivateSync({
          version: 1,
          plan: [],
          audience: 'private',
          settings: data.settings,
        })
      ).settings
    : undefined;
  return {
    exists: Boolean(data),
    settings,
    plan: data?.plan ?? [],
    favorites: favoritePlaces(data?.favorites),
    profile: data?.profile ?? null,
    session: await readState<SharedSession>(`identitySession:${key}`),
    groups: (await readState<Record<string, unknown>>(`identityGroups:${key}`)) ?? {},
  };
}
