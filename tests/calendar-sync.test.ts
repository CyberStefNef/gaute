import assert from 'node:assert/strict';
import { CALENDAR_ENV, withEnv } from './test-env';
import test, { type TestContext } from 'node:test';
import { convexTest } from 'convex-test';
import { makeFunctionReference } from 'convex/server';
import { v } from 'convex/values';
import schema from '../convex/schema';
import { internalAction } from '../convex/_generated/server';
import { deliverCalendar } from '../convex/calendarWorker';
import type { CalendarProvider } from '../server/calendar/model';
import { CalendarSync } from '../convex/calendarSync';
import type { Id } from '../convex/_generated/dataModel';
import { randomBytes } from 'node:crypto';
import { sealCalendarCredential } from '../server/calendar/credentials';
import { GOOGLE_CALENDAR_SCOPE } from '../server/calendar/google';

const projection = {
  title: 'Friday plan',
  url: 'https://gaute.beer/event/friday',
  when: { kind: 'date' as const, date: '2026-11-13', timeZone: 'Europe/Oslo' },
};
test('a stale concurrent credential refresh cannot overwrite a newer stored grant', async (context) => {
  const { t, register } = database(context);
  const connectionId = await register();
  const rotate = makeFunctionReference<'mutation'>('calendarSync:rotateCredential');
  await t.mutation(rotate, {
    connectionId,
    generation: 1,
    expectedCredential: 'sealed-secret',
    credential: 'sealed-new',
  });
  await assert.rejects(
    t.mutation(rotate, {
      connectionId,
      generation: 1,
      expectedCredential: 'sealed-secret',
      credential: 'sealed-stale',
    }),
  );
  assert.equal((await t.run((ctx) => ctx.db.get(connectionId)))?.credential, 'sealed-new');
});
function database(context: TestContext, provider?: CalendarProvider) {
  context.mock.timers.enable({ apis: ['setTimeout'] });
  withEnv(context, CALENDAR_ENV);
  const t = convexTest(schema, {
    '../convex/_generated/server.js': () => import('../convex/_generated/server.js'),
    '../convex/calendarSync.ts': () => import('../convex/calendarSync'),
    '../convex/calendarConnections.ts': () => import('../convex/calendarConnections'),
    '../convex/calendarDelivery.ts': async () => ({
      deliver: internalAction({
        args: { id: v.id('calendarEntries') },
        handler: async (ctx, { id }) =>
          provider ? deliverCalendar(ctx, id, async () => provider) : null,
      }),
    }),
  });
  return {
    t,
    register: () =>
      t.run((ctx) =>
        new CalendarSync(ctx).register({
          ownerId: 'owner',
          provider: 'google',
          calendarId: 'app-created',
          credential: 'sealed-secret',
        }),
      ),
    desired: (
      connectionId: Id<'calendarConnections'>,
      revision: number,
      value: typeof projection | null,
      eventKey = 'friday',
    ) =>
      t.run((ctx) =>
        new CalendarSync(ctx).setDesired({ connectionId, eventKey, revision, projection: value }),
      ),
  };
}

test('calendar grants are unavailable without Google configuration and Apple is always unavailable', async (context) => {
  const { t, register } = database(context);
  delete process.env.GAUTE_GOOGLE_CALENDAR_CLIENT_ID;
  await assert.rejects(register());
  process.env.GAUTE_GOOGLE_CALENDAR_CLIENT_ID = CALENDAR_ENV.GAUTE_GOOGLE_CALENDAR_CLIENT_ID;
  await assert.rejects(
    t.run((ctx) =>
      new CalendarSync(ctx).register({
        ownerId: 'owner',
        provider: 'apple',
        calendarId: 'icloud',
        credential: 'secret',
      }),
    ),
  );
  assert.deepEqual(await t.run((ctx) => ctx.db.query('calendarConnections').collect()), []);
});

test('one connection manages multiple events with ordered, idempotent source revisions', async (context) => {
  const { t, register, desired } = database(context);
  const connection = await register();
  const first = await desired(connection, 1, projection);
  assert.equal(await desired(connection, 1, projection), first);
  await assert.rejects(desired(connection, 1, { ...projection, title: 'Poisoned retry' }));
  await desired(connection, 3, { ...projection, title: 'Current' });
  await desired(connection, 2, { ...projection, title: 'Stale offline replay' });
  const second = await desired(connection, 1, projection, 'saturday');
  assert.notEqual(first, second);
  assert.equal((await t.run((ctx) => ctx.db.get(first)))?.desired?.title, 'Current');
  assert.equal((await t.run((ctx) => ctx.db.query('calendarSources').collect())).length, 2);
  await assert.rejects(
    desired(connection, 4, { ...projection, url: projection.url + '?invite=secret' }),
  );
  assert.equal((await t.run((ctx) => ctx.db.get(first)))?.revision, 3);
  await assert.rejects(register());
});

test('withdrawal preserves cleanup state and republishing uses a new provider ID', async (context) => {
  const { t, register, desired } = database(context);
  const connection = await register();
  const first = await desired(connection, 1, projection);
  await desired(connection, 2, null);
  const second = await desired(connection, 3, projection);
  assert.notEqual(first, second);
  const old = (await t.run((ctx) => ctx.db.get(first)))!,
    next = (await t.run((ctx) => ctx.db.get(second)))!;
  assert.equal(old.desired, null);
  assert.ok(old.retireAt > Date.now());
  assert.notEqual(old.uid, next.uid);
  assert.equal(await desired(connection, 2, null), second);
  assert.deepEqual(next.desired, projection);
});

test('late acknowledgements cannot mark a newer revision synced or clear its lease', async (context) => {
  const { t, register, desired } = database(context);
  const connection = await register(),
    id = await desired(connection, 1, projection);
  const first = (await t.run((ctx) => new CalendarSync(ctx).claim(id)))!;
  assert.ok(first);
  await desired(connection, 2, { ...projection, title: 'New revision' });
  await t.run((ctx) =>
    new CalendarSync(ctx).finish({
      id,
      token: first.token,
      revision: first.revision,
      generation: first.generation,
      result: 'ok',
    }),
  );
  assert.equal((await t.run((ctx) => ctx.db.get(id)))?.state, 'pending');
  const second = (await t.run((ctx) => new CalendarSync(ctx).claim(id)))!;
  assert.ok(second);
  await t.run((ctx) =>
    new CalendarSync(ctx).finish({
      id,
      token: first.token,
      revision: first.revision,
      generation: first.generation,
      result: 'ok',
    }),
  );
  assert.equal((await t.run((ctx) => ctx.db.get(id)))?.lease?.token, second.token);
  await t.run((ctx) =>
    new CalendarSync(ctx).finish({
      id,
      token: second.token,
      revision: second.revision,
      generation: second.generation,
      result: 'ok',
    }),
  );
  assert.equal((await t.run((ctx) => ctx.db.get(id)))?.appliedRevision, 2);
});

test('disconnect checks ownership, removes credentials and blocks pending jobs', async (context) => {
  const { t, register, desired } = database(context);
  const connection = await register(),
    id = await desired(connection, 1, projection);
  await assert.rejects(
    t.run((ctx) => new CalendarSync(ctx).disconnect('another-owner', connection)),
  );
  await t.run((ctx) => new CalendarSync(ctx).disconnect('owner', connection));
  const stored = (await t.run((ctx) => ctx.db.get(connection)))!;
  assert.equal(stored.credential, undefined);
  assert.equal(stored.state, 'disconnected');
  assert.equal(await t.run((ctx) => new CalendarSync(ctx).claim(id)), null);
  assert.deepEqual((await t.run((ctx) => ctx.db.get(id)))?.desired, projection);
});

test('a provider-removed entry stays suppressed until a new Gaute revision, including after reconnection', async (context) => {
  const { t, register, desired } = database(context);
  const connection = await register(),
    id = await desired(connection, 1, projection);
  const claim = (await t.run((ctx) => new CalendarSync(ctx).claim(id)))!;
  await t.run((ctx) =>
    new CalendarSync(ctx).finish({
      id,
      token: claim.token,
      revision: claim.revision,
      generation: claim.generation,
      result: 'recreate',
    }),
  );
  assert.equal(await desired(connection, 1, projection), id);
  assert.equal((await t.run((ctx) => ctx.db.get(id)))?.state, 'blocked');
  await t.mutation(makeFunctionReference<'mutation'>('calendarSync:reconnectPage'), {
    connectionId: connection,
  });
  assert.equal(
    await t.run((ctx) => new CalendarSync(ctx).claim(id)),
    null,
    'same-revision retries and reconnect cannot recreate a removed entry',
  );
  assert.equal(
    await desired(connection, 2, projection),
    id,
    'an unrelated source revision does not override external removal',
  );
  assert.equal(await t.run((ctx) => new CalendarSync(ctx).claim(id)), null);
  const next = await desired(connection, 3, { ...projection, title: 'An explicitly updated plan' });
  assert.notEqual(next, id);
  assert.equal((await t.run((ctx) => ctx.db.get(id)))?.desired, null);
  assert.ok(await t.run((ctx) => new CalendarSync(ctx).claim(next)));
});

test('periodic reconciliation catches a delayed write after an earlier withdrawal was acknowledged', async (context) => {
  const { t, register, desired } = database(context);
  const connection = await register(),
    id = await desired(connection, 1, null);
  const claim = (await t.run((ctx) => new CalendarSync(ctx).claim(id)))!;
  await t.run((ctx) =>
    new CalendarSync(ctx).finish({
      id,
      token: claim.token,
      revision: claim.revision,
      generation: claim.generation,
      result: 'ok',
    }),
  );
  await t.run((ctx) => ctx.db.patch(id, { reconcileAt: 0 }));
  await t.mutation(makeFunctionReference<'mutation'>('calendarSync:recover'), {});
  const entry = (await t.run((ctx) => ctx.db.get(id)))!;
  assert.equal(entry.state, 'pending');
  assert.equal(entry.desired, null);
  await t.run((ctx) =>
    ctx.db.patch(id, { state: 'synced', reconcileAt: 0, retireAt: Date.now() - 1 }),
  );
  await t.mutation(makeFunctionReference<'mutation'>('calendarSync:recover'), {});
  assert.equal((await t.run((ctx) => ctx.db.get(id)))?.state, 'retired');
});

test('trusted grant installation accepts only bound encrypted credentials and the requested calendar scope', async (context) => {
  const { t } = database(context);
  const saved = process.env.GAUTE_CALENDAR_TOKEN_KEYS;
  process.env.GAUTE_CALENDAR_TOKEN_KEYS = JSON.stringify({
    active: 'test',
    keys: { test: randomBytes(32).toString('base64') },
  });
  context.after(() => {
    if (saved === undefined) delete process.env.GAUTE_CALENDAR_TOKEN_KEYS;
    else process.env.GAUTE_CALENDAR_TOKEN_KEYS = saved;
  });
  const credential = sealCalendarCredential('synthetic-refresh-token', 'google:owner:dedicated');
  const install = makeFunctionReference<'action'>('calendarConnections:installGoogleGrant');
  await assert.rejects(
    t.action(install, {
      ownerId: 'owner',
      calendarId: 'dedicated',
      credential: 'plaintext-refresh-token',
      scope: GOOGLE_CALENDAR_SCOPE,
    }),
  );
  await assert.rejects(
    t.action(install, {
      ownerId: 'another-owner',
      calendarId: 'dedicated',
      credential,
      scope: GOOGLE_CALENDAR_SCOPE,
    }),
  );
  await assert.rejects(
    t.action(install, {
      ownerId: 'owner',
      calendarId: 'dedicated',
      credential,
      scope: GOOGLE_CALENDAR_SCOPE + ' openid',
    }),
  );
  const id = await t.action(install, {
    ownerId: 'owner',
    calendarId: 'dedicated',
    credential,
    scope: GOOGLE_CALENDAR_SCOPE,
  });
  const connection = await t.run((ctx) => ctx.db.get(id as Id<'calendarConnections'>));
  assert.equal(connection?.state, 'connected');
  assert.ok(connection?.credential && !connection.credential.includes('synthetic-refresh-token'));
});

test('connection status is bounded and exposes no provider credential or projection payload', async (context) => {
  const { t, register, desired } = database(context);
  const connectionId = await register();
  await desired(connectionId, 1, projection);
  const ref = makeFunctionReference<'query'>('calendarSync:status');
  await assert.rejects(t.query(ref, { ownerId: 'another-owner', connectionId }));
  const status = await t.query(ref, { ownerId: 'owner', connectionId });
  assert.equal(status.state, 'connected');
  assert.equal(status.syncEnabled, true);
  assert.equal(status.entries.length, 1);
  assert.equal(status.isDone, true);
  const serialized = JSON.stringify(status);
  assert.ok(!serialized.includes('sealed-secret'));
  assert.ok(!serialized.includes('Friday plan'));
  assert.ok(!serialized.includes('app-created'));
  delete process.env.GAUTE_GOOGLE_CALENDAR_CLIENT_ID;
  assert.equal((await t.query(ref, { ownerId: 'owner', connectionId })).syncEnabled, false);
});

test('a known applied entry returning provider 404 is suppressed instead of silently inserted again', async (context) => {
  let writes = 0,
    reads = 0;
  const { t, register, desired } = database(context, {
    read: async () => {
      reads++;
      return null;
    },
    write: async () => {
      writes++;
    },
    remove: async () => {},
  });
  const connection = await register(),
    id = await desired(connection, 1, projection);
  const first = (await t.run((ctx) => new CalendarSync(ctx).claim(id)))!;
  await t.run((ctx) =>
    new CalendarSync(ctx).finish({
      id,
      token: first.token,
      revision: first.revision,
      generation: first.generation,
      result: 'ok',
    }),
  );
  await t.run((ctx) => ctx.db.patch(id, { state: 'pending', nextAttemptAt: 0 }));
  await t.action(makeFunctionReference<'action'>('calendarDelivery:deliver'), { id });
  assert.equal(reads, 1);
  assert.equal(writes, 0);
  assert.equal((await t.run((ctx) => ctx.db.get(id)))?.state, 'blocked');
});

test('the emergency sharing pause holds calendar writes but still delivers withdrawals', async (context) => {
  const { t, register, desired } = database(context);
  const connection = await register(),
    id = await desired(connection, 1, projection);
  withEnv(context, { GAUTE_SHARING_PAUSED: '1' });
  assert.equal(await t.run((ctx) => new CalendarSync(ctx).claim(id)), null);
  const withdrawal = await desired(connection, 2, null);
  assert.ok(await t.run((ctx) => new CalendarSync(ctx).claim(withdrawal)));
});
