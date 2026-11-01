import type { PrivateSyncState } from './private-sync-state';
import { favoritePlaces } from './favorite-places';
import { privateRecoveryVersions } from './private-recovery-versions';
import { privateSyncVersions } from './private-sync-versions';

export type PrivateLocalBasis = {
  plan?: PrivateSyncState['plan'];
  favorites?: string[];
  audience?: PrivateSyncState['audience'];
  settings?: Partial<PrivateSyncState['settings']>;
};
type Storage = {
  origin: string;
  read: <T>(key: string) => Promise<T | null>;
  write: (key: string, value: unknown) => Promise<void>;
  lock: <T>(key: string, work: () => Promise<T>) => Promise<T>;
};
let storage: Storage | undefined;
let boundOwner: string | null | undefined;
let pending = Promise.resolve();
const writer = `${Date.now().toString(36)}_${Math.random().toString(36).slice(2)}`;
type Revision = {
  owner: string | null;
  writer: string;
  revision: number;
  fields?: Record<string, string>;
};
export const configurePrivateLocalStorage = (io: Storage) => {
  storage = io;
};
export const bindPrivateLocalOwner = (owner: string | null) => {
  boundOwner = owner;
};
export const flushPrivateLocalEdits = () => pending.catch(() => {});
const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);
export function privateLocalStorageConfigured() {
  return Boolean(storage);
}
async function verified(io: Storage, key: string, value: unknown) {
  await io.write(key, value);
  if (!same(await io.read(key), value)) throw Error('Your local edit could not be saved.');
}
async function owner(io: Storage) {
  return (await io.read<{ personId?: string }>(`socialIdentity:${io.origin}`))?.personId ?? null;
}
async function assertOwner(io: Storage, expected: string | null) {
  if ((await owner(io)) !== expected)
    throw Error('The selected profile changed. This local edit was not applied.');
  if (
    (await io.read(`identityTransition:${io.origin}`)) ||
    (await io.read(`socialDeletion:${io.origin}`))
  )
    throw Error('Finish the saved profile transition or deletion before changing private data.');
}
export async function bindPrivateLocalOwnerFromStorage() {
  if (storage) boundOwner = await owner(storage);
}
export async function assertPrivateLocalOwner(expected: string) {
  if (storage) await assertOwner(storage, expected);
}
export async function coordinatePrivateLocalSystem<T>(work: () => Promise<T>): Promise<T> {
  const io = storage;
  if (!io) return work();
  const expected = boundOwner === undefined ? await owner(io) : boundOwner;
  await flushPrivateLocalEdits();
  return io.lock(`private-local:${io.origin}`, async () => {
    await assertOwner(io, expected);
    return work();
  });
}
async function snapshot(io: Storage, person: string | null): Promise<PrivateSyncState> {
  const shared = await io.read('convexSession');
  const journal = person
    ? await io.read<{ audiencePreference?: PrivateSyncState['audience'] }>(
        `socialIdentity:${io.origin}:visits:${person}`,
      )
    : null;
  return {
    version: 1,
    plan: (await io.read<PrivateSyncState['plan']>(shared ? 'personalPlan' : 'plan')) ?? [],
    favorites: favoritePlaces(await io.read('favoritePlaces')),
    settings: {
      appearance:
        (await io.read<PrivateSyncState['settings']['appearance']>('appearance')) ?? 'system',
      language: (await io.read<PrivateSyncState['settings']['language']>('language')) ?? 'system',
      city: (await io.read<string>('city')) ?? 'oslo',
      showRestrictedVenues: (await io.read<boolean>('show-restricted-venues')) ?? false,
    },
    audience: journal?.audiencePreference ?? 'private',
  };
}
async function preserve(io: Storage, key: string, data: PrivateSyncState) {
  await privateSyncVersions(key + ':drafts', io).preserve(data);
}
export async function markPrivateLocalReplacement(basis?: PrivateLocalBasis) {
  const io = storage;
  if (!io) return;
  const key = `privateLocalRevision:${io.origin}`;
  const previous = await io.read<Revision>(key);
  const fields = basis ? { ...previous?.fields } : undefined;
  for (const [field, value] of Object.entries(basis ?? {})) {
    if (field === 'settings')
      for (const name of Object.keys(value)) fields![`settings.${name}`] = writer;
    else fields![field] = writer;
  }
  await verified(io, key, {
    owner: await owner(io),
    writer: basis ? (previous?.writer ?? writer) : writer,
    revision: (previous?.revision ?? 0) + 1,
    ...(fields ? { fields } : {}),
  });
}
export function coordinatePrivateLocalEdit(
  work: (value?: PrivateSyncState) => void | Promise<void>,
  project: (value: PrivateSyncState) => PrivateSyncState,
  basis: PrivateLocalBasis = {},
) {
  const io = storage;
  if (!io) return Promise.resolve(work());
  const observed = structuredClone(basis);
  const expected = boundOwner === undefined ? owner(io) : Promise.resolve(boundOwner);
  const result = pending
    .catch(() => {})
    .then(async () => {
      const person = await expected;
      await io.lock(`private-local:${io.origin}`, async () => {
        await assertOwner(io, person);
        const key = `privateSync:${io.origin}:${person ?? 'local'}`;
        const current = await snapshot(io, person);
        const recovering = await privateRecoveryVersions(key, io).read();
        const revision = await io.read<Revision>(`privateLocalRevision:${io.origin}`);
        const changed = Object.entries(observed).flatMap(([field, value]) =>
          field === 'settings'
            ? Object.entries(value)
                .filter(
                  ([setting, wanted]) =>
                    !same(current.settings[setting as keyof typeof current.settings], wanted),
                )
                .map(([setting]) => `settings.${setting}`)
            : same(current[field as keyof PrivateSyncState], value)
              ? []
              : [field],
        );
        const conflict =
          Boolean(recovering) ||
          changed.some(
            (field) =>
              revision?.owner !== person ||
              (revision?.fields?.[field] ?? revision?.writer) !== writer,
          );
        const original = conflict
          ? {
              ...(recovering ?? current),
              ...observed,
              settings: { ...(recovering ?? current).settings, ...observed.settings },
            }
          : current;
        const edited = project(structuredClone(original));
        if (conflict) {
          const sync = await io.read<Record<string, unknown>>(key);
          await verified(io, key, {
            ...(sync ?? { version: 1, enabled: false, revision: 0, baseline: null }),
            conflict: true,
          });
          await preserve(io, key, current);
          await preserve(io, key, edited);
        }
        await work(edited);
        await markPrivateLocalReplacement(observed);
      });
    });
  pending = result;
  void result.catch(() => {});
  return result;
}
