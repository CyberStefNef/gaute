import assert from 'node:assert/strict';
import test, { type TestContext } from 'node:test';
import { convexTest } from 'convex-test';
import schema from '../convex/schema';
import { SocialModel } from '../convex/socialModel';
import { ensurePerson } from '../convex/personIdentity';
import { yearInReview } from '../convex/yearModel';
import { reviewYear, yearHighlights } from '../src/lib/year-review';
import type { Id } from '../convex/_generated/dataModel';

// 20:00 in Oslo on 3 March 2026.
const START = Date.UTC(2026, 2, 3, 19);
const HOUR = 3_600_000;
const DAY = 24 * HOUR;

async function database(context: TestContext) {
  delete process.env.GAUTE_SHARING_PAUSED;
  context.mock.timers.enable({ apis: ['Date', 'setTimeout'], now: START });
  const t = convexTest(schema, {
    '../convex/_generated/server.js': () => import('../convex/_generated/server.js'),
    '../convex/social.ts': () => import('../convex/social'),
    '../convex/people.ts': () => import('../convex/people'),
  });
  const [alice, bob] = await t.run(async (ctx) => {
    for (const [key, name, city] of [
      ['oslo:a', 'Tilt', 'oslo'],
      ['oslo:b', 'Pigalle', 'oslo'],
      ['oslo:c', 'Kontoret', 'oslo'],
      ['gothenburg:d', 'Ölhallen', 'gothenburg'],
    ])
      await ctx.db.insert('venues', { key, name, city });
    return Promise.all(
      ['Alice', 'Bob'].map(async (displayName) => {
        const id = await ensurePerson(ctx, `auth-${displayName}`);
        await ctx.db.patch(id, { displayName });
        return id;
      }),
    );
  });
  const checkIn = (person: Id<'people'>, venueId: string, audience = 'private' as const) =>
    t.run(async (ctx) => {
      const model = new SocialModel(ctx, (await ctx.db.get(person))!);
      await model.checkIn({
        operationId: crypto.randomUUID(),
        venueId,
        occurredAt: Date.now(),
        timeZone: 'Europe/Oslo',
        audience,
        privacyRevision: (await model.ghostStatus()).privacyRevision,
      });
    });
  const year = (person: Id<'people'>, value = 2026) =>
    t.run((ctx) => yearInReview(ctx, person, value));
  const tick = (ms: number) => context.mock.timers.tick(ms);
  return { alice, bob, checkIn, year, tick };
}

test('a year counts places, cities, evenings and favourites from own visits only', async (context) => {
  const { alice, bob, checkIn, year, tick } = await database(context);
  // Two nights walking Tilt → Pigalle, the second one longer with Kontoret.
  await checkIn(alice, 'oslo:a');
  tick(HOUR);
  await checkIn(alice, 'oslo:b');
  tick(DAY);
  await checkIn(alice, 'oslo:a');
  tick(HOUR);
  await checkIn(alice, 'oslo:b');
  tick(2 * HOUR);
  await checkIn(alice, 'oslo:c');
  tick(30 * DAY);
  await checkIn(alice, 'gothenburg:d');
  // Bob's evening never reaches Alice's year.
  await checkIn(bob, 'oslo:c');

  const review = (await year(alice))!;
  assert.equal(review.places, 4);
  assert.equal(review.newPlaces, 4);
  assert.deepEqual(review.cities, ['oslo', 'gothenburg']);
  assert.equal(review.evenings, 3);
  assert.deepEqual(review.longestBars, { value: 3, date: '2026-03-04' });
  assert.equal(review.longestTime?.minutes, 180);
  assert.deepEqual(review.topBar, { name: 'Pigalle', nights: 2 });
  assert.deepEqual(review.topRoute, { names: ['Tilt', 'Pigalle'], nights: 2 });

  assert.equal((await year(bob))!.places, 1);
  assert.equal(await year(alice, 2025), null, 'another year is empty');
});

test('favourites need two nights, and a one-bar night has no longest time', async (context) => {
  const { alice, checkIn, year } = await database(context);
  await checkIn(alice, 'oslo:a');
  const review = (await year(alice))!;
  assert.equal(review.topBar, null);
  assert.equal(review.topRoute, null);
  assert.equal(review.longestTime, null);
  assert.deepEqual(review.longestBars, { value: 1, date: '2026-03-03' });
  // Two bars logged in the same minute still have no length to show.
  await checkIn(alice, 'oslo:b');
  assert.equal((await year(alice))!.longestTime, null);
});

test('the year card shows from 1 November to 31 January and lists highlights without drinks or money', () => {
  assert.equal(reviewYear(new Date(2026, 9, 31, 23)), null);
  assert.equal(reviewYear(new Date(2026, 10, 1)), 2026);
  assert.equal(reviewYear(new Date(2026, 11, 31, 23)), 2026);
  assert.equal(reviewYear(new Date(2027, 0, 2)), 2026, 'January looks back at last year');
  assert.equal(reviewYear(new Date(2027, 0, 31, 23)), 2026);
  assert.equal(reviewYear(new Date(2027, 1, 1)), null);
  const t = (key: string, values: Record<string, string | number> = {}) =>
    key.replace(/%\{(\w+)\}/g, (_, name) => String(values[name]));
  const lines = yearHighlights(
    {
      year: 2026,
      places: 4,
      newPlaces: 4,
      cities: ['oslo', 'unknown', 'gothenburg'],
      evenings: 3,
      longestBars: { value: 3, date: '2026-03-04' },
      longestTime: { minutes: 180, date: '2026-03-04' },
      topBar: { name: 'Pigalle', nights: 2 },
      topRoute: { names: ['Tilt', 'Pigalle'], nights: 2 },
    },
    t,
    (id) => ({ oslo: 'Oslo', gothenburg: 'Göteborg' })[id],
    (minutes) => `${minutes / 60} h`,
  );
  assert.deepEqual(lines, [
    'Most visited: Pigalle',
    'Favourite route: Tilt → Pigalle',
    'Most bars in one evening: 3',
    'Longest evening: 3 h',
    'Cities: Oslo · Göteborg',
  ]);
});
