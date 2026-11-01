import test from 'node:test';
import assert from 'node:assert/strict';
import { privateSyncClient } from '../src/lib/private-sync-client';
import { identityTransitions } from '../src/lib/identity-transition';
import {
  identityPairLink,
  identityPairTarget,
  nativeIdentityPath,
} from '../src/lib/identity-links';
import type { PrivateSyncState } from '../src/lib/private-sync-state';
import { ConvexError } from 'convex/values';
const base = (): PrivateSyncState => ({
  version: 1,
  plan: [],
  settings: { appearance: 'system', language: 'system', city: 'oslo', showRestrictedVenues: false },
  audience: 'private',
});
function fixture() {
  let saved: any = null,
    local = base(),
    cloud: { revision: number; data: PrivateSyncState | null; updatedAt: number | null } = {
      revision: 0,
      data: null,
      updatedAt: null,
    };
  const operations = new Map<string, number>();
  let loseReply = false,
    applied = 0,
    serial = 0,
    duringRead: (() => void) | null = null;
  const deps = {
    read: async () => structuredClone(saved),
    write: async (next: unknown) => {
      saved = structuredClone(next);
    },
    capture: async () => structuredClone(local),
    apply: async (next: PrivateSyncState) => {
      local = structuredClone(next);
      applied++;
    },
    preserve: async (_data: PrivateSyncState) => {},
    remote: async () => {
      const row = structuredClone(cloud);
      const action = duringRead;
      duringRead = null;
      action?.();
      return row;
    },
    upload: async (pending: { operationId: string; revision: number; data: PrivateSyncState }) => {
      if (operations.has(pending.operationId))
        return { revision: operations.get(pending.operationId)! };
      if (pending.revision !== cloud.revision)
        throw new ConvexError({ code: 'PRIVATE_SYNC_CONFLICT', message: 'Review both versions.' });
      cloud = { revision: cloud.revision + 1, data: structuredClone(pending.data), updatedAt: 1 };
      operations.set(pending.operationId, cloud.revision);
      if (loseReply) {
        loseReply = false;
        throw Error('Lost response');
      }
      return { revision: cloud.revision };
    },
    lock: async <T>(work: () => Promise<T>) => work(),
    unique: () => `sync-test-operation-${++serial}`,
  };
  const client = privateSyncClient(deps);
  return {
    client,
    deps,
    get saved() {
      return saved;
    },
    get local() {
      return local;
    },
    get cloud() {
      return cloud;
    },
    get applied() {
      return applied;
    },
    operations,
    edit: (audience: PrivateSyncState['audience']) => {
      local.audience = audience;
    },
    otherDevice: (audience: PrivateSyncState['audience']) => {
      cloud = { revision: cloud.revision + 1, data: { ...base(), audience }, updatedAt: 2 };
    },
    lose: () => {
      loseReply = true;
    },
    race: (action: () => void) => {
      duringRead = action;
    },
  };
}
test('private sync is optional, retries exact operations after a lost acknowledgement and survives a new coordinator', async () => {
  const f = fixture();
  await f.client.sync();
  assert.equal(f.cloud.revision, 0);
  f.lose();
  await f.client.enable();
  assert.equal(f.cloud.revision, 1);
  assert.ok(f.saved.pending);
  assert.equal(f.client.getSnapshot().error, 'Lost response');
  const restarted = privateSyncClient(f.deps);
  await restarted.load();
  await restarted.sync();
  assert.equal(f.cloud.revision, 1);
  assert.equal(f.operations.size, 1);
  assert.equal(f.saved.pending, undefined);
  await restarted.disable();
  f.edit('friends');
  await restarted.sync();
  assert.equal(f.cloud.revision, 1);
});
test('a fresh populated device never silently replaces a populated cloud; both dirty versions require a choice', async () => {
  const f = fixture();
  f.otherDevice('friends');
  await f.client.enable();
  assert.equal(f.client.getSnapshot().conflict, true);
  assert.equal(f.applied, 0);
  assert.equal(f.cloud.data?.audience, 'friends');
  await f.client.resolve('cloud');
  assert.equal(f.local.audience, 'friends');
  assert.equal(f.applied, 1);
  f.edit('group');
  f.otherDevice('private');
  await f.client.sync();
  assert.equal(f.client.getSnapshot().conflict, true);
  assert.equal(f.local.audience, 'group');
  assert.equal(f.cloud.data?.audience, 'private');
  await f.client.resolve('local');
  assert.equal(f.cloud.data?.audience, 'group');
});
test('clean local devices receive new cloud settings but a concurrent local edit blocks stale restoration', async () => {
  const f = fixture();
  await f.client.enable();
  f.otherDevice('friends');
  await f.client.sync();
  assert.equal(f.local.audience, 'friends');
  f.otherDevice('private');
  f.race(() => f.edit('group'));
  await f.client.sync();
  assert.equal(f.local.audience, 'group');
  assert.match(f.client.getSnapshot().error, /changed during/);
});

test('a definitively rejected concurrent upload remains a resolvable conflict across restart', async () => {
  for (const choice of ['local', 'cloud'] as const) {
    const f = fixture();
    await f.client.enable();
    f.edit('group');
    f.race(() => f.otherDevice('friends'));
    const preserved: PrivateSyncState[] = [];
    f.deps.preserve = async (data: PrivateSyncState) => {
      preserved.push(structuredClone(data));
    };
    await f.client.sync();
    assert.equal(f.client.getSnapshot().conflict, true);
    assert.equal(f.saved.pending, undefined);
    assert.equal(preserved[0].audience, 'group');
    const restarted = privateSyncClient(f.deps);
    await restarted.load();
    await restarted.sync();
    assert.equal(restarted.getSnapshot().conflict, true);
    assert.equal(f.cloud.data?.audience, 'friends');
    await restarted.resolve(choice);
    assert.equal(restarted.getSnapshot().conflict, false);
    assert.equal(f.local.audience, choice === 'local' ? 'group' : 'friends');
    assert.equal(f.cloud.data?.audience, f.local.audience);
  }
});

test('retiring a coordinator drains its delayed read without applying to a newly selected local profile', async () => {
  const f = fixture();
  await f.client.enable();
  f.otherDevice('friends');
  let release!: () => void;
  const blocked = new Promise<void>((resolve) => {
    release = resolve;
  });
  let reached!: () => void;
  const reading = new Promise<void>((resolve) => {
    reached = resolve;
  });
  const remote = f.deps.remote;
  f.deps.remote = async () => {
    const result = await remote();
    reached();
    await blocked;
    return result;
  };
  const running = f.client.sync();
  await reading;
  const stopping = f.client.stop();
  f.edit('private'); // New profile happens to have the same local snapshot as A.
  release();
  await Promise.all([running, stopping]);
  assert.equal(f.applied, 0);
  assert.equal(f.local.audience, 'private');
  await f.client.sync();
  assert.equal(f.applied, 0);
});

test('restoring a saved local version keeps a durable conflict until cloud replacement is explicitly chosen', async () => {
  const f = fixture();
  await f.client.enable();
  await f.client.restoreLocal({ ...base(), audience: 'friends' });
  const restarted = privateSyncClient(f.deps);
  await restarted.load();
  await restarted.sync();
  assert.equal(restarted.getSnapshot().conflict, true);
  assert.equal(f.cloud.data?.audience, 'private');
  await restarted.resolve('local');
  assert.equal(f.cloud.data?.audience, 'friends');
  assert.equal(restarted.getSnapshot().conflict, false);
});
test('an ordinary failed local apply fences a partially installed cloud snapshot across restart', async () => {
  const f = fixture();
  await f.client.enable();
  f.otherDevice('friends');
  const apply = f.deps.apply;
  f.deps.apply = async (data) => {
    await apply(data);
    throw Error('Rollback failed');
  };
  await f.client.sync();
  assert.equal(f.saved.conflict, true);
  assert.equal(f.saved.revision, 1);
  const restarted = privateSyncClient(f.deps);
  await restarted.load();
  await restarted.sync();
  assert.equal(restarted.getSnapshot().conflict, true);
  assert.equal(f.saved.revision, 1, 'An equal, partially installed cloud snapshot is not an ACK');
});
test('local recovery precedes even disabled synchronization and prevents remote reads until complete', async () => {
  const f = fixture();
  await f.client.enable();
  await f.client.disable();
  let fail = true;
  let recoveries = 0;
  const restarted = privateSyncClient({
    ...f.deps,
    async recover() {
      recoveries++;
      if (fail) throw Error('Recovery disk failure');
      return true;
    },
    async remote() {
      assert.fail('Recovery must finish and require conflict review before remote work');
    },
  });
  await restarted.load();
  await restarted.sync();
  assert.match(restarted.getSnapshot().error, /Recovery disk failure/);
  fail = false;
  await restarted.sync();
  assert.equal(recoveries, 2);
  assert.equal(restarted.getSnapshot().enabled, false);
  assert.equal(restarted.getSnapshot().conflict, true);
  assert.equal(f.saved.conflict, true);
});
test('restoring a saved version cannot overwrite an interrupted recovery snapshot', async () => {
  const f = fixture();
  await f.client.enable();
  const restarted = privateSyncClient({
    ...f.deps,
    async recover() {
      f.edit('friends');
      return true;
    },
  });
  await restarted.load();
  await assert.rejects(
    restarted.restoreLocal({ ...base(), audience: 'group' }),
    /interrupted local version was recovered/,
  );
  assert.equal(f.local.audience, 'friends');
  assert.equal(f.applied, 0);
  assert.equal(f.saved.conflict, true);
});
test('identity transition cannot discard a checkpoint before verified local restoration and can resume after a failed apply', async () => {
  const values = new Map<string, any>();
  const transition = identityTransitions('https://test.invalid/path', {
    read: async <T>(key: string) => structuredClone(values.get(key) ?? null) as T,
    write: async (key, value) => {
      values.set(key, structuredClone(value));
    },
  });
  await transition.prepare('switch', 'source');
  await assert.rejects(transition.cancel('target'), /server identity changed/);
  await assert.rejects(
    transition.commit({ userId: 'user', personId: 'target' }, async () => {
      throw Error('disk failed');
    }),
    /disk failed/,
  );
  assert.ok(await transition.read());
  assert.equal(values.has('socialIdentity:https://test.invalid'), false);
  await transition.commit({ userId: 'user', personId: 'target' }, async () => {});
  assert.equal(await transition.read(), null);
  assert.equal(values.get('socialIdentity:https://test.invalid').personId, 'target');
});
test('pairing deep links contain only an expiring claim and never authorize on navigation', () => {
  const id = 'pairingtest123',
    token = 'f'.repeat(64),
    link = identityPairLink(id, token);
  assert.equal(new URL(link).search, '');
  assert.equal(new URL(link).pathname, '/identity-transfer');
  assert.deepEqual(identityPairTarget({}, new URL(link).hash), { id, token });
  assert.equal(nativeIdentityPath(new URL(link)), `/identity-transfer?claim=${id}.${token}`);
  assert.equal(nativeIdentityPath(new URL(link.replace('gaute.beer', 'phishing.invalid'))), null);
  assert.throws(() => identityPairTarget({ claim: `${id}.${token}.extra` }));
});

test('source transfer fences cannot be dismissed as a provider transition', async () => {
  let saved: unknown = null;
  const transition = identityTransitions('https://source.invalid', {
    read: async <T>() => saved as T | null,
    write: async (_key, value) => {
      saved = value;
    },
  });
  await transition.prepare('offer', 'source-owner');
  await assert.rejects(transition.prepare('provider', 'source-owner'), /Finish the saved/);
  await transition.finishOffer();
  assert.equal(await transition.read(), null);
});

test('legacy baseline property order does not turn a clean device into a false conflict after restart', async () => {
  const f = fixture();
  await f.client.enable();
  // An older identity restoration wrote the provider object directly. Neither
  // nested settings order nor the optional absent favourites changes its value.
  f.saved.baseline = JSON.stringify({
    audience: 'private',
    settings: {
      showRestrictedVenues: false,
      city: 'oslo',
      language: 'system',
      appearance: 'system',
    },
    plan: [],
    version: 1,
  });
  f.otherDevice('friends');
  const restarted = privateSyncClient(f.deps);
  await restarted.load();
  await restarted.sync();
  assert.equal(f.applied, 1);
  assert.equal(f.local.audience, 'friends');
  assert.equal(restarted.getSnapshot().conflict, false);
  assert.equal(
    f.operations.size,
    1,
    'Canonical comparison must not upload or acknowledge a false local edit',
  );
});

test('canonical legacy receipt comparison does not prevent explicit recovery from a retired city baseline', async () => {
  const f = fixture();
  await f.client.enable();
  const receipt = JSON.parse(f.saved.baseline);
  receipt.settings.city = 'retired-city';
  f.saved.baseline = JSON.stringify(receipt);
  f.otherDevice('friends');
  const restarted = privateSyncClient(f.deps);
  await restarted.load();
  await restarted.sync();
  assert.equal(restarted.getSnapshot().conflict, true);
  await restarted.resolve('cloud');
  assert.equal(f.local.audience, 'friends');
  assert.equal(restarted.getSnapshot().conflict, false);
  assert.equal(restarted.getSnapshot().error, '');
});
