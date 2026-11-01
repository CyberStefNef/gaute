import test, { type TestContext } from 'node:test';
import assert from 'node:assert/strict';
import { convexTest } from 'convex-test';
import { makeFunctionReference } from 'convex/server';
import schema from '../convex/schema';
import { failConsent } from '../convex/calendarConsent';
import { ensurePerson } from '../convex/personIdentity';
import { OAuth2Client } from 'google-auth-library';
import { sealCalendarCredential } from '../server/calendar/credentials';
import { authComponent } from '../convex/auth';

async function fixture(context: TestContext) {
  context.mock.timers.enable({ apis: ['Date', 'setTimeout'], now: Date.UTC(2026, 9, 23, 20) });
  const t = convexTest(schema, {
    '../convex/_generated/server.js': () => import('../convex/_generated/server.js'),
    '../convex/calendarConsent.ts': () => import('../convex/calendarConsent'),
    '../convex/calendarAuth.ts': () => import('../convex/calendarAuth'),
  });
  const ownerId = await t.run((ctx) => ensurePerson(ctx, 'synthetic-auth'));
  const consent = async (extra: Record<string, unknown> = {}) =>
    t.run((ctx) =>
      ctx.db.insert('calendarConsents', {
        ownerId,
        authUserId: 'synthetic-auth',
        sessionId: 'synthetic-session',
        stateHash: crypto.randomUUID(),
        verifier: 'synthetic-encrypted-verifier',
        returnTo: 'web',
        timeZone: 'Europe/Oslo',
        createdAt: Date.now(),
        expiresAt: Date.now() + 600000,
        phase: 'grant-stored',
        grant: 'synthetic-encrypted-grant',
        ...extra,
      }),
    );
  return { t, ownerId, consent };
}
test('a failed setup retains its encrypted grant until a fenced cleanup acknowledges it', async (context) => {
  const { t, consent } = await fixture(context),
    id = await consent();
  await t.run(async (ctx) => failConsent(ctx, (await ctx.db.get(id))!, 'provider'));
  const claim = makeFunctionReference<'mutation'>('calendarConsent:claimSetupCleanup');
  const first = await t.mutation(claim, { id });
  assert.equal(first.attempt, 1);
  assert.equal(await t.mutation(claim, { id }), null);
  await t.mutation(makeFunctionReference<'mutation'>('calendarConsent:finishSetupCleanup'), {
    id,
    attempt: 0,
    success: true,
  });
  assert.equal((await t.run((ctx) => ctx.db.get(id)))?.grant, 'synthetic-encrypted-grant');
  await t.mutation(makeFunctionReference<'mutation'>('calendarConsent:finishSetupCleanup'), {
    id,
    attempt: 1,
    success: true,
  });
  const done = await t.run((ctx) => ctx.db.get(id));
  assert.equal(done?.cleanupState, 'done');
  assert.equal(done?.grant, undefined);
  assert.equal(done?.verifier, undefined);
});
test('failed reauthorization fences the old connection and retains both revocation records', async (context) => {
  const { t, ownerId, consent } = await fixture(context);
  const connectionId = await t.run((ctx) =>
    ctx.db.insert('calendarConnections', {
      ownerId,
      provider: 'google',
      calendarId: 'synthetic-calendar',
      credential: 'synthetic-existing-credential',
      state: 'needsReconnect',
      generation: 4,
      createdAt: Date.now(),
      updatedAt: Date.now(),
    }),
  );
  const id = await consent({ connectionId, calendarId: 'synthetic-calendar' });
  await t.run(async (ctx) => failConsent(ctx, (await ctx.db.get(id))!, 'account-mismatch'));
  const connection = await t.run((ctx) => ctx.db.get(connectionId));
  assert.equal(connection?.state, 'disconnected');
  assert.equal(connection?.generation, 5);
  assert.equal(connection?.credential, undefined);
  const revocations = await t.run((ctx) => ctx.db.query('calendarRevocations').collect());
  assert.equal(revocations.length, 1);
  assert.equal(revocations[0].generation, 4);
  assert.equal(revocations[0].credential, 'synthetic-existing-credential');
  assert.equal((await t.run((ctx) => ctx.db.get(id)))?.cleanupState, 'pending');
});
test('cleanup never revokes an older failed grant underneath a newer connected calendar', async (context) => {
  const { t, ownerId, consent } = await fixture(context),
    id = await consent();
  await t.run(async (ctx) => failConsent(ctx, (await ctx.db.get(id))!, 'provider'));
  await t.run((ctx) =>
    ctx.db.insert('calendarConnections', {
      ownerId,
      provider: 'google',
      calendarId: 'another-synthetic-calendar',
      credential: 'newer-encrypted-grant',
      state: 'connected',
      generation: 1,
      createdAt: Date.now(),
      updatedAt: Date.now(),
    }),
  );
  assert.equal(
    await t.mutation(makeFunctionReference<'mutation'>('calendarConsent:claimSetupCleanup'), {
      id,
    }),
    null,
  );
  assert.equal((await t.run((ctx) => ctx.db.get(id)))?.cleanupState, 'blocked');
});
test('a lost exchange response blocks another grant instead of assuming no permission was issued', async (context) => {
  const { t, consent } = await fixture(context),
    id = await consent({ phase: 'exchanging', grant: undefined });
  await t.run(async (ctx) => failConsent(ctx, (await ctx.db.get(id))!, 'setup-interrupted'));
  assert.equal((await t.run((ctx) => ctx.db.get(id)))?.cleanupState, 'blocked');
  assert.equal(
    await t.mutation(makeFunctionReference<'mutation'>('calendarConsent:saveGrant'), {
      id,
      grant: 'late-encrypted-grant',
    }),
    false,
  );
  const late = await t.run((ctx) => ctx.db.get(id));
  assert.equal(late?.cleanupState, 'pending');
  assert.equal(late?.grant, 'late-encrypted-grant');
});

test('cancelling an in-flight destination retains its late ID and deletes it before revoking the grant', async (context) => {
  const { t, consent } = await fixture(context);
  process.env.GAUTE_CALENDAR_TOKEN_KEYS = JSON.stringify({
    active: 'synthetic',
    keys: { synthetic: Buffer.alloc(32, 7).toString('base64') },
  });
  process.env.GAUTE_GOOGLE_CALENDAR_CLIENT_ID = 'synthetic-client';
  process.env.GAUTE_GOOGLE_CALENDAR_CLIENT_SECRET = 'synthetic-secret';
  process.env.GAUTE_GOOGLE_CALENDAR_REDIRECT_URI = 'http://localhost/calendar/callback';
  const id = await consent({ phase: 'creating-destination', destinationPending: true });
  await t.run((ctx) =>
    ctx.db.patch(id, {
      grant: sealCalendarCredential('synthetic-refresh', `google-consent-grant:${id}`),
    }),
  );
  const requests: string[] = [];
  context.mock.method(
    OAuth2Client.prototype,
    'request',
    async (input: { url: string; method: string }) => {
      requests.push(`${input.method} ${input.url}`);
      return { status: 204, headers: new Headers() };
    },
  );
  context.mock.method(OAuth2Client.prototype, 'revokeToken', async () => {
    requests.push('revoke');
    return { status: 200 };
  });
  let completeCreation!: (calendarId: string) => void;
  const creating = new Promise<string>((resolve) => {
    completeCreation = resolve;
  });
  const returned = creating.then((calendarId) =>
    t.mutation(makeFunctionReference<'mutation'>('calendarConsent:destination'), {
      id,
      calendarId,
    }),
  );
  await t.run(async (ctx) => failConsent(ctx, (await ctx.db.get(id))!, 'cancelled'));
  const cleanup = makeFunctionReference<'action'>('calendarAuth:cleanupSetup');
  await t.action(cleanup, { id });
  assert.deepEqual(requests, [], 'cleanup cannot revoke while insert may still succeed');
  assert.equal((await t.run((ctx) => ctx.db.get(id)))?.cleanupState, 'blocked');
  completeCreation('late-created-destination');
  assert.equal(await returned, false, 'late result is retained only for cleanup');
  const late = (await t.run((ctx) => ctx.db.get(id)))!;
  assert.equal(late.phase, 'failed');
  assert.equal(late.failure, 'cancelled');
  assert.equal(late.calendarId, 'late-created-destination');
  assert.equal(late.destinationPending, false);
  assert.equal(late.cleanupState, 'pending');
  await t.action(cleanup, { id });
  assert.deepEqual(requests, [
    'DELETE https://www.googleapis.com/calendar/v3/calendars/late-created-destination',
    'revoke',
  ]);
  const done = (await t.run((ctx) => ctx.db.get(id)))!;
  assert.equal(done.cleanupState, 'done');
  assert.equal(done.grant, undefined);
  assert.deepEqual(await t.run((ctx) => ctx.db.query('calendarConnections').collect()), []);
});

test('a lost destination insert response keeps cleanup blocked and retains the grant for support', async (context) => {
  const { t, consent } = await fixture(context),
    id = await consent({ phase: 'creating-destination', destinationPending: true });
  await t.run(async (ctx) => failConsent(ctx, (await ctx.db.get(id))!, 'setup-interrupted'));
  context.mock.timers.tick(15 * 60000);
  await t.mutation(makeFunctionReference<'mutation'>('calendarConsent:recoverRevocations'), {});
  assert.equal(
    await t.mutation(makeFunctionReference<'mutation'>('calendarConsent:claimSetupCleanup'), {
      id,
    }),
    null,
  );
  const row = (await t.run((ctx) => ctx.db.get(id)))!;
  assert.equal(row.cleanupState, 'blocked');
  assert.equal(row.grant, 'synthetic-encrypted-grant');
  assert.equal(row.calendarId, undefined);
  assert.equal(row.destinationPending, true);
});

test('calendar actions reject a stale selected owner before setup, cancellation or disconnection effects', async (context) => {
  const { t, ownerId, consent } = await fixture(context);
  const otherId = await t.run((ctx) => ensurePerson(ctx, 'synthetic-other'));
  const previous = process.env.GAUTE_SOCIAL_ENABLED,
    calendarPrevious = process.env.GAUTE_CALENDAR_SYNC_ENABLED;
  process.env.GAUTE_SOCIAL_ENABLED = '1';
  process.env.GAUTE_CALENDAR_SYNC_ENABLED = '1';
  context.after(() => {
    if (previous === undefined) delete process.env.GAUTE_SOCIAL_ENABLED;
    else process.env.GAUTE_SOCIAL_ENABLED = previous;
    if (calendarPrevious === undefined) delete process.env.GAUTE_CALENDAR_SYNC_ENABLED;
    else process.env.GAUTE_CALENDAR_SYNC_ENABLED = calendarPrevious;
  });
  context.mock.method(authComponent, 'getAuthUser', async () => ({ _id: 'synthetic-auth' }));
  const actor = t.withIdentity({ subject: 'synthetic-auth', sessionId: 'synthetic-session' });
  await assert.rejects(
    actor.action(makeFunctionReference<'action'>('calendarAuth:begin'), {
      returnTo: 'web',
      timeZone: 'Europe/Oslo',
      expectedPersonId: otherId,
    }),
    /Calendar authorization is unavailable/,
  );
  assert.deepEqual(await t.run((ctx) => ctx.db.query('calendarConsents').collect()), []);
  const id = await consent({ phase: 'pending', grant: undefined });
  const cancel = makeFunctionReference<'action'>('calendarAuth:cancel');
  await assert.rejects(
    actor.action(cancel, { consentId: id, expectedPersonId: otherId }),
    /Calendar authorization is unavailable/,
  );
  assert.equal((await t.run((ctx) => ctx.db.get(id)))?.phase, 'pending');
  await actor.action(cancel, { consentId: id, expectedPersonId: ownerId });
  assert.equal((await t.run((ctx) => ctx.db.get(id)))?.failure, 'cancelled');
  const connectionId = await t.run((ctx) =>
    ctx.db.insert('calendarConnections', {
      ownerId,
      provider: 'google',
      calendarId: 'synthetic-destination',
      credential: 'synthetic-grant',
      state: 'connected',
      generation: 1,
      createdAt: Date.now(),
      updatedAt: Date.now(),
    }),
  );
  const disconnect = makeFunctionReference<'action'>('calendarAuth:disconnect');
  await assert.rejects(
    actor.action(disconnect, {
      connectionId,
      keepEntries: true,
      expectedPersonId: otherId,
    }),
    /Calendar authorization is unavailable/,
  );
  assert.equal((await t.run((ctx) => ctx.db.get(connectionId)))?.state, 'connected');
  assert.deepEqual(await t.run((ctx) => ctx.db.query('calendarRevocations').collect()), []);
  await actor.action(disconnect, { connectionId, keepEntries: true, expectedPersonId: ownerId });
  assert.equal((await t.run((ctx) => ctx.db.get(connectionId)))?.state, 'disconnected');
});
