import test from 'node:test';
import assert from 'node:assert/strict';
import {
  accountNameView,
  normalizeAccountName,
  readAccountName,
  restoredAccountName,
  saveAccountName,
  type AccountNameProfile,
} from '../src/lib/account-name';
import { privateLocalLock } from '../src/lib/private-local-edits';
import { privateRealm, webLocks } from './helpers/private-realms';
import { queueJoinTarget } from '../src/lib/app-links';
import { retainJoinHash } from '../src/lib/join-account-name';
import { SHARED_BASE_URL } from '../src/lib/shared-protocol';

const origin = 'https://gaute.beer';
const checkpoint = `socialIdentity:${origin}`;
function deferred() {
  let resolve!: () => void;
  const promise = new Promise<void>((done) => {
    resolve = done;
  });
  return { promise, resolve };
}
function harness(owner: string | null = 'person-a') {
  const realm = privateRealm(webLocks());
  const state = new Map<string, unknown>([
    [checkpoint, owner ? { version: 1, kind: 'owned', personId: owner } : null],
    ['profile', { version: 1, displayName: 'Local name' }],
  ]);
  const read = async <T>(key: string) => structuredClone(state.get(key) ?? null) as T | null;
  const write = async (key: string, value: unknown) => {
    state.set(key, structuredClone(value));
  };
  realm.coordination.configurePrivateLocalStorage({ origin, read, write, lock: realm.lock });
  realm.coordination.bindPrivateLocalOwner(owner);
  const calls: string[] = [];
  const deps = {
    read,
    coordinate: realm.coordination.coordinatePrivateLocalSystem,
    assertCurrent: () => {},
    saveLocal: async (
      displayName: string,
      pendingSocialName?: AccountNameProfile['pendingSocialName'],
    ) => {
      calls.push('local:' + displayName);
      await write('profile', {
        version: 1,
        displayName,
        ...(pendingSocialName ? { pendingSocialName } : {}),
      });
    },
    saveSocial: async (name: string, expectedOwner: string) => {
      calls.push(`social:${expectedOwner}:${name}`);
    },
    renameGroup: async (name: string) => {
      calls.push('group:' + name);
    },
  };
  return { realm, state, read, write, deps, calls };
}

test('the live selected name is authoritative, including absence; previous-owner names are never reused', () => {
  const local = {
    owner: 'person-a',
    profile: { version: 1 as const, displayName: 'Previous owner' },
  };
  assert.equal(
    accountNameView(local, 'person-b', { id: 'person-b', displayName: 'Destination' }, true, origin)
      .displayName,
    'Destination',
  );
  assert.equal(
    accountNameView(local, 'person-b', { id: 'person-b' }, true, origin).displayName,
    '',
  );
  assert.equal(accountNameView(local, 'person-b', undefined, false, origin).displayName, '');
  assert.equal(
    accountNameView(
      local,
      'person-b',
      { id: 'person-a', displayName: 'Stale server' },
      true,
      origin,
    ).displayName,
    '',
  );
  assert.equal(
    accountNameView(local, 'person-a', undefined, false, origin).displayName,
    'Previous owner',
  );
});

test('Account normalizes once and updates selected social person, local profile, then current editable group', async () => {
  const h = harness();
  const result = await saveAccountName('  A\u030ase   Nord  ', 'person-a', origin, true, h.deps);
  assert.deepEqual(result, { localOnly: false });
  assert.deepEqual(h.calls, ['social:person-a:Åse Nord', 'local:Åse Nord', 'group:Åse Nord']);
  assert.equal((await readAccountName(origin, h.deps)).profile.displayName, 'Åse Nord');
});

test('local saves work with social disabled and no identity', async () => {
  const h = harness(null);
  await saveAccountName('Local only', null, origin, false, {
    ...h.deps,
    saveSocial: undefined,
    renameGroup: undefined,
  });
  assert.deepEqual(h.calls, ['local:Local only']);
});

test('offline known-owner edits persist a retry intent bound to that owner, and retry clears it', async () => {
  const h = harness();
  assert.deepEqual(
    await saveAccountName('Offline edit', 'person-a', origin, true, {
      ...h.deps,
      saveSocial: undefined,
    }),
    { localOnly: true },
  );
  assert.deepEqual(h.calls, ['local:Offline edit']);
  const local = await readAccountName(origin, h.deps);
  assert.deepEqual(local.profile.pendingSocialName, { origin, personId: 'person-a' });
  const live = { id: 'person-a', displayName: 'Server name' };
  assert.deepEqual(accountNameView(local, 'person-a', live, true, origin), {
    displayName: 'Server name',
    pendingName: 'Offline edit',
  });
  assert.equal(
    accountNameView(local, 'person-b', { id: 'person-b', displayName: 'Destination' }, true, origin)
      .pendingName,
    undefined,
  );
  await saveAccountName('Offline edit', 'person-a', origin, true, h.deps);
  assert.equal((await readAccountName(origin, h.deps)).profile.pendingSocialName, undefined);
});

test('a failed remote save leaves the local name and group intact; partial local/group failures are explicit', async () => {
  const remote = harness();
  await assert.rejects(
    saveAccountName('New name', 'person-a', origin, true, {
      ...remote.deps,
      saveSocial: async () => {
        throw Error('Offline');
      },
    }),
    /Offline/,
  );
  assert.deepEqual(remote.calls, []);
  assert.equal((await readAccountName(origin, remote.deps)).profile.displayName, 'Local name');
  const local = harness();
  await assert.rejects(
    saveAccountName('New name', 'person-a', origin, true, {
      ...local.deps,
      saveLocal: async () => {
        throw Error('Disk full');
      },
    }),
    /updated for friends, but could not be saved on this device/,
  );
  assert.deepEqual(local.calls, ['social:person-a:New name']);
  const group = harness();
  await assert.rejects(
    saveAccountName('New name', 'person-a', origin, true, {
      ...group.deps,
      renameGroup: async () => {
        throw Error('Offline');
      },
    }),
    /saved, but this group could not be updated/,
  );
  assert.equal((await readAccountName(origin, group.deps)).profile.displayName, 'New name');
});

test('a queued name save cannot overwrite a destination installed by a profile switch', async () => {
  const h = harness();
  const entered = deferred(),
    release = deferred();
  const switching = h.realm.lock(privateLocalLock(origin), async () => {
    entered.resolve();
    await release.promise;
    await h.write(checkpoint, { version: 1, kind: 'owned', personId: 'person-b' });
    await h.write('profile', { version: 1, displayName: 'Named destination' });
    h.realm.coordination.bindPrivateLocalOwner('person-b');
  });
  await entered.promise;
  const saving = saveAccountName('Stale input', 'person-a', origin, true, h.deps);
  release.resolve();
  await switching;
  await assert.rejects(saving, /selected profile changed/);
  assert.deepEqual(h.calls, []);
  assert.equal((await readAccountName(origin, h.deps)).profile.displayName, 'Named destination');
});

test('a save holds the private origin lock through asynchronous social, local, and group writes', async () => {
  const h = harness();
  const entered = deferred(),
    release = deferred();
  const saving = saveAccountName('Saved first', 'person-a', origin, true, {
    ...h.deps,
    saveSocial: async (name, expectedOwner) => {
      await h.deps.saveSocial(name, expectedOwner);
      entered.resolve();
      await release.promise;
    },
  });
  await entered.promise;
  let installed = false;
  const switching = h.realm.lock(privateLocalLock(origin), async () => {
    installed = true;
    await h.write(checkpoint, { version: 1, kind: 'owned', personId: 'person-b' });
    await h.write('profile', { version: 1, displayName: 'Named destination' });
  });
  await Promise.resolve();
  assert.equal(installed, false);
  release.resolve();
  await saving;
  await switching;
  assert.deepEqual(h.calls, [
    'social:person-a:Saved first',
    'local:Saved first',
    'group:Saved first',
  ]);
  assert.equal((await readAccountName(origin, h.deps)).profile.displayName, 'Named destination');
});

test('owner and current-screen fences are checked again after a delayed remote write', async () => {
  const h = harness();
  await assert.rejects(
    saveAccountName('Delayed input', 'person-a', origin, true, {
      ...h.deps,
      saveSocial: async () => {
        await h.write(checkpoint, { version: 1, kind: 'owned', personId: 'person-b' });
        await h.write('profile', { version: 1, displayName: 'Destination' });
      },
    }),
    /selected profile changed/,
  );
  assert.deepEqual(h.calls, []);
  let active = true;
  const current = harness();
  await assert.rejects(
    saveAccountName('Delayed input', 'person-a', origin, true, {
      ...current.deps,
      assertCurrent: () => {
        if (!active) throw Error('Profile changed');
      },
      saveSocial: async () => {
        active = false;
      },
    }),
    /Profile changed/,
  );
  assert.deepEqual(current.calls, []);
});

test('pending transitions, deletion, and incomplete guest initialization fence every name write', async () => {
  for (const marker of [`identityTransition:${origin}`, `socialDeletion:${origin}`, checkpoint]) {
    const h = harness();
    await h.write(
      marker,
      marker === checkpoint ? { version: 1, kind: 'creating' } : { pending: true },
    );
    await assert.rejects(saveAccountName('New name', 'person-a', origin, true, h.deps));
    assert.deepEqual(h.calls, []);
  }
});

test('invalid and unsafe names fail before any write', async () => {
  for (const value of ['', ' '.repeat(4), 'a'.repeat(41), 'A\u0000B', 'fuck']) {
    const h = harness();
    await assert.rejects(saveAccountName(value, 'person-a', origin, true, h.deps));
    assert.deepEqual(h.calls, []);
  }
  assert.equal(normalizeAccountName('  A\u030ase   Nord '), 'Åse Nord');
});

test('visiting Account and normal Back retain editable and read-only invitation capabilities and saved routes', () => {
  for (const token of ['a'.repeat(43), 'view.' + 'b'.repeat(64) + '.' + 'c'.repeat(43)]) {
    const viewer = token.startsWith('view.');
    const original = `#${viewer ? 'view' : 'session'}=${token}&route=pub-walk`;
    let hash = retainJoinHash('', '/join', original);
    hash = retainJoinHash(hash, '/account', '');
    hash = retainJoinHash(hash, '/join', '');
    const target = queueJoinTarget({}, hash);
    assert.equal(target.token, token);
    assert.equal(target.viewer, viewer);
    assert.equal(target.route, 'pub-walk');
    assert.equal(target.invite, `${SHARED_BASE_URL}/join${original}`);
    const replacement = '#session=' + 'd'.repeat(43);
    assert.equal(
      queueJoinTarget({}, retainJoinHash(hash, '/join', replacement)).token,
      'd'.repeat(43),
    );
  }
});

test('restoration retains a retry draft only for the exact owner and origin; server names remain authoritative', () => {
  const archived: AccountNameProfile = {
    version: 1,
    displayName: 'Offline A',
    pendingSocialName: { origin, personId: 'a' },
  };
  assert.equal(restoredAccountName(origin, 'a', 'Live A', archived), archived);
  assert.deepEqual(
    accountNameView(
      { owner: 'a', profile: archived },
      'a',
      { id: 'a', displayName: 'Live A' },
      true,
      origin,
    ),
    { displayName: 'Live A', pendingName: 'Offline A' },
  );
  assert.deepEqual(restoredAccountName(origin, 'b', 'Named B', archived), {
    version: 1,
    displayName: 'Named B',
  });
  assert.deepEqual(restoredAccountName('https://another.example', 'a', 'Live A', archived), {
    version: 1,
    displayName: 'Live A',
  });
});

test('a name deliberately saved before the first session stays a private review draft after connection and restore', async () => {
  const h = harness(null);
  await saveAccountName('Offline first name', null, origin, true, {
    ...h.deps,
    saveSocial: undefined,
    renameGroup: undefined,
  });
  assert.deepEqual(h.calls, ['local:Offline first name']);
  h.state.set(checkpoint, { version: 1, kind: 'owned', personId: 'fresh-owner' });
  const local = await readAccountName(origin, h.deps);
  assert.deepEqual(
    accountNameView(
      local,
      'fresh-owner',
      { id: 'fresh-owner', displayName: 'Server name' },
      true,
      origin,
    ),
    {
      displayName: 'Server name',
      pendingName: 'Offline first name',
    },
  );
  const restored = restoredAccountName(origin, 'fresh-owner', 'Server name', local.profile)!;
  assert.deepEqual(restored.pendingSocialName, { origin, personId: 'fresh-owner' });
  assert.equal(restored.displayName, 'Offline first name');
  assert.equal(
    restoredAccountName(origin, 'another-owner', 'Destination', restored)?.displayName,
    'Destination',
  );
  assert.deepEqual(h.calls, ['local:Offline first name']);
});
