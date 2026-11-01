import test from 'node:test';
import assert from 'node:assert/strict';
import { convexTest } from 'convex-test';
import { makeFunctionReference } from 'convex/server';
import { v } from 'convex/values';
import schema from '../convex/schema';
import { internalAction } from '../convex/_generated/server';
import { ensurePerson } from '../convex/personIdentity';
import { SocialModel } from '../convex/socialModel';
import {
  currentSocialPush,
  registerSocialDevice,
  saveNotificationPreferences,
  defaultNotificationPreferences,
  isQuiet,
  mergeNotificationPreferences,
} from '../convex/socialNotificationModel';
import { socialPair } from '../convex/socialPolicy';
const finishPush = makeFunctionReference<'mutation'>('socialNotifications:finish');
const prior = { ...process.env };
for (const key of ['GAUTE_SOCIAL_ENABLED', 'GAUTE_SHARING_ENABLED', 'GAUTE_SOCIAL_PUSH_ENABLED'])
  process.env[key] = '1';
test.after(() => {
  for (const key of [
    'GAUTE_SOCIAL_ENABLED',
    'GAUTE_SHARING_ENABLED',
    'GAUTE_SOCIAL_PUSH_ENABLED',
  ]) {
    if (prior[key] === undefined) delete process.env[key];
    else process.env[key] = prior[key];
  }
});
async function fixture() {
  const t = convexTest(schema, {
    '../convex/_generated/server.js': () => import('../convex/_generated/server.js'),
    '../convex/socialNotifications.ts': () => import('../convex/socialNotifications'),
    '../convex/socialPushDelivery.ts': async () => ({
      deliver: internalAction({ args: { id: v.id('socialPushJobs') }, handler: async () => null }),
    }),
  });
  const f = { t };
  await t.run((ctx) => ctx.db.insert('venues', { key: 'v', name: 'Place' }));
  const [a, b] = await f.t.run(async (ctx) => {
    const a = await ensurePerson(ctx, 'a'),
      b = await ensurePerson(ctx, 'b');
    await ctx.db.patch(a, { displayName: 'Author' });
    await ctx.db.patch(b, { displayName: 'Recipient' });
    const pair = socialPair(a, b),
      left = pair.split(':')[0] as typeof a;
    await ctx.db.insert('friendships', {
      pair,
      left,
      right: left === a ? b : a,
      leftCutoff: 0,
      rightCutoff: 0,
      state: 'accepted',
      acceptedAt: Date.now(),
      updatedAt: Date.now(),
    });
    await registerSocialDevice(
      ctx,
      b,
      { userId: 'b', sessionId: 'b-one' },
      'ExpoPushToken[synthetic_device_one]',
      'en',
      true,
    );
    await registerSocialDevice(
      ctx,
      b,
      { userId: 'b', sessionId: 'b-two' },
      'ExpoPushToken[synthetic_device_two]',
      'nb',
      true,
    );
    return [a, b];
  });
  const checkIn = (operationId: string, occurredAt = Date.now()) =>
    f.t.run(async (ctx) =>
      new SocialModel(ctx, (await ctx.db.get(a))!).checkIn({
        operationId,
        venueId: 'v',
        occurredAt,
        timeZone: 'Europe/Oslo',
        audience: 'friends',
        privacyRevision: (await ctx.db.get(a))!.privacyRevision,
      }),
    );
  return {
    ...f,
    a,
    b,
    checkIn,
    jobs: () => f.t.run((ctx) => ctx.db.query('socialPushJobs').collect()),
  };
}
test('check-in alerts default off; enabled devices still require a separate person preference and every current permission', async () => {
  const f = await fixture();
  await f.checkIn('first-arrival');
  const jobs = await f.jobs();
  assert.equal(jobs.length, 2);
  assert.equal(await f.t.run((ctx) => currentSocialPush(ctx, jobs[0]._id, async () => true)), null);
  await f.t.run((ctx) =>
    saveNotificationPreferences(ctx, f.b, {
      ...defaultNotificationPreferences,
      alerts: { ...defaultNotificationPreferences.alerts, checkIns: true },
    }),
  );
  assert.ok(await f.t.run((ctx) => currentSocialPush(ctx, jobs[0]._id, async () => true)));
  assert.equal(
    await f.t.run((ctx) => currentSocialPush(ctx, jobs[0]._id, async () => false)),
    null,
  );
  await f.t.run(async (ctx) => new SocialModel(ctx, (await ctx.db.get(f.a))!).setBlock(f.b, true));
  assert.equal(await f.t.run((ctx) => currentSocialPush(ctx, jobs[0]._id, async () => true)), null);
  assert.deepEqual(
    await f.t.run(async (ctx) => new SocialModel(ctx, (await ctx.db.get(f.b))!).inbox()),
    [],
  );
});
test('a night has one collapsed arrival item per friend; stale arrivals, Leave and Ghost never produce delayed disclosure', async () => {
  const f = await fixture();
  await f.t.run((ctx) =>
    saveNotificationPreferences(ctx, f.b, {
      ...defaultNotificationPreferences,
      alerts: { ...defaultNotificationPreferences.alerts, checkIns: true },
    }),
  );
  await f.checkIn('first-arrival');
  await f.checkIn('second-arrival');
  const jobs = await f.jobs();
  assert.equal(jobs.length, 2);
  assert.equal((await f.t.run((ctx) => ctx.db.query('socialInbox').collect())).length, 1);
  await f.t.run(async (ctx) =>
    new SocialModel(ctx, (await ctx.db.get(f.a))!).finishVisit('second-arrival'),
  );
  assert.equal(await f.t.run((ctx) => currentSocialPush(ctx, jobs[0]._id, async () => true)), null);
  await f.checkIn('stale-arrival', Date.now() - 10 * 60000);
  assert.equal((await f.jobs()).length, 2);
  await f.t.run(async (ctx) =>
    new SocialModel(ctx, (await ctx.db.get(f.a))!).restrictGhost({
      operationId: 'offline-privacy-restriction',
      mode: 'tonight',
      occurredAt: Date.now(),
      timeZone: 'Europe/Oslo',
    }),
  );
  assert.deepEqual(
    await f.t.run(async (ctx) => new SocialModel(ctx, (await ctx.db.get(f.b))!).inbox()),
    [],
  );
  assert.equal(await f.t.run((ctx) => currentSocialPush(ctx, jobs[1]._id, async () => true)), null);
});
test('device ownership changes disable its old profile; merge retains the more restrictive preferences and quiet interval', async () => {
  const f = await fixture();
  await f.t.run((ctx) =>
    registerSocialDevice(
      ctx,
      f.a,
      { userId: 'a', sessionId: 'a-one' },
      'ExpoPushToken[synthetic_device_one]',
      'en',
      true,
    ),
  );
  const old = await f.t.run((ctx) =>
    ctx.db
      .query('socialDevices')
      .withIndex('session', (q) => q.eq('sessionId', 'b-one'))
      .unique(),
  );
  assert.equal(old?.enabled, false);
  await f.t.run(async (ctx) => {
    await saveNotificationPreferences(ctx, f.a, {
      alerts: { invitations: false, reminders: true, checkIns: false },
      quiet: { enabled: true, startsMinute: 1200, endsMinute: 480, timeZone: 'Europe/Oslo' },
    });
    await saveNotificationPreferences(ctx, f.b, {
      alerts: { invitations: true, reminders: false, checkIns: true },
      quiet: { enabled: true, startsMinute: 1380, endsMinute: 600, timeZone: 'Europe/London' },
    });
    await mergeNotificationPreferences(ctx, f.a, f.b);
  });
  const prefs = await f.t.run((ctx) =>
    ctx.db
      .query('socialNotificationPreferences')
      .withIndex('owner', (q) => q.eq('ownerId', f.b))
      .unique(),
  );
  assert.deepEqual(prefs?.alerts, { invitations: false, reminders: false, checkIns: false });
  assert.equal(prefs?.quiet.enabled, true);
  assert.equal(prefs?.quiet.startsMinute, prefs?.quiet.endsMinute);
});
test('quiet hours use the chosen timezone through DST and invalid settings fail before saving', async () => {
  const quiet = {
    enabled: true,
    startsMinute: 22 * 60,
    endsMinute: 9 * 60,
    timeZone: 'Europe/Oslo',
  };
  assert.equal(isQuiet(quiet, Date.parse('2026-03-29T01:30:00Z')), true);
  assert.equal(isQuiet(quiet, Date.parse('2026-10-25T01:30:00Z')), true);
  assert.equal(isQuiet(quiet, Date.parse('2026-10-23T10:00:00Z')), false);
  const f = await fixture();
  await assert.rejects(
    f.t.run((ctx) =>
      saveNotificationPreferences(ctx, f.a, {
        ...defaultNotificationPreferences,
        quiet: { ...quiet, timeZone: 'Unknown/place' },
      }),
    ),
    /timezone/,
  );
  await assert.rejects(
    f.t.run((ctx) =>
      saveNotificationPreferences(ctx, f.a, {
        ...defaultNotificationPreferences,
        quiet: { ...quiet, endsMinute: 1440 },
      }),
    ),
    /valid quiet/,
  );
});

test('DeviceNotRegistered for an in-flight submission cannot disable a rotated or re-registered token', async () => {
  for (const token of [
    'ExpoPushToken[synthetic_replacement]',
    'ExpoPushToken[synthetic_device_one]',
  ]) {
    const f = await fixture();
    await f.t.run((ctx) =>
      saveNotificationPreferences(ctx, f.b, {
        ...defaultNotificationPreferences,
        alerts: { ...defaultNotificationPreferences.alerts, checkIns: true },
      }),
    );
    await f.checkIn('arrival-before-registration');
    const [job] = await f.jobs();
    const submission = (await f.t.run((ctx) => currentSocialPush(ctx, job._id, async () => true)))!;
    await f.t.run((ctx) => ctx.db.patch(job._id, { attempts: 1, leaseUntil: Date.now() + 60000 }));
    await f.t.run((ctx) =>
      registerSocialDevice(ctx, f.b, { userId: 'b', sessionId: 'b-one' }, token, 'en', true),
    );
    await f.t.mutation(finishPush, {
      id: job._id,
      attempt: 1,
      token: submission.token,
      registrationRevision: submission.registrationRevision,
      unregister: true,
    });
    const device = (await f.t.run((ctx) => ctx.db.get(job.deviceId)))!;
    assert.equal(device.token, token);
    assert.equal(device.enabled, true);
    assert.equal(await f.t.run((ctx) => ctx.db.get(job._id)), null);
  }
});

test('a delayed push receipt keeps the original registration binding after a token rotation', async () => {
  const f = await fixture();
  await f.t.run((ctx) =>
    saveNotificationPreferences(ctx, f.b, {
      ...defaultNotificationPreferences,
      alerts: { ...defaultNotificationPreferences.alerts, checkIns: true },
    }),
  );
  await f.checkIn('arrival-before-receipt');
  const [job] = await f.jobs();
  const submission = (await f.t.run((ctx) => currentSocialPush(ctx, job._id, async () => true)))!;
  await f.t.run((ctx) => ctx.db.patch(job._id, { attempts: 1 }));
  await f.t.mutation(finishPush, {
    id: job._id,
    attempt: 1,
    token: submission.token,
    registrationRevision: submission.registrationRevision,
    ticketId: 'synthetic-ticket',
  });
  await f.t.run((ctx) =>
    registerSocialDevice(
      ctx,
      f.b,
      { userId: 'b', sessionId: 'b-one' },
      'ExpoPushToken[synthetic_replacement]',
      'en',
      true,
    ),
  );
  const receipt = (await f.t.run((ctx) => currentSocialPush(ctx, job._id, async () => true)))!;
  assert.equal(receipt.ticketId, 'synthetic-ticket');
  assert.equal(receipt.token, submission.token);
  assert.equal(receipt.registrationRevision, submission.registrationRevision);
  await f.t.run((ctx) => ctx.db.patch(job._id, { attempts: 2 }));
  await f.t.mutation(finishPush, {
    id: job._id,
    attempt: 2,
    token: receipt.token,
    registrationRevision: receipt.registrationRevision,
    unregister: true,
  });
  assert.equal((await f.t.run((ctx) => ctx.db.get(job.deviceId)))?.enabled, true);
});

test('a current invalid registration is disabled and stale attempt completions cannot change a newer attempt', async () => {
  const f = await fixture();
  await f.t.run((ctx) =>
    saveNotificationPreferences(ctx, f.b, {
      ...defaultNotificationPreferences,
      alerts: { ...defaultNotificationPreferences.alerts, checkIns: true },
    }),
  );
  await f.checkIn('arrival-before-invalid-token');
  const [job] = await f.jobs();
  const submission = (await f.t.run((ctx) => currentSocialPush(ctx, job._id, async () => true)))!;
  await f.t.run((ctx) => ctx.db.patch(job._id, { attempts: 2 }));
  const completion = {
    id: job._id,
    token: submission.token,
    registrationRevision: submission.registrationRevision,
    unregister: true,
  };
  await f.t.mutation(finishPush, { ...completion, attempt: 1 });
  assert.equal((await f.t.run((ctx) => ctx.db.get(job.deviceId)))?.enabled, true);
  assert.ok(await f.t.run((ctx) => ctx.db.get(job._id)));
  await f.t.mutation(finishPush, { ...completion, attempt: 2 });
  assert.equal((await f.t.run((ctx) => ctx.db.get(job.deviceId)))?.enabled, false);
  assert.equal(await f.t.run((ctx) => ctx.db.get(job._id)), null);
});
