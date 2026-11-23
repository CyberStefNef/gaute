import test from 'node:test';
import assert from 'node:assert/strict';
import { convexTest } from 'convex-test';
import { makeFunctionReference } from 'convex/server';
import { v } from 'convex/values';
import schema from '../convex/schema';
import { internalAction } from '../convex/_generated/server';
import { ensurePerson } from '../convex/personIdentity';
import { SocialModel } from '../convex/socialModel';
import { cheerEvening, uncheerEvening } from '../convex/eveningModel';
import { EventModel } from '../convex/eventModel';
import {
  currentSocialPush,
  enableAllSocialNotifications,
  registerSocialDevice,
  saveNotificationPreferences,
  defaultNotificationPreferences,
  isQuiet,
  mergeNotificationPreferences,
} from '../convex/socialNotificationModel';
import { socialPair } from '../convex/socialPolicy';
const finishPush = makeFunctionReference<'mutation'>('socialNotifications:finish');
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
test('the first cheer of an evening sends one push, and the cheers switch turns it off', async () => {
  const f = await fixture();
  await f.t.run((ctx) =>
    registerSocialDevice(
      ctx,
      f.a,
      { userId: 'a', sessionId: 'a-one' },
      'ExpoPushToken[synthetic_author]',
      'en',
      true,
    ),
  );
  // Friends see evenings of two bars or more.
  await f.checkIn('cheered-evening', Date.now() - 60_000);
  await f.t.run(async (ctx) => {
    await ctx.db.insert('venues', { key: 'w', name: 'Second place' });
    const author = (await ctx.db.get(f.a))!;
    await new SocialModel(ctx, author).checkIn({
      operationId: 'cheered-evening-two',
      venueId: 'w',
      occurredAt: Date.now(),
      timeZone: 'Europe/Oslo',
      audience: 'friends',
      privacyRevision: author.privacyRevision,
    });
  });
  const visit = await f.t.run((ctx) =>
    ctx.db
      .query('visits')
      .withIndex('ownerTime', (q) => q.eq('ownerId', f.a))
      .order('desc')
      .first(),
  );
  const nightStartsAt = visit!.night.startsAt;
  const cheer = (undo = false) =>
    f.t.run(async (ctx) => {
      const person = (await ctx.db.get(f.b))!;
      if (undo) return uncheerEvening(ctx, person, f.a, nightStartsAt);
      const friends = await new SocialModel(ctx, person).friends();
      await cheerEvening(ctx, person, friends, f.a, nightStartsAt, true);
    });
  const cheerJobs = async () => (await f.jobs()).filter((job) => job.ownerId === f.a);
  await cheer();
  const jobs = await cheerJobs();
  assert.equal(jobs.length, 1);
  const push = await f.t.run((ctx) => currentSocialPush(ctx, jobs[0]._id, async () => true));
  assert.deepEqual(push?.notification, {
    title: 'Cheers!',
    body: 'Recipient cheered your evening.',
  });
  await cheer(true);
  assert.equal(
    await f.t.run((ctx) => currentSocialPush(ctx, jobs[0]._id, async () => true)),
    null,
    'an undone cheer is not pushed',
  );
  await cheer();
  assert.equal((await cheerJobs()).length, 1, 'cheering again never pushes twice');
  await f.t.run((ctx) =>
    saveNotificationPreferences(ctx, f.a, {
      ...defaultNotificationPreferences,
      alerts: { ...defaultNotificationPreferences.alerts, cheers: false },
    }),
  );
  assert.equal(await f.t.run((ctx) => currentSocialPush(ctx, jobs[0]._id, async () => true)), null);
});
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
  assert.deepEqual(prefs?.alerts, {
    invitations: false,
    reminders: false,
    checkIns: false,
    cheers: true,
  });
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

test('first-launch all-alerts choice registers the device and every category; replay respects later opt-outs', async () => {
  const f = await fixture();
  const quiet = {
    enabled: true,
    startsMinute: 22 * 60,
    endsMinute: 9 * 60,
    timeZone: 'Europe/Oslo',
  };
  const actor = { userId: 'b', sessionId: 'first-launch' };
  const token = 'ExpoPushToken[first_launch_device]';
  await f.t.run(async (ctx) => {
    await saveNotificationPreferences(ctx, f.b, {
      alerts: { invitations: false, reminders: false, checkIns: false },
      quiet,
    });
    await enableAllSocialNotifications(ctx, f.b, actor, token, 'en');
    const prefs = await ctx.db
      .query('socialNotificationPreferences')
      .withIndex('owner', (q) => q.eq('ownerId', f.b))
      .unique();
    assert.deepEqual(prefs?.alerts, {
      invitations: true,
      reminders: true,
      checkIns: true,
      cheers: true,
    });
    assert.deepEqual(prefs?.quiet, quiet);
    const device = await ctx.db
      .query('socialDevices')
      .withIndex('session', (q) => q.eq('sessionId', actor.sessionId))
      .unique();
    assert.equal(device?.enabled, true);
    assert.equal(device?.allAlertsChosen, true);
    await saveNotificationPreferences(ctx, f.b, {
      alerts: { invitations: true, reminders: false, checkIns: false },
      quiet,
    });
    await ctx.db.patch(device!._id, { enabled: false });
  });
  // The original success reply (or local completion save) may have been lost.
  await f.t.run(async (ctx) => {
    await enableAllSocialNotifications(ctx, f.b, actor, token, 'en');
    const prefs = await ctx.db
      .query('socialNotificationPreferences')
      .withIndex('owner', (q) => q.eq('ownerId', f.b))
      .unique();
    assert.deepEqual(prefs?.alerts, { invitations: true, reminders: false, checkIns: false });
    const device = await ctx.db
      .query('socialDevices')
      .withIndex('session', (q) => q.eq('sessionId', actor.sessionId))
      .unique();
    assert.equal(device?.enabled, false);
    await registerSocialDevice(ctx, f.b, actor, token, 'nb', false);
    assert.equal((await ctx.db.get(device!._id))?.allAlertsChosen, true);
  });
});

test('push display details use current authorized records and disappear after withdrawal', async () => {
  const f = await fixture();
  await f.t.run((ctx) =>
    saveNotificationPreferences(ctx, f.b, {
      ...defaultNotificationPreferences,
      alerts: { invitations: true, reminders: true, checkIns: true },
    }),
  );
  await f.checkIn('detailed-arrival');
  const jobs = await f.jobs();
  await f.t.run(async (ctx) => {
    await ctx.db.patch(f.a, { displayName: 'Updated friend' });
    const visit = (await ctx.db.query('visits').collect())[0];
    await ctx.db.patch(visit._id, { venueName: 'Corrected place' });
  });
  const current = await f.t.run((ctx) => currentSocialPush(ctx, jobs[0]._id, async () => true));
  assert.equal(current!.notification.body, 'Updated friend checked in at Corrected place.');
  await f.t.run(async (ctx) => new SocialModel(ctx, (await ctx.db.get(f.a))!).setBlock(f.b, true));
  assert.equal(await f.t.run((ctx) => currentSocialPush(ctx, jobs[0]._id, async () => true)), null);
});

test('event invitation previews include the authorized title, date and place, and removal revokes them', async () => {
  const upcoming = new Date(Date.now() + 7 * 86400000).toISOString().slice(0, 10);
  const f = await fixture();
  const id = await f.t.run(async (ctx) =>
    new EventModel(ctx, (await ctx.db.get(f.a))!).create(
      'push-invite',
      {
        title: 'Friday beers',
        note: 'Private note must never leave the app',
        place: 'The Bar',
        when: { kind: 'date', date: upcoming, timeZone: 'Europe/Oslo' },
      },
      [f.b],
      false,
    ),
  );
  const [job] = await f.jobs();
  const current = await f.t.run((ctx) => currentSocialPush(ctx, job._id, async () => true));
  assert.match(current!.notification.body, /Author invited you to «Friday beers»/);
  assert.ok(current!.notification.body.includes(upcoming.slice(0, 4)));
  assert.match(current!.notification.body, /The Bar/);
  assert.doesNotMatch(JSON.stringify(current), /Private note/);
  await f.t.run(async (ctx) => new EventModel(ctx, (await ctx.db.get(f.a))!).removeMember(id, f.b));
  assert.equal(await f.t.run((ctx) => currentSocialPush(ctx, job._id, async () => true)), null);
});
