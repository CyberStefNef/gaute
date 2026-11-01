import test from 'node:test';
import assert from 'node:assert/strict';
import { database } from './convex-fixture';
import {
  ensurePerson,
  findPerson,
  linkRecoveryAuth,
  maySelectPerson,
  selectPerson,
} from '../convex/personIdentity';
import { IdentityModel, identityDigest } from '../convex/identityModel';
import { openPrivate, sealPrivate } from '../convex/privateEnvelope';
import { readPrivateSync, writePrivateSync } from '../convex/privateSync';

const oldRing = process.env.GAUTE_PRIVATE_DATA_KEYS;
process.env.GAUTE_PRIVATE_DATA_KEYS = JSON.stringify({
  active: 'test',
  keys: { test: Buffer.alloc(32, 17).toString('base64') },
});
test.after(() => {
  if (oldRing === undefined) delete process.env.GAUTE_PRIVATE_DATA_KEYS;
  else process.env.GAUTE_PRIVATE_DATA_KEYS = oldRing;
});
async function fixture() {
  const f = database();
  const [source, target, stranger] = await f.t.run(async (ctx) => {
    const ids = [];
    for (const user of ['source', 'target', 'stranger']) {
      const id = await ensurePerson(ctx, user, `${user}-session`);
      await selectPerson(ctx, user, `${user}-session`, id);
      ids.push(id);
    }
    return ids;
  });
  const active = new Set(['source-session', 'target-session', 'stranger-session']);
  const revoked: string[] = [];
  const call = <T>(user: string, fn: (model: IdentityModel) => Promise<T>) =>
    f.t.run((ctx) =>
      fn(
        new IdentityModel(
          ctx,
          { userId: user, sessionId: `${user}-session` },
          {
            active: async (user, session) => active.has(session) && session.startsWith(user),
            revoke: async (session) => {
              active.delete(session);
              revoked.push(session);
            },
          },
        ),
      ),
    );
  return { ...f, source, target, stranger, call, active, revoked };
}
test('private envelopes authenticate their owner, resist tampering and support the full allowed record size', async () => {
  const value = { text: 'x'.repeat(400_000) },
    sealed = await sealPrivate(value, 'owner-one');
  assert.ok(!sealed.includes('xxxxxxxx'));
  assert.deepEqual(await openPrivate(sealed, 'owner-one'), value);
  await assert.rejects(openPrivate(sealed, 'owner-two'), /could not be opened/);
  const parts = sealed.split('.');
  parts[2] = (parts[2][0] === 'A' ? 'B' : 'A') + parts[2].slice(1);
  await assert.rejects(openPrivate(parts.join('.'), 'owner-one'), /could not be opened/);
});
test('pairing requires destination claim, matching source approval and a live unchanged source', async () => {
  const { call, t, source, target, revoked } = await fixture();
  const offer = await call('source', (model) => model.offer('transfer'));
  assert.notEqual((await t.run((ctx) => ctx.db.get(offer.id)))?.tokenHash, offer.token);
  assert.equal(
    (await t.run((ctx) => ctx.db.get(offer.id)))?.tokenHash,
    await identityDigest(offer.token),
  );
  await assert.rejects(
    call('target', (m) => m.claim(offer.id, '0'.repeat(64))),
    /unavailable/,
  );
  const claim = await call('target', (m) => m.claim(offer.id, offer.token));
  await assert.rejects(
    call('stranger', (m) => m.claim(offer.id, offer.token)),
    /unavailable/,
  );
  await assert.rejects(
    call('target', (m) => m.acknowledge(offer.id, target)),
    /approval/,
  );
  await assert.rejects(
    call('source', (m) => m.approve(offer.id, 'wrong')),
    /matching code/,
  );
  await call('source', (m) => m.approve(offer.id, claim.confirmation));
  await assert.rejects(
    call('target', (m) => m.acknowledge(offer.id, null)),
    /Destination changed/,
  );
  assert.deepEqual(revoked, []);
  await call('target', (m) => m.acknowledge(offer.id, target));
  await call('target', (m) => m.acknowledge(offer.id, target));
  assert.deepEqual(revoked, ['source-session']);
  assert.equal((await t.run((ctx) => findPerson(ctx, 'target', 'target-session')))?._id, source);
  assert.equal(await t.run((ctx) => maySelectPerson(ctx, 'target', target)), true);
  await call('target', (m) => m.switchProfile(target, source));
  assert.equal((await t.run((ctx) => findPerson(ctx, 'target', 'target-session')))?._id, target);
  await assert.rejects(
    call('stranger', (m) => m.switchProfile(source, target)),
    /selection changed/,
  );
});
test('a revoked source and expired pairing cannot grant access', async () => {
  const { call, active, t, target } = await fixture();
  const first = await call('source', (m) => m.offer('sync'));
  const claimed = await call('target', (m) => m.claim(first.id, first.token));
  await call('source', (m) => m.approve(first.id, claimed.confirmation));
  active.delete('source-session');
  await assert.rejects(
    call('target', (m) => m.acknowledge(first.id, target)),
    /source session/,
  );
  active.add('source-session');
  await t.run((ctx) => ctx.db.patch(first.id, { expiresAt: Date.now() - 1 }));
  await assert.rejects(
    call('target', (m) => m.acknowledge(first.id, target)),
    /approval/,
  );
  assert.equal((await t.run((ctx) => findPerson(ctx, 'target', 'target-session')))?._id, target);
});
test('transfer rotates remembered group capabilities and sync pairing preserves the source', async () => {
  const { call, queue, t, source, target, revoked } = await fixture();
  const group = await queue.create('Source');
  await call('source', (m) =>
    m.saveGroups([
      { token: group.token, memberToken: group.memberToken, adminToken: group.adminToken },
    ]),
  );
  const offer = await call('source', (m) => m.offer('transfer'));
  const claim = await call('target', (m) => m.claim(offer.id, offer.token));
  await call('source', (m) => m.approve(offer.id, claim.confirmation));
  await call('target', (m) => m.acknowledge(offer.id, target));
  const restored = await call('target', (m) => m.restoreGroups());
  assert.equal(restored.length, 1);
  assert.notEqual(restored[0].memberToken, group.memberToken);
  assert.notEqual(restored[0].adminToken, group.adminToken);
  await assert.rejects(queue.get(group.token, { memberToken: group.memberToken }));
  assert.equal(
    (await queue.get(group.token, { memberToken: restored[0].memberToken })).metadata.members[0]
      .name,
    'Source',
  );
  const stored = await t.run((ctx) => ctx.db.query('personGroupVault').collect());
  assert.ok(!JSON.stringify(stored).includes(restored[0].memberToken));
  assert.equal((await t.run((ctx) => findPerson(ctx, 'target', 'target-session')))?._id, source);
  assert.deepEqual(revoked, ['source-session']);
  const sync = await call('target', (m) => m.offer('sync'));
  const syncClaim = await call('stranger', (m) => m.claim(sync.id, sync.token));
  await call('target', (m) => m.approve(sync.id, syncClaim.confirmation));
  const stranger = await t.run((ctx) => findPerson(ctx, 'stranger', 'stranger-session'));
  await call('stranger', (m) => m.acknowledge(sync.id, stranger!._id));
  assert.deepEqual(revoked, ['source-session']);
});
test('verified recovery linking preserves both populated profiles and unrelated sessions', async () => {
  const { t, source, target } = await fixture();
  await t.run((ctx) =>
    linkRecoveryAuth(ctx, 'source', 'source-session', 'target', 'new-provider-session'),
  );
  await t.run((ctx) =>
    linkRecoveryAuth(ctx, 'source', 'source-session', 'target', 'new-provider-session'),
  );
  assert.equal(
    (await t.run((ctx) => findPerson(ctx, 'target', 'new-provider-session')))?._id,
    source,
  );
  assert.equal((await t.run((ctx) => findPerson(ctx, 'target', 'target-session')))?._id, target);
  assert.equal(await t.run((ctx) => maySelectPerson(ctx, 'target', source)), true);
});
test('private sync uses owner-bound encryption, optimistic concurrency and exact operation replay', async () => {
  const { t, source, target } = await fixture();
  const data = {
    version: 1,
    plan: [],
    settings: {
      appearance: 'system',
      language: 'system',
      city: 'oslo',
      showRestrictedVenues: false,
    },
    audience: 'private',
  };
  const save = (op: string, revision: number, value = data) =>
    t.run((ctx) => writePrivateSync(ctx, source, op, revision, value));
  assert.deepEqual(await save('private-sync-test-one', 0), { revision: 1 });
  assert.deepEqual(await save('private-sync-test-one', 0), { revision: 1 });
  await assert.rejects(
    save('private-sync-test-one', 0, { ...data, audience: 'friends' }),
    /already used/,
  );
  await assert.rejects(save('private-sync-test-two', 0), /another device/);
  assert.equal((await t.run((ctx) => readPrivateSync(ctx, target))).data, null);
  assert.deepEqual((await t.run((ctx) => readPrivateSync(ctx, source))).data, data);
  await assert.rejects(
    save('private-sync-secret-op', 1, { ...data, token: 'forbidden' } as typeof data),
    /Credentials/,
  );
  const stored = await t.run((ctx) => ctx.db.query('personCloudState').first());
  assert.ok(!JSON.stringify(stored).includes('showRestrictedVenues'));
});
