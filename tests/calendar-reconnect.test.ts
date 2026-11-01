import assert from 'node:assert/strict';
import test from 'node:test';
import { convexTest } from 'convex-test';
import { makeFunctionReference } from 'convex/server';
import { v } from 'convex/values';
import schema from '../convex/schema';
import { internalAction } from '../convex/_generated/server';
import { CalendarSync } from '../convex/calendarSync';
import { EventModel } from '../convex/eventModel';
import { ensurePerson } from '../convex/personIdentity';
import type { Id } from '../convex/_generated/dataModel';

test('reconnect withdraws an expired synchronized event at a newer delivery revision and syncs later events', async (context) => {
  context.mock.timers.enable({ apis: ['Date', 'setTimeout'], now: Date.UTC(2026, 9, 23, 20) });
  const previous = process.env.GAUTE_CALENDAR_SYNC_ENABLED;
  process.env.GAUTE_CALENDAR_SYNC_ENABLED = '1';
  context.after(() => {
    if (previous === undefined) delete process.env.GAUTE_CALENDAR_SYNC_ENABLED;
    else process.env.GAUTE_CALENDAR_SYNC_ENABLED = previous;
  });
  const t = convexTest(schema, {
    '../convex/_generated/server.js': () => import('../convex/_generated/server.js'),
    '../convex/calendarConsent.ts': () => import('../convex/calendarConsent'),
    '../convex/calendarSync.ts': () => import('../convex/calendarSync'),
    '../convex/calendarDelivery.ts': async () => ({
      deliver: internalAction({ args: { id: v.id('calendarEntries') }, handler: async () => null }),
    }),
  });
  const ownerId = await t.run((ctx) => ensurePerson(ctx, 'synthetic-owner'));
  const createEvent = (hours: number) =>
    t.run(async (ctx) => {
      const end = Date.now() + hours * 3600000;
      const id = await ctx.db.insert('privateEvents', {
        ownerId,
        operationId: crypto.randomUUID(),
        inputHash: 'synthetic',
        title: `Plan in ${hours} hours`,
        note: '',
        when: { kind: 'time', start: end - 1800000, end, timeZone: 'Europe/Oslo' },
        state: 'confirmed',
        revision: 4,
        scheduleRevision: 1,
        audienceRevision: 1,
        endsAt: end,
        createdAt: Date.now(),
        updatedAt: Date.now(),
      });
      await ctx.db.insert('eventMembers', {
        eventId: id,
        personId: ownerId,
        state: 'active',
        response: 'in',
        respondedSchedule: 1,
        audienceConsent: 1,
        joinedAt: Date.now(),
        endsAt: end,
      });
      return id;
    });
  const expiredId = await createEvent(1),
    laterId = await createEvent(24);
  const connectionId = await t.run((ctx) =>
    new CalendarSync(ctx).register({
      ownerId,
      provider: 'google',
      calendarId: 'synthetic-destination',
      credential: 'synthetic-sealed',
    }),
  );
  const refresh = (id: Id<'privateEvents'>) =>
    t.run(async (ctx) => new EventModel(ctx, (await ctx.db.get(ownerId))!).refreshCalendar(id));
  const sourceFor = (id: Id<'privateEvents'>) =>
    t.run((ctx) =>
      ctx.db
        .query('calendarSources')
        .withIndex('source', (q) => q.eq('connectionId', connectionId).eq('eventKey', id))
        .unique(),
    );
  await refresh(expiredId);
  const original = (await sourceFor(expiredId))!;
  const claim = (await t.run((ctx) => new CalendarSync(ctx).claim(original.currentEntry)))!;
  await t.run((ctx) =>
    new CalendarSync(ctx).finish({
      id: original.currentEntry,
      token: claim.token,
      revision: claim.revision,
      generation: claim.generation,
      result: 'ok',
    }),
  );
  await t.run((ctx) => new CalendarSync(ctx).disconnect(ownerId, connectionId));
  context.mock.timers.tick(2 * 3600000);
  await t.finishInProgressScheduledFunctions();
  await t.run((ctx) =>
    new CalendarSync(ctx).register({
      ownerId,
      provider: 'google',
      calendarId: 'synthetic-destination',
      credential: 'synthetic-reconnected',
      connectionId,
      initialize: true,
    }),
  );
  const generation = (await t.run((ctx) => ctx.db.get(connectionId)))!.generation;
  await t.mutation(makeFunctionReference<'mutation'>('calendarConsent:backfill'), {
    ownerId,
    connectionId,
    generation,
  });
  await t.finishAllScheduledFunctions(() => context.mock.timers.tick(0));
  assert.equal((await t.run((ctx) => ctx.db.get(connectionId)))?.state, 'connected');
  const withdrawn = (await sourceFor(expiredId))!;
  assert.equal(withdrawn.sourceRevision, original.sourceRevision);
  assert.ok(withdrawn.revision > original.revision);
  assert.equal((await t.run((ctx) => ctx.db.get(expiredId)))?.revision, 4);
  assert.equal((await t.run((ctx) => ctx.db.get(withdrawn.currentEntry)))?.desired, null);
  await refresh(expiredId);
  assert.equal(
    (await sourceFor(expiredId))?.revision,
    withdrawn.revision,
    'withdrawal retries are idempotent',
  );
  const later = (await sourceFor(laterId))!;
  const next = (await t.run((ctx) => new CalendarSync(ctx).claim(later.currentEntry)))!;
  assert.equal(next.desired?.projection.title, 'Plan in 24 hours');
  await t.run((ctx) =>
    new CalendarSync(ctx).finish({
      id: later.currentEntry,
      token: next.token,
      revision: next.revision,
      generation: next.generation,
      result: 'ok',
    }),
  );
  assert.equal((await t.run((ctx) => ctx.db.get(later.currentEntry)))?.state, 'synced');
});
