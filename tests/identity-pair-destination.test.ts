import test from 'node:test';
import assert from 'node:assert/strict';
import { identityPairDestination } from '../src/lib/identity-pair-destination';
function fixture() {
  let saved: any = null,
    session: { userId: string } | null = null,
    creates = 0,
    loseReply = false;
  const deps = {
    read: async () => structuredClone(saved),
    write: async (row: unknown) => {
      saved = structuredClone(row);
    },
    previousUser: async () => 'old-owner-user',
    session: async () => session,
    create: async () => {
      creates++;
      session = { userId: 'isolated-destination' };
      if (loseReply) {
        loseReply = false;
        throw Error('Lost response');
      }
    },
    healthy() {},
    ensureOwner: async () => `person-${session!.userId}`,
  };
  return {
    deps,
    get creates() {
      return creates;
    },
    get saved() {
      return saved;
    },
    lose: () => {
      loseReply = true;
    },
    end: () => {
      session = null;
    },
    live: (userId: string) => {
      session = { userId };
    },
  };
}
test('an explicit recovery pairing creates one isolated destination and resumes a lost reply without replacement guests', async () => {
  const f = fixture();
  f.lose();
  await assert.rejects(identityPairDestination(f.deps)(), /Lost response/);
  assert.equal(f.creates, 1);
  assert.equal(f.saved.phase, 'creating');
  const owner = await identityPairDestination(f.deps)();
  assert.equal(owner.personId, 'person-isolated-destination');
  assert.equal(f.creates, 1);
  assert.equal(f.saved.phase, 'ready');
  assert.deepEqual(await identityPairDestination(f.deps)(), owner);
  assert.equal(f.creates, 1);
});
test('losing the newly created destination credential fails closed and preserves its creation record', async () => {
  const f = fixture();
  await identityPairDestination(f.deps)();
  f.end();
  await assert.rejects(identityPairDestination(f.deps)(), /interrupted/);
  assert.equal(f.creates, 1);
});
test('a live existing destination is reused without creating a guest and cannot be replaced by another user on retry', async () => {
  const f = fixture();
  f.live('populated-owner');
  assert.equal((await identityPairDestination(f.deps)()).personId, 'person-populated-owner');
  assert.equal(f.creates, 0);
  f.live('different-owner');
  await assert.rejects(identityPairDestination(f.deps)(), /destination changed/);
  assert.equal(f.creates, 0);
});
