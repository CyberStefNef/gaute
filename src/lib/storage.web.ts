import { createStore, get, set, update } from 'idb-keyval';

import type { SharedSession } from './shared-protocol';
import {
  mergeSavedSessions,
  sessionIdentity,
  type SessionChanges,
  type SessionIdentity,
  type SavedSessions,
  type SavedIdentity,
} from './shared-session-state';

const sessionStore = createStore('gaute-groups', 'sessions');
const sessionKey = 'memberships';
const catalogueStore = createStore('gaute-catalogue', 'cache');

export async function readState<T>(key: string): Promise<T | null> {
  if (key === 'convexGroupIdentities') {
    const saved = await readSessions();
    return Object.fromEntries(
      Object.values(saved.identities ?? {}).map((identity) => [identity.key, identity.value]),
    ) as T;
  }
  if (key === 'convexSession') {
    const saved = await readSessions();
    return (saved.active ? (saved.sessions[saved.active] ?? null) : null) as T | null;
  }
  if (key === 'catalogue') return (await get<T>(key, catalogueStore)) ?? null;
  const saved = localStorage.getItem('pils:' + key);
  return saved ? JSON.parse(saved) : null;
}

export async function writeState(key: string, value: unknown): Promise<void> {
  if (key === 'convexGroupIdentities') {
    const initial = await readSessions();
    const identities = await identityEntries(value);
    await update<SavedSessions>(
      sessionKey,
      (saved = initial) => ({
        ...saved,
        identities: Object.fromEntries(
          Object.entries({ ...saved.identities, ...identities }).filter(
            ([id]) => !saved.revoked.includes(id),
          ),
        ),
      }),
      sessionStore,
    );
  } else if (key === 'convexSession') {
    const session = value as SharedSession | null;
    await persistSharedSession(session, {
      added: session?.outbox ?? [],
      actionsAdded: session?.onlineActions ?? [],
      pushAdded: session?.pushTokens ?? (session?.pushToken ? [session.pushToken] : []),
      pushSetting: { token: session?.pushToken ?? null },
      accepted: [],
      forgotten: [],
    });
  } else if (key === 'catalogue') await set(key, value, catalogueStore);
  else localStorage.setItem('pils:' + key, JSON.stringify(value));
}

/** Identity switches replace the visible groups without revoking the archived ones. */
export async function replaceRememberedGroups(value: unknown) {
  const initial = await readSessions();
  const identities = await identityEntries(value);
  await update<SavedSessions>(
    sessionKey,
    (saved = initial) => ({
      ...saved,
      identities: Object.fromEntries(
        Object.entries(identities).filter(([id]) => !saved.revoked.includes(id)),
      ),
    }),
    sessionStore,
  );
}

async function identityKey(identity: SessionIdentity) {
  const bytes = await crypto.subtle.digest(
    'SHA-256',
    new TextEncoder().encode(sessionIdentity(identity)),
  );
  return Array.from(new Uint8Array(bytes), (byte) => byte.toString(16).padStart(2, '0')).join('');
}

async function identityEntries(value: unknown) {
  const entries = await Promise.all(
    Object.entries((value ?? {}) as Record<string, Record<string, unknown>>).map(
      async ([key, identity]) => {
        const separator = key.lastIndexOf('#');
        const id = await identityKey({
          baseUrl: key.slice(0, separator),
          token: key.slice(separator + 1),
          memberToken: typeof identity.memberToken === 'string' ? identity.memberToken : undefined,
          storageGeneration:
            typeof identity.storageGeneration === 'string' ? identity.storageGeneration : undefined,
        });
        // Browser sessions have a transactional journal in the session record.
        // Remembered identities must not copy stale intents back after an ack.
        const { onlineActions: _onlineActions, ...value } = identity;
        return [id, { key, value }] as const;
      },
    ),
  );
  return Object.fromEntries(entries) as Record<string, SavedIdentity>;
}

async function readSessions(): Promise<SavedSessions> {
  const stored = await get<SavedSessions>(sessionKey, sessionStore);
  if (stored) {
    localStorage.removeItem('pils:convexSession');
    localStorage.removeItem('pils:convexGroupIdentities');
    return stored;
  }
  const raw = localStorage.getItem('pils:convexSession');
  const legacy = raw ? (JSON.parse(raw) as SharedSession | null) : null;
  const key = legacy && (await identityKey(legacy));
  const initial: SavedSessions = {
    active: key,
    identities: await identityEntries(
      JSON.parse(localStorage.getItem('pils:convexGroupIdentities') ?? '{}'),
    ),
    sessions: key && legacy ? { [key]: legacy } : {},
    revoked: [],
  };
  await update<SavedSessions>(sessionKey, (current) => current ?? initial, sessionStore);
  // Remove the old credential-bearing record only after its replacement commits.
  localStorage.removeItem('pils:convexSession');
  localStorage.removeItem('pils:convexGroupIdentities');
  return (await get<SavedSessions>(sessionKey, sessionStore))!;
}

export async function persistSharedSession(session: SharedSession | null, changes: SessionChanges) {
  const initial = await readSessions();
  const key = session && (await identityKey(session));
  const forgotten = await Promise.all(changes.forgotten.map(identityKey));
  let committed!: SavedSessions;
  await update<SavedSessions>(
    sessionKey,
    (stored) => {
      committed = mergeSavedSessions(stored ?? initial, session, key, changes, forgotten);
      return committed;
    },
    sessionStore,
  );
  return key ? committed.sessions[key] : null;
}
