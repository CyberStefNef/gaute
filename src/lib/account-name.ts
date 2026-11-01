import { safeSharedText, SHARED_CONTENT_ERROR } from './content-safety';

export type AccountNameProfile = {
  version: 1;
  displayName: string;
  pendingSocialName?: { origin: string; personId: string | null };
};
export type AccountNameSnapshot = {
  owner: string | null;
  profile: AccountNameProfile;
};
type Storage = { read: <T>(key: string) => Promise<T | null> };
export const NAME_OWNER_CHANGED = 'The selected profile changed. Your name was not applied.';
export const LOCAL_NAME_PENDING =
  'Name saved on this device. Reconnect and save again to update friends and groups.';

export function normalizeAccountName(value: string) {
  const name = value.normalize('NFC').trim().replace(/\s+/g, ' ');
  if (!name || name.length > 40 || /[\u0000-\u001f\u007f]/.test(name))
    throw Error('Use a name of 1–40 characters.');
  if (!safeSharedText(name)) throw Error(SHARED_CONTENT_ERROR);
  return name;
}

// Call under the private origin lock, including reads: an identity installation
// changes the checkpoint and profile separately while holding that same lock.
export async function readAccountName(
  origin: string,
  storage: Storage,
): Promise<AccountNameSnapshot> {
  if (
    (await storage.read(`identityTransition:${origin}`)) ||
    (await storage.read(`socialDeletion:${origin}`))
  )
    throw Error('Finish the saved profile transition or deletion before changing your name.');
  const identity = await storage.read<{ kind?: string; personId?: string }>(
    `socialIdentity:${origin}`,
  );
  if (identity && (identity.kind !== 'owned' || !identity.personId))
    throw Error('Your profile is still connecting. Try again shortly.');
  const saved = await storage.read<AccountNameProfile>('profile');
  if (
    saved &&
    (saved.version !== 1 || typeof saved.displayName !== 'string' || saved.displayName.length > 40)
  )
    throw Error('Your profile couldn’t be loaded. Try saving your name again.');
  return {
    owner: identity?.personId ?? null,
    profile: saved ?? { version: 1, displayName: '' },
  };
}

export function accountNameView(
  local: AccountNameSnapshot | undefined,
  selected: string | null,
  live: { id: string; displayName?: string } | undefined,
  online: boolean,
  origin: string,
) {
  // Never seed a newly selected person from the preceding owner's local name.
  const matching = local && local.owner === selected ? local.profile : undefined;
  const pending =
    matching?.pendingSocialName?.origin === origin &&
    // A deliberately saved pre-session draft stays reviewable after the first
    // guest is established. It is never sent remotely without an Account save.
    (matching.pendingSocialName.personId === selected ||
      matching.pendingSocialName.personId === null);
  return {
    displayName:
      live?.id === selected ? live.displayName || '' : !online ? matching?.displayName || '' : '',
    pendingName: pending ? matching.displayName : undefined,
  };
}

type SaveDependencies = Storage & {
  coordinate: <T>(work: () => Promise<T>) => Promise<T>;
  assertCurrent: () => void;
  saveLocal: (
    name: string,
    pendingSocialName?: AccountNameProfile['pendingSocialName'],
  ) => Promise<void>;
  saveSocial?: (name: string, expectedPersonId: string) => Promise<void>;
  renameGroup?: (name: string) => Promise<void>;
};
export async function saveAccountName(
  value: string,
  expectedOwner: string | null,
  origin: string,
  socialEnabled: boolean,
  dependencies: SaveDependencies,
) {
  const name = normalizeAccountName(value);
  const { coordinate, assertCurrent, saveLocal, saveSocial, renameGroup } = dependencies;
  return coordinate(async () => {
    async function verify() {
      assertCurrent();
      if ((await readAccountName(origin, dependencies)).owner !== expectedOwner)
        throw Error(NAME_OWNER_CHANGED);
      assertCurrent();
    }
    await verify();
    if (saveSocial && expectedOwner) {
      await saveSocial(name, expectedOwner);
      await verify();
    }
    const localOnly = socialEnabled && !saveSocial;
    const pendingSocialName = localOnly ? { origin, personId: expectedOwner } : undefined;
    try {
      await saveLocal(name, pendingSocialName);
      await verify();
      const installed = (await readAccountName(origin, dependencies)).profile;
      if (
        installed.displayName !== name ||
        JSON.stringify(installed.pendingSocialName) !== JSON.stringify(pendingSocialName)
      )
        throw Error('Your name couldn’t be saved. Try again.');
    } catch (error) {
      if (saveSocial)
        throw Error(
          'Your name was updated for friends, but could not be saved on this device. Try again.',
        );
      throw error;
    }
    if (!localOnly && renameGroup) {
      try {
        await verify();
        await renameGroup(name);
        await verify();
      } catch {
        throw Error('Your name was saved, but this group could not be updated. Try saving again.');
      }
    }
    return { localOnly };
  });
}

// Pending input belongs to its archived owner. The live server name is still
// rendered by accountNameView; the local value remains an explicit retry draft.
export function restoredAccountName(
  origin: string,
  personId: string,
  serverName: string,
  archived: AccountNameProfile | null,
): AccountNameProfile | null {
  if (archived?.pendingSocialName?.origin === new URL(origin).origin) {
    if (archived.pendingSocialName.personId === personId) return archived;
    if (archived.pendingSocialName.personId === null)
      return {
        version: 1,
        displayName: archived.displayName,
        pendingSocialName: { origin: new URL(origin).origin, personId },
      };
  }
  const displayName = serverName || archived?.displayName;
  return displayName ? { version: 1, displayName } : null;
}
