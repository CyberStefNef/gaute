import test from 'node:test';
import assert from 'node:assert/strict';
import { convexTest } from 'convex-test';
import { makeFunctionReference } from 'convex/server';
import schema from '../convex/schema';
import { authComponent } from '../convex/auth';
import { ensurePerson, grantPersonAccess, selectPerson } from '../convex/personIdentity';
import { readPrivateSync } from '../convex/privateSync';

test('actual public mutations bind delayed writes to the reviewed owner inside the transaction', async (context) => {
  const old = process.env.GAUTE_SOCIAL_ENABLED,
    keys = process.env.GAUTE_PRIVATE_DATA_KEYS;
  process.env.GAUTE_SOCIAL_ENABLED = '1';
  process.env.GAUTE_PRIVATE_DATA_KEYS = JSON.stringify({
    active: 'test',
    keys: { test: Buffer.alloc(32, 71).toString('base64') },
  });
  context.after(() => {
    if (old === undefined) delete process.env.GAUTE_SOCIAL_ENABLED;
    else process.env.GAUTE_SOCIAL_ENABLED = old;
    if (keys === undefined) delete process.env.GAUTE_PRIVATE_DATA_KEYS;
    else process.env.GAUTE_PRIVATE_DATA_KEYS = keys;
  });
  // Synthetic auth only: use real public handlers and session/profile mappings.
  context.mock.method(authComponent, 'getAuthUser', async () => ({ _id: 'source' }) as any);
  const t = convexTest(schema, {
    '../convex/_generated/server.js': () => import('../convex/_generated/server.js'),
    '../convex/people.ts': () => import('../convex/people'),
    '../convex/privateSync.ts': () => import('../convex/privateSync'),
  });
  const [a, b] = await t.run(async (ctx) => {
    const a = await ensurePerson(ctx, 'source', 'source-session'),
      b = await ensurePerson(ctx, 'target', 'target-session');
    await grantPersonAccess(ctx, 'source', b);
    await selectPerson(ctx, 'source', 'source-session', a);
    return [a, b];
  });
  const client = t.withIdentity({ subject: 'source', sessionId: 'source-session' });
  assert.equal((await client.query(makeFunctionReference<'query'>('people:me'), {})).id, a);
  // Switch after the old client's ownership preflight but before its mutation.
  await t.run((ctx) => selectPerson(ctx, 'source', 'source-session', b));
  const data = {
    version: 1,
    plan: [],
    settings: { appearance: 'dark', language: 'en', city: 'oslo', showRestrictedVenues: false },
    audience: 'private',
  };
  const write = makeFunctionReference<'mutation'>('privateSync:write');
  await assert.rejects(
    client.mutation(write, {
      expectedPersonId: a,
      expectedRevision: 0,
      operationId: 'delayed-source-upload',
      data,
    }),
    /Identity changed/,
  );
  await assert.rejects(
    client.mutation(makeFunctionReference<'mutation'>('people:setName'), {
      _expectedPersonId: a,
      displayName: 'Source name',
    }),
    /Identity changed/,
  );
  assert.equal((await t.run((ctx) => readPrivateSync(ctx, b))).data, null);
  assert.equal((await t.run((ctx) => ctx.db.get(b)))!.displayName, '');
  await client.mutation(write, {
    expectedPersonId: b,
    _expectedPersonId: b,
    expectedRevision: 0,
    operationId: 'current-target-upload',
    data,
  });
  assert.equal((await t.run((ctx) => readPrivateSync(ctx, b))).data?.settings.appearance, 'dark');
  assert.equal((await t.run((ctx) => readPrivateSync(ctx, a))).data, null);
});
