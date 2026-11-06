import test from 'node:test';
import { seededBrowserStorage } from './browser-seed';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { transformSync } from 'esbuild';
import { SharedQueueSync, type SharedQueueDependencies } from '../src/lib/shared-queue';
import { GroupRequestError } from '../src/lib/group-client';
import { QueueError } from '../convex/error';
import { database } from './convex-fixture';
import * as sessionState from '../src/lib/shared-session-state';
import {
  SHARED_BASE_URL,
  inviteUrl,
  type SharedSession,
  type QueueOperation,
} from '../src/lib/shared-protocol';

const initial = (): SharedSession => ({
  baseUrl: SHARED_BASE_URL,
  token: 't'.repeat(43),
  memberToken: 'm'.repeat(43),
  memberId: 'original-member',
  memberName: 'Original',
  installationId: 'device',
  outbox: [],
  snapshot: {
    revision: 1,
    items: [
      {
        id: 'original-bar',
        venueId: 'original-bar',
        venue: 'Original bar',
        beer: 'Beer',
        price: 60,
        ml: 500,
        done: false,
        note: '',
        condition: 'Regular price',
        addedAt: '2026-10-29',
        rank: 0,
      },
    ],
  },
});
const target = (): SharedSession => ({
  ...initial(),
  token: 'u'.repeat(43),
  memberToken: 'n'.repeat(43),
  memberId: 'target-member',
  memberName: 'Target',
  snapshot: {
    revision: 2,
    items: [{ ...initial().snapshot.items[0], id: 'target-bar', venueId: 'target-bar' }],
  },
});
const deferred = () => {
  let resolve!: () => void;
  const promise = new Promise<void>((done) => {
    resolve = done;
  });
  return { promise, resolve };
};

function browser(
  first: SharedSession | null = initial(),
  request?: SharedQueueDependencies['request'],
) {
  const records = new Map<string, unknown>();
  const local = new Map<string, string>();
  let writes = Promise.resolve();
  const idb = {
    createStore: (name: string) => name,
    get: async (key: string, store: string) => structuredClone(records.get(store + key)),
    set: async (key: string, value: unknown, store: string) => {
      records.set(store + key, structuredClone(value));
    },
    update: (key: string, update: (value: any) => unknown, store: string) => {
      const task = writes
        .catch(() => {})
        .then(() => {
          records.set(
            store + key,
            structuredClone(update(structuredClone(records.get(store + key)))),
          );
        });
      writes = task;
      return task;
    },
  };
  const code = transformSync(readFileSync('src/lib/storage.web.ts', 'utf8'), {
    loader: 'ts',
    format: 'cjs',
  }).code;
  const module = { exports: {} as typeof import('../src/lib/storage.web') };
  new Function('require', 'module', 'exports', 'localStorage', code)(
    (id: string) => (id === 'idb-keyval' ? idb : sessionState),
    module,
    module.exports,
    {
      getItem: (key: string) => local.get(key) ?? null,
      setItem: (key: string, value: string) => local.set(key, value),
      removeItem: (key: string) => local.delete(key),
    },
  );
  const storage = seededBrowserStorage(module.exports, first);
  const controller = (overrides: Partial<SharedQueueDependencies> = {}) => {
    const plans: unknown[] = [];
    const sync = new SharedQueueSync((plan) => plans.push(structuredClone(plan)), {
      readState: storage.readState,
      writeState: storage.writeState,
      persistSession: storage.persistSharedSession,
      request:
        request ??
        (async (method) => {
          if (method === 'deleteMembership') return { deleted: true };
          return structuredClone(target().snapshot);
        }),
      subscribe: () => () => {},
      close() {},
      ...overrides,
    });
    return { sync, plans };
  };
  const remember = (session: SharedSession) =>
    storage.writeState('convexGroupIdentities', {
      [session.baseUrl + '#' + session.token]: {
        memberToken: session.memberToken,
        memberName: session.memberName,
      },
    });
  return { controller, storage, records, remember };
}

test('edits during a blocked candidate join stay in the original group and cancel cutover', async () => {
  const h = browser();
  await h.remember(target());
  const blocked = deferred(),
    release = deferred();
  let hold = true;
  const { sync, plans } = h.controller({
    persistSession: async (session, changes) => {
      if (hold && session?.token === target().token) {
        hold = false;
        blocked.resolve();
        await release.promise;
      }
      return h.storage.persistSharedSession(session, changes);
    },
  });
  await sync.hydrate();
  const original = sync.session;
  const joining = sync.join(inviteUrl(SHARED_BASE_URL, target().token));
  await blocked.promise;
  assert.equal(sync.session, original);
  sync.patch('original-bar', { note: 'Typed while joining' });
  assert.equal(sync.session, original);
  assert.equal(sync.session!.outbox[0].itemId, 'original-bar');
  release.resolve();
  await assert.rejects(() => joining, /pending changes/);
  await sync.flushForRestart();
  assert.equal(sync.session, original);
  assert.equal((await h.storage.readState<SharedSession>('convexSession'))!.token, initial().token);
  assert.equal((plans.at(-1) as any[])[0].note, 'Typed while joining');
  const reload = h.controller().sync;
  await reload.hydrate();
  assert.equal(reload.session!.outbox[0].patch!.note, 'Typed while joining');
});

test('failed candidate persistence leaves the previous controller and rendered group intact', async () => {
  const h = browser();
  await h.remember(target());
  const { sync, plans } = h.controller({
    persistSession: async (session, changes) => {
      if (session?.token === target().token) throw new Error('Disk full');
      return h.storage.persistSharedSession(session, changes);
    },
  });
  await sync.hydrate();
  const original = sync.session;
  await assert.rejects(() => sync.join(inviteUrl(SHARED_BASE_URL, target().token)), /Disk full/);
  assert.equal(sync.session, original);
  assert.equal((plans.at(-1) as any[])[0].id, 'original-bar');
  assert.equal((await h.storage.readState<SharedSession>('convexSession'))!.token, initial().token);
});

test('candidate activation adopts archived pending operations and the newest stored snapshot', async () => {
  const h = browser();
  const archived = target();
  archived.snapshot.revision = 8;
  archived.snapshot.items[0].done = true;
  const operation: QueueOperation = {
    id: 'archived-note',
    type: 'patch',
    itemId: 'target-bar',
    patch: { note: 'Saved offline' },
  };
  archived.outbox = [operation];
  await h.remember(archived);
  await h.storage.persistSharedSession(archived, {
    added: [operation],
    accepted: [],
    forgotten: [],
  });
  await h.storage.persistSharedSession(initial(), { added: [], accepted: [], forgotten: [] });
  const { sync, plans } = h.controller();
  await sync.hydrate();
  await sync.join(inviteUrl(SHARED_BASE_URL, archived.token));
  assert.equal(sync.pending, 1);
  assert.equal(sync.session!.snapshot.revision, 8);
  assert.deepEqual(sync.session!.outbox, [operation]);
  assert.equal((plans.at(-1) as any[])[0].note, 'Saved offline');
  assert.equal((plans.at(-1) as any[])[0].done, true);
});

test('a candidate deleted in another controller after commit is never published', async () => {
  const h = browser(null);
  await h.remember(target());
  const committed = deferred(),
    release = deferred();
  let hold = true;
  const { sync, plans } = h.controller({
    persistSession: async (session, changes) => {
      const saved = await h.storage.persistSharedSession(session, changes);
      if (hold && session?.token === target().token) {
        hold = false;
        committed.resolve();
        await release.promise;
      }
      return saved;
    },
  });
  await sync.hydrate();
  const invite = inviteUrl(SHARED_BASE_URL, target().token);
  const joining = sync.join(invite);
  await committed.promise;
  const other = h.controller().sync;
  await other.hydrate();
  await other.deleteGroupIdentity(invite);
  release.resolve();
  await assert.rejects(() => joining, /identity was deleted/);
  assert.equal(sync.session, null);
  assert.ok(plans.every((plan) => plan === null));
  assert.equal(await h.storage.readState('convexSession'), null);
  assert.equal(sync.savedGroups.length, 0);
});

test('a stale editor explicitly reopens its invite with a fresh identity and drops revoked edits', async () => {
  const { queue } = database();
  const host = await queue.create('Host');
  await queue.member(host.token, { name: 'Peer' });
  const original: SharedSession = {
    ...initial(),
    token: host.token,
    memberToken: host.memberToken,
    adminToken: host.adminToken,
    memberId: host.memberId,
    snapshot: host.snapshot,
  };
  const h = browser(original, async (method, credentials, input) => {
    try {
      if (method === 'snapshot') return await queue.get(credentials!.token, credentials);
      if (method === 'prepareJoin') return await queue.prepareJoin(credentials!.token);
      if (method === 'member') return await queue.member(credentials!.token, input, credentials);
      if (method === 'deleteMembership')
        return await queue.deleteMembership(credentials!.token, credentials);
      throw new Error('Unexpected method ' + method);
    } catch (error) {
      if (error instanceof QueueError)
        throw new GroupRequestError(error.message, false, error.status);
      throw error;
    }
  });
  const a = h.controller().sync,
    b = h.controller().sync;
  await Promise.all([a.hydrate(), b.hydrate()]);
  b.patch('revoked-bar', { note: 'Private edit from deleted identity' });
  await b.flushForRestart();
  const invite = inviteUrl(SHARED_BASE_URL, host.token);
  await a.deleteGroupIdentity(invite);
  await assert.rejects(() => b.flushForRestart(), /identity was deleted/);
  await b.join(invite, 'Returned');
  assert.notEqual(b.session!.memberToken, host.memberToken);
  assert.equal(b.pending, 0);
  assert.equal(b.session!.snapshot.metadata!.members.length, 2);
  assert.equal(
    (await queue.get(host.token)).metadata.members.filter((member) => member.name === 'Returned')
      .length,
    1,
  );
  const saved = JSON.stringify([...h.records.values()]);
  assert.equal(saved.includes('Private edit from deleted identity'), false);
  const reload = h.controller().sync;
  await reload.hydrate();
  assert.equal(reload.session!.memberToken, b.session!.memberToken);
});

test('another remembered credential for an invite cannot falsely revoke a valid session or discard its edits', async () => {
  const h = browser();
  const { sync } = h.controller();
  await sync.hydrate();
  const original = sync.session;
  sync.patch('original-bar', { note: 'Still valid and offline' });
  await sync.flushForRestart();
  await h.remember({ ...initial(), memberToken: 'another-valid-identity'.padEnd(43, 'x') });
  await sync.join(inviteUrl(SHARED_BASE_URL, initial().token));
  assert.equal(sync.session, original);
  assert.equal(sync.pending, 1);
  assert.equal(sync.session!.outbox[0].patch!.note, 'Still valid and offline');
  await assert.rejects(() => sync.leave(), /pending changes/);
  assert.equal(sync.session, original);
});
