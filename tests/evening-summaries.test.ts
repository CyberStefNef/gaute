import assert from 'node:assert/strict';
import test, { type TestContext } from 'node:test';
import { convexTest } from 'convex-test';
import schema from '../convex/schema';
import { SocialModel, type CheckInInput } from '../convex/socialModel';
import { ensurePerson } from '../convex/personIdentity';
import {
  eveningSummaries,
  shareEvening,
  summarizeNight,
  unshareEvening,
} from '../convex/eveningModel';
import { resolveSocialNight } from '../src/lib/social-night';
import { eveningArea, eveningDuration, stripSlots } from '../src/lib/evening-stats';
import type { Id } from '../convex/_generated/dataModel';

const START = Date.UTC(2026, 9, 23, 18);
const HOUR = 3_600_000;

async function database(context: TestContext) {
  delete process.env.GAUTE_SHARING_PAUSED;
  context.mock.timers.enable({ apis: ['Date', 'setTimeout'], now: START });
  const t = convexTest(schema, {
    '../convex/_generated/server.js': () => import('../convex/_generated/server.js'),
    '../convex/social.ts': () => import('../convex/social'),
    '../convex/people.ts': () => import('../convex/people'),
  });
  const [a, b, c] = await t.run(async (ctx) => {
    for (const [key, name] of [
      ['oslo:one', 'Tilt'],
      ['oslo:two', 'Pigalle'],
      ['oslo:three', 'Kontoret'],
    ])
      await ctx.db.insert('venues', { key, name });
    return Promise.all(
      ['Alice', 'Bob', 'Carol'].map(async (displayName) => {
        const id = await ensurePerson(ctx, `auth-${displayName}`);
        await ctx.db.patch(id, { displayName });
        return id;
      }),
    );
  });
  const as = <T>(id: Id<'people'>, fn: (model: SocialModel) => Promise<T>) =>
    t.run(async (ctx) => fn(new SocialModel(ctx, (await ctx.db.get(id))!)));
  const connect = async (source = a, target = b) => {
    const invite = await as(source, (model) => model.createFriendInvite());
    await as(target, (model) => model.acceptFriendInvite(invite.inviteId, invite.token));
  };
  const checkIn = (venueId: string, overrides: Partial<CheckInInput> = {}, person = a) =>
    as(person, async (model) =>
      model.checkIn({
        operationId: crypto.randomUUID(),
        venueId,
        occurredAt: Date.now(),
        timeZone: 'Europe/Oslo',
        audience: 'friends',
        privacyRevision: (await model.ghostStatus()).privacyRevision,
        ...overrides,
      }),
    );
  const evenings = (viewer: Id<'people'>) =>
    t.run(async (ctx) => {
      const person = (await ctx.db.get(viewer))!;
      return eveningSummaries(ctx, person, await new SocialModel(ctx, person).friends());
    });
  const advance = (ms: number) => context.mock.timers.tick(ms);
  return { t, a, b, c, as, connect, checkIn, evenings, advance };
}

test('ordered stops collapse repeated check-ins and count distinct bars', () => {
  const night = resolveSocialNight(START, 'Europe/Oslo');
  const visit = (venueId: string, at: number, endedAt?: number) => ({
    venueId,
    venueName: venueId,
    occurredAt: at,
    receivedAt: at,
    endedAt,
    night,
  });
  const summary = summarizeNight(
    [visit('b', START + 2), visit('a', START), visit('a', START + 1), visit('a', START + 3)],
    START + 4,
  );
  assert.deepEqual(
    summary.stops.map((stop) => stop.venueId),
    ['a', 'b', 'a'],
  );
  assert.equal(summary.bars, 2);
  assert.equal(summary.live, true);
  assert.equal(
    summarizeNight([visit('a', START, START + 1), visit('b', START + 2, START + 3)], START + 4)
      .live,
    false,
  );
  // A stop finished the next afternoon still ended at that night's boundary.
  const late = summarizeNight(
    [visit('a', START), visit('b', START + 2, night.expiresAt + 12 * 3_600_000)],
    night.expiresAt + 13 * 3_600_000,
  );
  assert.equal(late.endedAt, night.expiresAt);
  // A back-dated check-in is history and never makes the evening look live.
  const backDated = { ...visit('b', START + 2), receivedAt: START + 2 + HOUR };
  assert.equal(summarizeNight([visit('a', START, START + 1), backDated], START + 4).live, false);
});

test('friends see an evening of two or more shared bars, never private stops', async (context) => {
  const { a, b, c, connect, checkIn, evenings, advance } = await database(context);
  await connect();
  await checkIn('oslo:one');
  assert.deepEqual(await evenings(b), [], 'a single bar stays an ordinary check-in');
  advance(HOUR);
  await checkIn('oslo:two', { audience: 'private' });
  advance(HOUR);
  await checkIn('oslo:three');
  const [evening] = await evenings(b);
  assert.equal(evening.personId, a);
  assert.equal(evening.own, false);
  assert.equal(evening.live, true);
  assert.deepEqual(
    evening.stops.map((stop) => stop.venueName),
    ['Tilt', 'Kontoret'],
  );
  assert.equal(evening.shareable, false);
  assert.deepEqual(await evenings(c), [], 'strangers see nothing');
  const [own] = await evenings(a);
  assert.equal(own.own, true);
});

test('blocks, mutes, Ghost periods, withdrawal and the sharing pause hide evenings', async (context) => {
  const { a, b, c, as, connect, checkIn, evenings, advance } = await database(context);
  await connect();
  await connect(a, c);
  const first = await checkIn('oslo:one');
  advance(HOUR);
  await checkIn('oslo:two');
  assert.equal((await evenings(b)).length, 1);

  await as(b, (model) => model.setMute(a, true));
  assert.deepEqual(await evenings(b), []);
  await as(b, (model) => model.setMute(a, false));
  assert.equal((await evenings(b)).length, 1);

  await as(b, (model) => model.setBlock(a, true));
  assert.deepEqual(await evenings(b), []);

  assert.equal((await evenings(c)).length, 1);
  await as(a, (model) => model.withdrawVisit(first!, false));
  assert.deepEqual(await evenings(c), [], 'one remaining bar is not an evening');
  advance(HOUR);
  await checkIn('oslo:three');
  assert.equal((await evenings(c)).length, 1);
  await as(a, (model) =>
    model.restrictGhost({
      operationId: crypto.randomUUID(),
      mode: 'tonight',
      occurredAt: Date.now() - 3 * HOUR,
      timeZone: 'Europe/Oslo',
    }),
  );
  assert.deepEqual(await evenings(c), [], 'Ghost hides the evening it covers');

  process.env.GAUTE_SHARING_PAUSED = '1';
  context.after(() => delete process.env.GAUTE_SHARING_PAUSED);
  assert.deepEqual(await evenings(a), []);
});

test('a group evening reaches friends only after its member shares it once it ends', async (context) => {
  const { t, a, b, connect, evenings, advance } = await database(context);
  await connect();
  const night = resolveSocialNight(Date.now(), 'Europe/Oslo');
  const groupVisit = (venueId: string, venueName: string, at: number, endedAt?: number) =>
    t.run(async (ctx) => {
      const person = (await ctx.db.get(a))!;
      await ctx.db.patch(a, { shareRevision: person.shareRevision + 1 });
      return ctx.db.insert('visits', {
        ownerId: a,
        operationId: crypto.randomUUID(),
        inputHash: 'test',
        venueId,
        venueName,
        occurredAt: at,
        receivedAt: at,
        night,
        audience: 'group',
        shareRevision: person.shareRevision + 1,
        ...(endedAt ? { endedAt } : {}),
      });
    });
  await groupVisit('oslo:one', 'Tilt', Date.now(), Date.now() + HOUR);
  await groupVisit('oslo:two', 'Pigalle', Date.now() + HOUR);
  advance(2 * HOUR);
  assert.deepEqual(await evenings(b), [], 'group stops stay inside the group');
  const [own] = await evenings(a);
  assert.equal(own.live, true);
  assert.equal(own.liveUntil, night.expiresAt, 'the client hides Share until then');
  const share = () =>
    t.run(async (ctx) => shareEvening(ctx, (await ctx.db.get(a))!, night.startsAt, true));
  await assert.rejects(share(), /after it ends/);

  advance(night.expiresAt - Date.now() + 1);
  assert.equal((await evenings(a))[0].shareable, true);
  await assert.rejects(
    t.run(async (ctx) => shareEvening(ctx, (await ctx.db.get(a))!, night.startsAt, false)),
    /Ghost mode/,
  );
  await share();
  await share();
  const [shared] = await evenings(b);
  assert.deepEqual(
    shared.stops.map((stop) => stop.venueName),
    ['Tilt', 'Pigalle'],
  );
  assert.equal((await evenings(a))[0].shared, true);

  await t.run(async (ctx) => unshareEvening(ctx, (await ctx.db.get(a))!, night.startsAt));
  assert.deepEqual(await evenings(b), []);
});

test('a shared group evening never shows friends a stop checked in after the share', async (context) => {
  const { t, a, b, connect, evenings, advance } = await database(context);
  await connect();
  const night = resolveSocialNight(Date.now(), 'Europe/Oslo');
  const groupVisit = (venueId: string, endedAt?: number) =>
    t.run(async (ctx) => {
      const person = (await ctx.db.get(a))!;
      await ctx.db.patch(a, { shareRevision: person.shareRevision + 1 });
      return ctx.db.insert('visits', {
        ownerId: a,
        operationId: crypto.randomUUID(),
        inputHash: 'test',
        venueId,
        venueName: venueId,
        occurredAt: Date.now(),
        receivedAt: Date.now(),
        night,
        audience: 'group',
        shareRevision: person.shareRevision + 1,
        ...(endedAt ? { endedAt } : {}),
      });
    });
  await groupVisit('oslo:one', Date.now() + HOUR);
  advance(HOUR);
  await groupVisit('oslo:two', Date.now() + HOUR);
  advance(2 * HOUR);
  // Every stop ended before the morning boundary, so the member may share now.
  await t.run(async (ctx) => shareEvening(ctx, (await ctx.db.get(a))!, night.startsAt, true));
  assert.equal((await evenings(b))[0].live, false);
  advance(HOUR);
  await groupVisit('oslo:three');
  const [seen] = await evenings(b);
  assert.deepEqual(
    seen.stops.map((stop) => stop.venueId),
    ['oslo:one', 'oslo:two'],
  );
  assert.equal(seen.live, false, 'friends never see the later stop as current');
});

test('the stop strip folds long evenings and stats use cities as areas', () => {
  const stops = Array.from({ length: 7 }, (_, index) => ({
    key: String(index),
    name: 'Bar ' + index,
  }));
  assert.deepEqual(
    stripSlots(stops).map((slot) => (slot.kind === 'more' ? `+${slot.count}` : slot.stop.name)),
    ['Bar 0', 'Bar 1', '+4', 'Bar 6'],
  );
  assert.equal(stripSlots(stops.slice(0, 5)).length, 5);
  assert.deepEqual(eveningDuration({ startedAt: 0, endedAt: 220 * 60_000 }, 10 ** 12), {
    hours: 3,
    minutes: 40,
  });
  assert.equal(eveningArea([{ venueId: 'gothenburg-a' }, { venueId: 'gothenburg-b' }]), 'Göteborg');
});
