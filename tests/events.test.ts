import assert from 'node:assert/strict';
import { CALENDAR_ENV, withEnv } from './test-env';
import test, { type TestContext } from 'node:test';
import { convexTest } from 'convex-test';
import { makeFunctionReference } from 'convex/server';
import schema from '../convex/schema';
import { ensurePerson } from '../convex/personIdentity';
import { SocialModel } from '../convex/socialModel';
import { EventModel, type EventInput } from '../convex/eventModel';
import { SharedQueue } from '../convex/model';
import { exportPersonPage } from '../convex/personalData';
import type { Id } from '../convex/_generated/dataModel';

async function database(context: TestContext) {
  delete process.env.GAUTE_SHARING_PAUSED;
  context.mock.timers.enable({ apis: ['Date', 'setTimeout'], now: Date.UTC(2026, 9, 23, 20) });
  const t = convexTest(schema, {
    '../convex/_generated/server.js': () => import('../convex/_generated/server.js'),
    '../convex/events.ts': () => import('../convex/events'),
    '../convex/calendarConsent.ts': () => import('../convex/calendarConsent'),
    '../convex/social.ts': () => import('../convex/social'),
  });
  const [a, b, c] = await t.run(async (ctx) =>
    Promise.all(
      ['Alice', 'Bob', 'Carol'].map(async (name) => {
        const id = await ensurePerson(ctx, 'auth-' + name);
        await ctx.db.patch(id, { displayName: name });
        return id;
      }),
    ),
  );
  const as = <T>(personId: Id<'people'>, fn: (model: EventModel) => Promise<T>) =>
    t.run(async (ctx) => fn(new EventModel(ctx, (await ctx.db.get(personId))!)));
  const social = <T>(personId: Id<'people'>, fn: (model: SocialModel) => Promise<T>) =>
    t.run(async (ctx) => fn(new SocialModel(ctx, (await ctx.db.get(personId))!)));
  for (const other of [b, c]) {
    const invite = await social(a, (model) => model.createFriendInvite());
    await social(other, (model) => model.acceptFriendInvite(invite.inviteId, invite.token));
  }
  const fields: EventInput = {
    title: 'Beer on Friday',
    note: 'Decide the place later',
    when: { kind: 'date', date: '2026-10-30', timeZone: 'Europe/Oslo' },
  };
  const create = (invitees = [b], input = fields) =>
    as(a, (model) => model.create(crypto.randomUUID(), input, invitees, false));
  const edit = async (
    id: Id<'privateEvents'>,
    overrides: Partial<EventInput> = {},
    state: 'tentative' | 'confirmed' | 'cancelled' = 'confirmed',
  ) => {
    const current = await as(a, (model) => model.read(id));
    return as(a, (model) => model.edit(id, current.revision, { ...fields, ...overrides }, state));
  };
  return { t, a, b, c, as, social, fields, create, edit };
}

test('private events require explicit invitation and do not become visible through friendship', async (context) => {
  const { as, a, b, c, create } = await database(context);
  const id = await create();
  assert.equal((await as(a, (model) => model.read(id))).organizer, true);
  assert.equal((await as(b, (model) => model.read(id))).ownResponse, 'none');
  await assert.rejects(
    as(c, (model) => model.read(id)),
    /unavailable/,
  );
  assert.deepEqual(await as(c, (model) => model.upcoming()), []);
});

test('date-only events keep their own nightlife boundary and survive unrelated 06:00 resets', async (context) => {
  const { t, as, b, create } = await database(context);
  const id = await create();
  const before = await as(b, (model) => model.read(id));
  assert.equal(before.endsAt, Date.UTC(2026, 9, 31, 5));
  context.mock.timers.tick(12 * 3_600_000);
  await t.mutation(makeFunctionReference<'mutation'>('social:expire'), {});
  assert.equal((await as(b, (model) => model.read(id))).endsAt, before.endsAt);
  assert.equal((await as(b, (model) => model.upcoming())).length, 1);
});

test('event creation retries are idempotent and cannot reuse the operation for a different plan', async (context) => {
  const { t, as, a, b, fields } = await database(context);
  const id = await as(a, (model) => model.create('event-operation-1', fields, [b], false));
  assert.equal(await as(a, (model) => model.create('event-operation-1', fields, [b], false)), id);
  await assert.rejects(
    as(a, (model) =>
      model.create('event-operation-1', { ...fields, title: 'Different plan' }, [b], false),
    ),
    /already used/,
  );
  assert.equal((await t.run((ctx) => ctx.db.query('privateEvents').collect())).length, 1);
  assert.equal(
    (
      await t.run((ctx) =>
        ctx.db
          .query('socialInbox')
          .filter((q) => q.eq(q.field('kind'), 'event-invite'))
          .collect(),
      )
    ).length,
    1,
  );
});

test('RSVPs and organizer confirmation never create presence or private visit records', async (context) => {
  const { t, as, b, create, edit } = await database(context);
  const id = await create();
  await edit(id);
  await as(b, (model) =>
    model
      .read(id)
      .then((reviewed) =>
        model.respond(
          id,
          'in',
          true,
          false,
          reviewed.scheduleRevision!,
          reviewed.audienceRevision!,
        ),
      ),
  );
  assert.deepEqual(await t.run((ctx) => ctx.db.query('visits').collect()), []);
  assert.deepEqual(await t.run((ctx) => ctx.db.query('socialPresence').collect()), []);
  assert.equal((await as(b, (model) => model.read(id))).ownResponse, 'in');
});

test('linking an evening proves membership, is idempotent, and grants invitees no group access', async (context) => {
  const { t, as, a, b, create, edit } = await database(context);
  const id = await create();
  const host = await t.run((ctx) => new SharedQueue(ctx).create('Alice'));
  const proof = { token: host.token, memberToken: host.memberToken };
  await assert.rejects(
    as(a, (model) => model.linkEvening(id, proof, 1, [host.memberId])),
    /Confirm/,
  );
  await edit(id);
  const before = await t.run((ctx) => ctx.db.get(id));
  await assert.rejects(
    as(b, (model) => model.linkEvening(id, proof, before!.revision, [host.memberId])),
    /organizer/,
  );
  await assert.rejects(
    as(a, (model) =>
      model.linkEvening(id, { ...proof, memberToken: 'wrong' }, before!.revision, [host.memberId]),
    ),
    /unavailable/,
  );
  await assert.rejects(
    as(a, (model) => model.linkEvening(id, proof, before!.revision - 1, [host.memberId])),
    /changed/,
  );
  await as(a, (model) => model.linkEvening(id, proof, before!.revision, [host.memberId]));
  await as(a, (model) => model.linkEvening(id, proof, before!.revision, [host.memberId]));
  const after = await t.run((ctx) => ctx.db.get(id));
  assert.equal(after!.revision, before!.revision);
  assert.equal(after!.scheduleRevision, before!.scheduleRevision);
  assert.equal(
    (await t.run((ctx) => ctx.db.get(after!.groupId!)))!.key,
    host.snapshot.metadata!.notificationGroupId,
  );
  assert.equal(
    (await as(a, (model) => model.read(id))).eveningKey,
    host.snapshot.metadata!.notificationGroupId,
  );
  assert.equal((await as(b, (model) => model.read(id))).eveningKey, null);
  assert.equal((await as(b, (model) => model.read(id))).ownResponse, 'none');
  assert.deepEqual(await t.run((ctx) => ctx.db.query('socialPresence').collect()), []);
  assert.deepEqual(await t.run((ctx) => ctx.db.query('visits').collect()), []);
  assert.equal((await t.run((ctx) => ctx.db.query('personGroupLinks').collect())).length, 1);
  const another = await t.run((ctx) => new SharedQueue(ctx).create('Alice'));
  await assert.rejects(
    as(a, (model) =>
      model.linkEvening(
        id,
        { token: another.token, memberToken: another.memberToken },
        before!.revision,
        [another.memberId],
      ),
    ),
    /different evening/,
  );
});

test('evening linking rejects a changed audience and cannot reuse an event after cancellation', async (context) => {
  const { t, as, a, create, edit } = await database(context);
  const id = await create();
  await edit(id);
  const host = await t.run((ctx) => new SharedQueue(ctx).create('Alice'));
  await t.run((ctx) => new SharedQueue(ctx).member(host.token, { name: 'New member' }));
  const event = await as(a, (model) => model.read(id));
  await assert.rejects(
    as(a, (model) => model.linkEvening(id, host, event.revision, [host.memberId])),
    /audience changed/,
  );
  assert.equal((await t.run((ctx) => ctx.db.get(id)))!.groupId, undefined);
  await edit(id, {}, 'cancelled');
  await assert.rejects(
    as(a, (model) => model.linkEvening(id, host, event.revision, [host.memberId])),
    /Confirm/,
  );
});

test('date changes require reconfirmation while a venue-only change preserves RSVP intent', async (context) => {
  const { as, b, fields, create, edit } = await database(context);
  const id = await create();
  await edit(id);
  await as(b, (model) =>
    model
      .read(id)
      .then((reviewed) =>
        model.respond(
          id,
          'in',
          true,
          false,
          reviewed.scheduleRevision!,
          reviewed.audienceRevision!,
        ),
      ),
  );
  await edit(id, { place: 'A different meeting place' });
  assert.equal((await as(b, (model) => model.read(id))).needsReconfirmation, false);
  await edit(id, { when: { ...fields.when, kind: 'date', date: '2026-10-31' } });
  assert.equal((await as(b, (model) => model.read(id))).needsReconfirmation, true);
  await as(b, (model) =>
    model
      .read(id)
      .then((reviewed) =>
        model.respond(
          id,
          'in',
          true,
          false,
          reviewed.scheduleRevision!,
          reviewed.audienceRevision!,
        ),
      ),
  );
  assert.equal((await as(b, (model) => model.read(id))).needsReconfirmation, false);
});

test('new event invitees do not inherit response visibility until each respondent consents again', async (context) => {
  const { as, a, b, c, create } = await database(context);
  const id = await create();
  await as(b, (model) =>
    model
      .read(id)
      .then((reviewed) =>
        model.respond(
          id,
          'in',
          true,
          false,
          reviewed.scheduleRevision!,
          reviewed.audienceRevision!,
        ),
      ),
  );
  await as(a, (model) => model.addMembers(id, [c], false));
  assert.equal(
    (await as(c, (model) => model.read(id))).responses.some((row) => row.personId === b),
    false,
  );
  assert.equal(
    (await as(a, (model) => model.read(id))).responses.some((row) => row.personId === b),
    true,
  );
  await as(b, (model) =>
    model
      .read(id)
      .then((reviewed) =>
        model.respond(
          id,
          'in',
          true,
          false,
          reviewed.scheduleRevision!,
          reviewed.audienceRevision!,
        ),
      ),
  );
  assert.equal(
    (await as(c, (model) => model.read(id))).responses.some((row) => row.personId === b),
    true,
  );
});

test('external event claims grant only event access and never create friendship or an RSVP', async (context) => {
  const { t, as, a, b, c, create } = await database(context);
  const id = await create();
  // Remove the pre-existing test friendship to exercise an actual stranger.
  const relation = await t.run((ctx) =>
    ctx.db
      .query('friendships')
      .filter((q) => q.or(q.eq(q.field('left'), c), q.eq(q.field('right'), c)))
      .unique(),
  );
  await t.run((ctx) => ctx.db.patch(relation!._id, { state: 'removed' }));
  const invite = await as(a, (model) => model.createInvite(id, false));
  assert.equal(await as(c, (model) => model.claimInvite(invite.inviteId, invite.token)), id);
  assert.equal((await as(c, (model) => model.read(id))).ownResponse, 'none');
  assert.equal(await as(c, (model) => model.claimInvite(invite.inviteId, invite.token)), id);
  await assert.rejects(
    as(b, (model) => model.claimInvite(invite.inviteId, invite.token)),
    /unavailable/,
  );
  assert.equal((await t.run((ctx) => ctx.db.get(relation!._id)))?.state, 'removed');
});

test('revoked links, removed invitees and left memberships cannot reclaim access through an old invitation', async (context) => {
  const { as, a, b, c, create } = await database(context);
  const id = await create();
  const invite = await as(a, (model) => model.createInvite(id, false));
  await as(a, (model) => model.revokeInvite(invite.inviteId));
  await assert.rejects(
    as(c, (model) => model.claimInvite(invite.inviteId, invite.token)),
    /unavailable/,
  );
  await as(a, (model) => model.removeMember(id, b));
  await assert.rejects(
    as(b, (model) => model.read(id)),
    /unavailable/,
  );
  const second = await as(a, (model) => model.createInvite(id, false));
  await assert.rejects(
    as(b, (model) => model.claimInvite(second.inviteId, second.token)),
    /unavailable/,
  );
  await as(c, (model) => model.claimInvite(second.inviteId, second.token));
  await as(c, (model) => model.leave(id));
  await assert.rejects(
    as(c, (model) => model.claimInvite(second.inviteId, second.token)),
    /unavailable/,
  );
});

test('only the organizer edits or removes people, and stale organizer changes cannot overwrite new responses', async (context) => {
  const { as, a, b, fields, create } = await database(context);
  const id = await create(),
    current = await as(a, (model) => model.read(id));
  await assert.rejects(
    as(b, (model) => model.edit(id, current.revision, fields, 'confirmed')),
    /organizer/,
  );
  await assert.rejects(
    as(b, (model) => model.removeMember(id, a)),
    /organizer/,
  );
  await as(b, (model) =>
    model
      .read(id)
      .then((reviewed) =>
        model.respond(
          id,
          'maybe',
          false,
          false,
          reviewed.scheduleRevision!,
          reviewed.audienceRevision!,
        ),
      ),
  );
  await assert.rejects(
    as(a, (model) => model.edit(id, current.revision, fields, 'confirmed')),
    /changed/,
  );
});

test('Ghost exceptions cover only the chosen event action and do not start a sharing night or change Ghost mode', async (context) => {
  const { t, as, social, a, b, fields } = await database(context);
  await social(a, (model) => model.setGhost('indefinite', 'Europe/Oslo', 0));
  await assert.rejects(
    as(a, (model) => model.create('ghost-event', fields, [b], false)),
    /Confirm/,
  );
  const id = await as(a, (model) => model.create('ghost-event', fields, [b], true));
  assert.equal((await social(a, (model) => model.ghostStatus())).mode, 'indefinite');
  await social(b, (model) => model.setGhost('tonight', 'Europe/Oslo', 0));
  await assert.rejects(
    as(b, (model) =>
      model
        .read(id)
        .then((reviewed) =>
          model.respond(
            id,
            'in',
            true,
            false,
            reviewed.scheduleRevision!,
            reviewed.audienceRevision!,
          ),
        ),
    ),
    /Confirm/,
  );
  await as(b, (model) =>
    model
      .read(id)
      .then((reviewed) =>
        model.respond(id, 'in', true, true, reviewed.scheduleRevision!, reviewed.audienceRevision!),
      ),
  );
  assert.equal((await social(b, (model) => model.ghostStatus())).mode, 'tonight');
  assert.deepEqual(await t.run((ctx) => ctx.db.query('socialPresence').collect()), []);
  assert.equal((await t.run((ctx) => ctx.db.query('socialExceptions').collect())).length, 2);
});

test('reminders are bounded per member, deduplicated, and cannot survive cancellation or schedule changes', async (context) => {
  const { t, as, a, b, create, edit } = await database(context);
  const start = Date.now() + 2 * 3_600_000;
  const when = { kind: 'time' as const, start, end: start + 3_600_000, timeZone: 'Europe/Oslo' };
  const id = await create();
  await edit(id, { when });
  await as(b, (model) =>
    model
      .read(id)
      .then((reviewed) =>
        model.respond(
          id,
          'in',
          false,
          false,
          reviewed.scheduleRevision!,
          reviewed.audienceRevision!,
        ),
      ),
  );
  assert.equal((await t.run((ctx) => ctx.db.query('eventReminders').collect())).length, 2);
  await as(b, (model) =>
    model
      .read(id)
      .then((reviewed) =>
        model.respond(
          id,
          'in',
          false,
          false,
          reviewed.scheduleRevision!,
          reviewed.audienceRevision!,
          60,
        ),
      ),
  );
  assert.equal((await t.run((ctx) => ctx.db.query('eventReminders').collect())).length, 2);
  context.mock.timers.tick(61 * 60_000);
  await t.mutation(makeFunctionReference<'mutation'>('events:remind'), {});
  await t.mutation(makeFunctionReference<'mutation'>('events:remind'), {});
  assert.equal(
    (
      await t.run((ctx) =>
        ctx.db
          .query('socialInbox')
          .filter((q) => q.eq(q.field('sourceKey'), `reminder:${id}:2`))
          .collect(),
      )
    ).length,
    1,
  );
  await edit(id, { when }, 'cancelled');
  context.mock.timers.tick(31 * 60_000);
  await t.mutation(makeFunctionReference<'mutation'>('events:remind'), {});
  assert.equal((await as(a, (model) => model.read(id))).state, 'cancelled');
  assert.equal(
    (
      await t.run((ctx) =>
        ctx.db
          .query('eventReminders')
          .filter((q) => q.eq(q.field('state'), 'pending'))
          .collect(),
      )
    ).length,
    0,
  );
});

test('a reminder is delivered at its own time without waiting for the recovery timer', async (context) => {
  const { t, a, b, as, create, edit } = await database(context);
  const start = Date.now() + 2 * 3_600_000;
  const when = {
    kind: 'time' as const,
    start,
    end: start + 3_600_000,
    timeZone: 'Europe/Oslo',
  };
  const id = await create([b]);
  await edit(id, { when });
  const reminded = () =>
    t.run((ctx) =>
      ctx.db
        .query('socialInbox')
        .filter((q) => q.eq(q.field('kind'), 'event-reminder'))
        .collect(),
    );
  context.mock.timers.tick(90 * 60_000 - 1);
  await t.finishInProgressScheduledFunctions();
  assert.equal((await reminded()).length, 0);
  context.mock.timers.tick(1);
  await t.finishInProgressScheduledFunctions();
  assert.deepEqual(
    (await reminded()).map((row) => row.recipientId),
    [a],
  );
  assert.equal((await as(a, (model) => model.read(id))).state, 'confirmed');
});

test('an event removed from a guest’s audience disappears from their inbox projections too', async (context) => {
  const { as, social, a, b, create } = await database(context);
  const id = await create();
  assert.equal(
    (await social(b, (model) => model.inbox())).some((row) => row.eventId === id),
    true,
  );
  await as(a, (model) => model.removeMember(id, b));
  assert.equal(
    (await social(b, (model) => model.inbox())).some((row) => row.eventId === id),
    false,
  );
});

test('reminder preferences remain private and do not change RSVP, schedule or Ghost mode', async (context) => {
  const { t, as, social, a, b, create, fields, edit } = await database(context);
  const input = {
    ...fields,
    when: {
      kind: 'time' as const,
      start: Date.now() + 3 * 86400000,
      end: Date.now() + 3 * 86400000 + 7200000,
      timeZone: 'Europe/Oslo',
    },
  };
  const id = await create([b], input);
  await edit(id, { when: input.when });
  await social(b, (model) => model.setGhost('indefinite', 'Europe/Oslo', 0));
  const before = await as(b, (model) => model.read(id));
  await as(b, (model) => model.setReminder(id, 10));
  const after = await as(b, (model) => model.read(id));
  assert.equal(after.ownResponse, before.ownResponse);
  assert.equal(after.sharingResponse, before.sharingResponse);
  assert.equal(after.scheduleRevision, before.scheduleRevision);
  assert.equal(after.reminderMinutes, 10);
  assert.equal((await social(b, (model) => model.ghostStatus())).mode, 'indefinite');
  await as(a, (model) => model.setReminder(id, 0));
  assert.equal(
    (await t.run((ctx) => ctx.db.query('eventReminders').collect())).filter(
      (row) => row.personId === a && row.state === 'pending',
    ).length,
    0,
  );
});

test('calendar reconnection recomputes removed memberships before enabling writes', async (context) => {
  const { t, as, a, b, create, edit } = await database(context);
  withEnv(context, CALENDAR_ENV);
  const { CalendarSync } = await import('../convex/calendarSync');
  const id = await create();
  await edit(id);
  await as(b, (model) =>
    model
      .read(id)
      .then((reviewed) =>
        model.respond(
          id,
          'in',
          false,
          false,
          reviewed.scheduleRevision!,
          reviewed.audienceRevision!,
        ),
      ),
  );
  const connectionId = await t.run((ctx) =>
    new CalendarSync(ctx).register({
      ownerId: b,
      provider: 'google',
      calendarId: 'synthetic-destination',
      credential: 'synthetic-sealed',
    }),
  );
  await as(b, (model) => model.refreshCalendar(id));
  await t.run((ctx) => new CalendarSync(ctx).disconnect(b, connectionId));
  await as(a, (model) => model.removeMember(id, b));
  await t.run((ctx) =>
    new CalendarSync(ctx).register({
      ownerId: b,
      provider: 'google',
      calendarId: 'synthetic-destination',
      credential: 'new-synthetic-sealed',
      connectionId,
      initialize: true,
    }),
  );
  const source = await t.run((ctx) =>
    ctx.db
      .query('calendarSources')
      .withIndex('source', (q) => q.eq('connectionId', connectionId).eq('eventKey', id))
      .unique(),
  );
  assert.ok(
    (await t.run((ctx) => ctx.db.get(source!.currentEntry)))?.desired,
    'old projection deliberately remains until revalidated',
  );
  assert.equal(
    await t.run((ctx) => new CalendarSync(ctx).claim(source!.currentEntry)),
    null,
    'initialization fences provider jobs',
  );
  await t.mutation(makeFunctionReference<'mutation'>('calendarConsent:backfill'), {
    ownerId: b,
    connectionId,
    generation: (await t.run((ctx) => ctx.db.get(connectionId)))!.generation,
  });
  assert.equal(
    (await t.run((ctx) => ctx.db.get(source!.currentEntry)))?.desired,
    null,
    'removed participant is reconciled without requiring readable event access',
  );
});

test('calendar delivery checks live organizer deletion before a new write, even before cancellation jobs run', async (context) => {
  const { t, as, a, b, create, edit } = await database(context);
  withEnv(context, CALENDAR_ENV);
  const { CalendarSync } = await import('../convex/calendarSync');
  const id = await create();
  await edit(id);
  await as(b, (model) =>
    model
      .read(id)
      .then((reviewed) =>
        model.respond(
          id,
          'in',
          false,
          false,
          reviewed.scheduleRevision!,
          reviewed.audienceRevision!,
        ),
      ),
  );
  const connectionId = await t.run((ctx) =>
    new CalendarSync(ctx).register({
      ownerId: b,
      provider: 'google',
      calendarId: 'synthetic-destination',
      credential: 'synthetic-sealed',
    }),
  );
  await as(b, (model) => model.refreshCalendar(id));
  const source = await t.run((ctx) =>
    ctx.db
      .query('calendarSources')
      .withIndex('source', (q) => q.eq('connectionId', connectionId).eq('eventKey', id))
      .unique(),
  );
  await t.run((ctx) => ctx.db.patch(a, { deletedAt: Date.now() }));
  assert.equal(await t.run((ctx) => new CalendarSync(ctx).claim(source!.currentEntry)), null);
  assert.equal((await t.run((ctx) => ctx.db.get(source!.currentEntry)))?.state, 'blocked');
});

test('an unrelated participant response does not invalidate another person’s current calendar projection', async (context) => {
  const { t, as, a, b, c, create, edit } = await database(context);
  withEnv(context, CALENDAR_ENV);
  const { CalendarSync } = await import('../convex/calendarSync');
  const id = await create([b, c]);
  await edit(id);
  await as(b, (model) =>
    model
      .read(id)
      .then((reviewed) =>
        model.respond(
          id,
          'in',
          false,
          false,
          reviewed.scheduleRevision!,
          reviewed.audienceRevision!,
        ),
      ),
  );
  const connectionId = await t.run((ctx) =>
    new CalendarSync(ctx).register({
      ownerId: b,
      provider: 'google',
      calendarId: 'synthetic-destination',
      credential: 'synthetic-sealed',
    }),
  );
  await as(b, (model) => model.refreshCalendar(id));
  await as(c, (model) =>
    model
      .read(id)
      .then((reviewed) =>
        model.respond(
          id,
          'maybe',
          false,
          false,
          reviewed.scheduleRevision!,
          reviewed.audienceRevision!,
        ),
      ),
  );
  const source = await t.run((ctx) =>
    ctx.db
      .query('calendarSources')
      .withIndex('source', (q) => q.eq('connectionId', connectionId).eq('eventKey', id))
      .unique(),
  );
  assert.ok(
    await t.run((ctx) => new CalendarSync(ctx).claim(source!.currentEntry)),
    'permission and actual copied fields, rather than an unrelated global event revision, decide eligibility',
  );
  assert.equal((await as(a, (model) => model.read(id))).state, 'confirmed');
});

test('the sharing pause redacts event data but keeps leave and organizer cancellation usable', async (context) => {
  const { as, a, b, create } = await database(context),
    id = await create();
  process.env.GAUTE_SHARING_PAUSED = '1';
  const view = await as(b, (model) => model.read(id));
  assert.equal(view.restricted, true);
  assert.deepEqual(view.responses, []);
  assert.equal(view.when, null);
  assert.equal('title' in view, false);
  await as(b, (model) => model.leave(id));
  const owner = await as(a, (model) => model.read(id));
  await as(a, (model) => model.cancel(id, owner.revision));
  assert.equal((await as(a, (model) => model.read(id))).state, 'cancelled');
});

test('existing-group invitations bind original members, require an explicit claim and never grant friendship or presence', async (context) => {
  const { t, as, a, b, c, fields } = await database(context);
  const host = await t.run((ctx) => new SharedQueue(ctx).create('Original host'));
  const guest = await t.run((ctx) =>
    new SharedQueue(ctx).member(host.token, { name: 'Unlinked member' }),
  );
  const proof = { token: host.token, memberToken: host.memberToken };
  const guestProof = { token: host.token, memberToken: guest.memberToken };
  const audience = await as(a, (m) => m.groupAudience(proof));
  const ids = audience.members.map((m) => m.id);
  await assert.rejects(
    as(a, (m) => m.createForGroup('group-invite-1', fields, proof, [host.memberId], false)),
    /audience changed/,
  );
  const id = await as(a, (m) => m.createForGroup('group-invite-1', fields, proof, ids, false));
  assert.equal(
    await as(a, (m) => m.createForGroup('group-invite-1', fields, proof, ids, false)),
    id,
  );
  await assert.rejects(
    as(b, (m) => m.read(id)),
    /unavailable/,
  );
  const pending = await as(b, (m) => m.groupInvitations(guestProof));
  assert.equal(pending.length, 1);
  assert.deepEqual(Object.keys(pending[0]), ['id']);
  await assert.rejects(
    as(c, (m) => m.claimGroupInvitation(pending[0].id, proof)),
    /identity|unavailable/,
  );
  const claimed = await as(b, (m) => m.claimGroupInvitation(pending[0].id, guestProof));
  assert.equal(claimed, id);
  assert.equal(await as(b, (m) => m.claimGroupInvitation(pending[0].id, guestProof)), id);
  assert.equal((await as(b, (m) => m.read(id))).ownResponse, 'none');
  await assert.rejects(
    as(c, (m) => m.groupInvitations(guestProof)),
    /identity/,
  );
  assert.deepEqual(await t.run((ctx) => ctx.db.query('visits').collect()), []);
  assert.deepEqual(await t.run((ctx) => ctx.db.query('socialPresence').collect()), []);
  const later = await t.run((ctx) =>
    new SharedQueue(ctx).member(host.token, { name: 'Joined later' }),
  );
  assert.deepEqual(
    await as(c, (m) => m.groupInvitations({ token: host.token, memberToken: later.memberToken })),
    [],
  );
});

test('a response rejects unseen schedule and audience changes without writing consent', async (context) => {
  const { t, as, a, b, c, create, edit, fields } = await database(context);
  const id = await create();
  const reviewed = (await t.run((ctx) => ctx.db.get(id)))!;
  await edit(id, { when: { ...fields.when, kind: 'date', date: '2026-10-31' } });
  await assert.rejects(
    as(b, (m) =>
      m.respond(id, 'in', true, false, reviewed.scheduleRevision, reviewed.audienceRevision),
    ),
    /schedule or audience changed/,
  );
  const schedule = (await t.run((ctx) => ctx.db.get(id)))!;
  await as(a, (m) => m.addMembers(id, [c], false));
  await assert.rejects(
    as(b, (m) =>
      m.respond(id, 'in', true, false, schedule.scheduleRevision, schedule.audienceRevision),
    ),
    /schedule or audience changed/,
  );
  const mine = await as(b, (m) => m.read(id));
  assert.equal(mine.ownResponse, 'none');
  assert.equal(mine.sharingResponse, false);
  assert.ok(mine.audience?.some((person) => person.personId === c));
  await as(b, (m) =>
    m.respond(id, 'in', true, false, mine.scheduleRevision!, mine.audienceRevision!),
  );
  assert.equal(
    (await as(c, (m) => m.read(id))).responses.some((person) => person.personId === b),
    true,
  );
});

test('sequential original-group claims invalidate earlier RSVP audience consent', async (context) => {
  const { t, as, a, b, c, fields } = await database(context);
  const host = await t.run((ctx) => new SharedQueue(ctx).create('Host'));
  const first = await t.run((ctx) => new SharedQueue(ctx).member(host.token, { name: 'First' }));
  const second = await t.run((ctx) => new SharedQueue(ctx).member(host.token, { name: 'Second' }));
  const audience = await as(a, (m) => m.groupAudience(host));
  const id = await as(a, (m) =>
    m.createForGroup(
      'sequential-claims',
      fields,
      host,
      audience.members.map((p) => p.id),
      false,
    ),
  );
  const firstProof = { token: host.token, memberToken: first.memberToken };
  const firstInvite = (await as(b, (m) => m.groupInvitations(firstProof)))[0];
  await as(b, (m) => m.claimGroupInvitation(firstInvite.id, firstProof));
  const reviewed = await as(b, (m) => m.read(id));
  await as(b, (m) =>
    m.respond(id, 'in', true, false, reviewed.scheduleRevision!, reviewed.audienceRevision!),
  );
  const secondProof = { token: host.token, memberToken: second.memberToken };
  const secondInvite = (await as(c, (m) => m.groupInvitations(secondProof)))[0];
  await as(c, (m) => m.claimGroupInvitation(secondInvite.id, secondProof));
  assert.equal(
    (await as(c, (m) => m.read(id))).responses.some((p) => p.personId === b),
    false,
  );
  await assert.rejects(
    as(b, (m) =>
      m.respond(id, 'in', true, false, reviewed.scheduleRevision!, reviewed.audienceRevision!),
    ),
    /audience changed/,
  );
  assert.equal(
    (await as(a, (m) => m.read(id))).responses.find((p) => p.personId === b)?.response,
    'in',
  );
});

async function suggestionFixture(context: TestContext) {
  const h = await database(context);
  const id = await h.create();
  const accept = (personId = h.b, response: 'in' | 'none' | 'out' = 'in') =>
    h.as(personId, async (model) => {
      const event = await model.read(id);
      return model.respond(
        id,
        response,
        false,
        false,
        event.scheduleRevision!,
        event.audienceRevision!,
      );
    });
  const propose = (personId = h.b, place: string | null = 'Outside the station', overrides = {}) =>
    h.as(personId, async (model) => {
      const event = await model.read(id);
      if (event.restricted) throw Error('Sharing disabled');
      return model.suggestPlace(id, {
        operationId: crypto.randomUUID(),
        expectedSuggestionRevision: event.suggestionRevision,
        expectedScheduleRevision: event.scheduleRevision,
        expectedAudienceRevision: event.audienceRevision,
        ...(place !== null ? { place } : {}),
        ghostExceptionConfirmed: false,
        ...overrides,
      });
    });
  return { ...h, id, accept, propose };
}

test('only accepted current invitees can suggest places, and suggestions stay in the event audience', async (context) => {
  const h = await suggestionFixture(context);
  await assert.rejects(h.propose(), /Accept/);
  await assert.rejects(h.propose(h.c), /unavailable/);
  await h.accept();
  await h.propose();
  const owner = await h.as(h.a, (model) => model.read(h.id));
  assert.equal(owner.placeSuggestions?.[0].place, 'Outside the station');
  assert.equal(owner.placeSuggestions?.[0].displayName, 'Bob');
  assert.equal(owner.responses.find((r) => r.personId === h.b)?.response, 'in');
  await assert.rejects(
    h.as(h.c, (model) => model.read(h.id)),
    /unavailable/,
  );
  assert.deepEqual(await h.t.run((ctx) => ctx.db.query('visits').collect()), []);
  // Publishing a suggestion does not opt the RSVP into shared-response visibility.
  assert.equal((await h.as(h.b, (model) => model.read(h.id))).sharingResponse, false);
});

test('suggestions have immutable retry identity, stale-write protection and verified withdrawal', async (context) => {
  const h = await suggestionFixture(context);
  await h.accept();
  assert.equal(
    await h.propose(h.b, 'Park', { operationId: 'same-op', expectedSuggestionRevision: 0 }),
    1,
  );
  assert.equal(
    await h.propose(h.b, 'Park', { operationId: 'same-op', expectedSuggestionRevision: 0 }),
    1,
  );
  await assert.rejects(h.propose(h.b, 'Other', { operationId: 'same-op' }), /already used/);
  await assert.rejects(
    h.propose(h.b, 'Late', { expectedSuggestionRevision: 0 }),
    /suggestion changed/,
  );
  await h.propose(h.b, null);
  assert.deepEqual((await h.as(h.a, (model) => model.read(h.id))).placeSuggestions, []);
  await assert.rejects(
    h.propose(h.b, 'Late', { expectedSuggestionRevision: 1 }),
    /suggestion changed/,
  );
  assert.equal(
    (await h.t.run((ctx) => ctx.db.query('privacyLedger').collect())).filter(
      (r) => r.kind === 'event-place-withdraw',
    ).length,
    1,
  );
});

test('audience expansion hides prior suggestions until their author reviews and republishes', async (context) => {
  const h = await suggestionFixture(context);
  await h.accept();
  await h.propose();
  const before = await h.as(h.b, (model) => model.read(h.id));
  await h.as(h.a, (model) => model.addMembers(h.id, [h.c], false));
  assert.deepEqual((await h.as(h.c, (model) => model.read(h.id))).placeSuggestions, []);
  await assert.rejects(
    h.propose(h.b, 'Stale', { expectedAudienceRevision: before.audienceRevision }),
    /audience changed/,
  );
  await h.propose(h.b, 'Reviewed park');
  assert.equal(
    (await h.as(h.c, (model) => model.read(h.id))).placeSuggestions?.[0].place,
    'Reviewed park',
  );
});

test('withdrawing acceptance or leaving removes suggestions without later RSVP resurrection', async (context) => {
  const h = await suggestionFixture(context);
  await h.accept();
  await h.propose();
  await h.accept(h.b, 'out');
  await h.accept();
  assert.deepEqual((await h.as(h.a, (model) => model.read(h.id))).placeSuggestions, []);
  await h.propose();
  await h.as(h.b, (model) => model.leave(h.id));
  assert.deepEqual((await h.as(h.a, (model) => model.read(h.id))).placeSuggestions, []);
});

test('changed schedules and privacy revisions never silently republish old place suggestions', async (context) => {
  const h = await suggestionFixture(context);
  await h.accept();
  await h.propose();
  await h.edit(h.id, { when: { kind: 'date', date: '2026-10-31', timeZone: 'Europe/Oslo' } });
  assert.deepEqual((await h.as(h.a, (model) => model.read(h.id))).placeSuggestions, []);
  await assert.rejects(h.propose(), /Accept/);
  await h.accept();
  await h.propose();
  await h.t.run(async (ctx) => {
    const p = (await ctx.db.get(h.b))!;
    await ctx.db.patch(h.b, { privacyRevision: p.privacyRevision + 1 });
  });
  assert.deepEqual((await h.as(h.a, (model) => model.read(h.id))).placeSuggestions, []);
});

test('suggestion text is bounded and Ghost requires an explicit event exception', async (context) => {
  const h = await suggestionFixture(context);
  await h.accept();
  await assert.rejects(h.propose(h.b, 'x'.repeat(201)), /meeting place/);
  await h.social(h.b, async (model) =>
    model.setGhost('indefinite', 'Europe/Oslo', (await model.ghostStatus()).privacyRevision),
  );
  await assert.rejects(h.propose(), /Ghost/);
  await h.propose(h.b, 'Park', { ghostExceptionConfirmed: true });
  assert.equal((await h.as(h.a, (model) => model.read(h.id))).placeSuggestions?.[0].place, 'Park');
});

test('catalogue suggestions resolve canonical bars and only the organizer can adopt them', async (context) => {
  const h = await suggestionFixture(context);
  await h.accept();
  await h.t.run(async (ctx) => {
    await ctx.db.insert('venues', { key: 'bar', name: 'The canonical bar' });
    await ctx.db.insert('venues', { key: 'old-bar', name: 'Old name', canonicalKey: 'bar' });
  });
  await h.propose(h.b, 'Typed guess', { venueId: 'old-bar' });
  const event = await h.as(h.a, (model) => model.read(h.id));
  const suggested = event.placeSuggestions![0];
  assert.equal(suggested.place, 'The canonical bar');
  assert.equal(suggested.venueId, 'bar');
  await assert.rejects(
    h.as(h.b, (model) =>
      model.edit(
        h.id,
        event.revision,
        { ...h.fields, place: suggested.place, venueId: suggested.venueId! },
        'confirmed',
      ),
    ),
    /organizer/,
  );
  await h.edit(h.id, { place: suggested.place, venueId: suggested.venueId! });
  assert.equal((await h.as(h.b, (model) => model.read(h.id))).place, 'The canonical bar');
  await assert.rejects(h.propose(h.b, 'Guess', { venueId: 'missing' }), /available catalogue/);
});

test('personal export includes only the author’s suggestion without operation or credential material', async (context) => {
  const h = await suggestionFixture(context);
  await h.accept();
  await h.propose(h.b, 'Exported park');
  const result = await h.t.run(async (ctx) =>
    exportPersonPage(ctx, (await ctx.db.get(h.b))!, 'event-responses', {
      numItems: 50,
      cursor: null,
    }),
  );
  assert.match(JSON.stringify(result.page), /Exported park/);
  assert.ok(!JSON.stringify(result.page).includes('operationId'));
  assert.ok(!JSON.stringify(result.page).includes('inputHash'));
  const owner = await h.t.run(async (ctx) =>
    exportPersonPage(ctx, (await ctx.db.get(h.a))!, 'event-responses', {
      numItems: 50,
      cursor: null,
    }),
  );
  assert.ok(!JSON.stringify(owner.page).includes('Exported park'));
});

test('a multi-page calendar backfill keeps its cursor range while time passes', async (context) => {
  const { t, b, create } = await database(context);
  withEnv(context, CALENDAR_ENV);
  const { CalendarSync } = await import('../convex/calendarSync');
  await create();
  const connectionId = await t.run((ctx) =>
    new CalendarSync(ctx).register({
      ownerId: b,
      provider: 'google',
      calendarId: 'synthetic-destination',
      credential: 'synthetic-sealed',
      initialize: true,
    }),
  );
  // More memberships than one backfill page, all ending in the future.
  await t.run(async (ctx) => {
    const template = (await ctx.db
      .query('eventMembers')
      .withIndex('personTime', (q) => q.eq('personId', b))
      .first())!;
    const { _id, _creationTime, ...row } = template;
    const { _id: _event, _creationTime: _created, ...event } = (await ctx.db.get(row.eventId))!;
    for (let index = 0; index < 60; index++)
      await ctx.db.insert('eventMembers', {
        ...row,
        eventId: await ctx.db.insert('privateEvents', event),
        state: 'left',
        endsAt: Date.now() + 86_400_000 + index,
      });
  });
  const backfill = makeFunctionReference<'mutation'>('calendarConsent:backfill');
  const generation = (await t.run((ctx) => ctx.db.get(connectionId)))!.generation;
  const started = Date.now();
  await t.mutation(backfill, { ownerId: b, connectionId, generation, stage: 'members' });
  const continuation = await t.run(async (ctx) =>
    (await ctx.db.system.query('_scheduled_functions').collect()).find(
      (job) => job.name.includes('backfill') && job.state.kind === 'pending',
    ),
  );
  assert.ok(continuation, 'the first page schedules a continuation');
  // The real backend rejects a cursor reused with a different range.
  assert.equal((continuation.args[0] as { since?: number }).since, started);
  context.mock.timers.tick(60_000);
  await t.mutation(backfill, continuation.args[0] as Record<string, unknown>);
  assert.equal((await t.run((ctx) => ctx.db.get(connectionId)))!.state, 'connected');
});
