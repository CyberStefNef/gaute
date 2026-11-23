import assert from 'node:assert/strict';
import test, { type TestContext } from 'node:test';
import { convexTest } from 'convex-test';
import schema from '../convex/schema';
import { ensurePerson } from '../convex/personIdentity';
import { exportPersonPage } from '../convex/personalData';
import {
  DAILY_REPORT_LIMIT,
  REPORT_WINDOW,
  expireVenueReports,
  pendingVenueReports,
  reportVenue,
  resolveVenueReports,
  venueReportSummary,
  withdrawVenueReport,
  type VenueReportKind,
} from '../convex/venueReportModel';
import { checkNearVenue } from '../src/lib/price-proposals';
import { venueIndexWithRedirects } from '../src/lib/venue-id';
import type { Id } from '../convex/_generated/dataModel';

const START = Date.UTC(2026, 10, 20, 19);
const HERE = { latitude: 59.9139, longitude: 10.7522 };

async function database(context: TestContext) {
  context.mock.timers.enable({ apis: ['Date', 'setTimeout'], now: START });
  const t = convexTest(schema, {
    '../convex/_generated/server.js': () => import('../convex/_generated/server.js'),
  });
  const people = await t.run(async (ctx) => {
    await ctx.db.insert('venues', { key: 'oslo:tilt', name: 'Tilt', ...HERE });
    await ctx.db.insert('venues', { key: 'oslo:nowhere', name: 'Nowhere' });
    return Promise.all(['a', 'b', 'c', 'd'].map((id) => ensurePerson(ctx, `venue-report-${id}`)));
  });
  const position = (change: Record<string, unknown> = {}) => ({
    ...HERE,
    accuracy: 10,
    timestamp: Date.now(),
    ...change,
  });
  const report = (
    person: Id<'people'>,
    kind: VenueReportKind = 'closed',
    options: { venueId?: string; position?: object; guest?: boolean } = {},
  ) =>
    t.run(async (ctx) =>
      reportVenue(
        ctx,
        (await ctx.db.get(person))!,
        options.venueId ?? 'oslo:tilt',
        kind,
        (options.position ?? position()) as never,
        options.guest ?? false,
      ),
    );
  const summary = (viewer: Id<'people'> | null = null) =>
    t.run((ctx) => venueReportSummary(ctx, 'oslo:tilt', viewer));
  const tick = (ms: number) => context.mock.timers.tick(ms);
  return { t, people, position, report, summary, tick };
}

test('only an account at the bar can report, with a fresh precise location', async (context) => {
  const { people, position, report } = await database(context);
  const [a] = people;
  await assert.rejects(report(a, 'closed', { guest: true }), /Sign in with an account/);
  await assert.rejects(
    report(a, 'closed', { position: position({ latitude: 59.92 }) }),
    /Move closer to the bar to report it/,
  );
  await assert.rejects(
    report(a, 'closed', { position: position({ accuracy: 120 }) }),
    /fresh, precise location/,
  );
  await assert.rejects(
    report(a, 'closed', { position: position({ timestamp: Date.now() - 120_000 }) }),
    /fresh, precise location/,
  );
  await assert.rejects(
    report(a, 'closed', { venueId: 'oslo:nowhere' }),
    /no verified map location/,
  );
  await assert.rejects(report(a, 'closed', { venueId: 'oslo:gone' }), /unavailable/);
  await report(a);
});

test('three different people within two weeks warn, without saying who', async (context) => {
  const { t, people, report, summary, tick } = await database(context);
  const [a, b, c, d] = people;
  await report(a);
  await report(a);
  await report(b);
  assert.deepEqual(await summary(a), {
    closed: false,
    prices: false,
    mine: { closed: true, prices: false },
  });
  await report(c, 'prices');
  assert.equal((await summary()).closed, false, 'two people are not enough');
  await report(c);
  const warned = await summary();
  assert.equal(warned.closed, true);
  assert.equal(warned.prices, false);
  assert.ok(!JSON.stringify(warned).includes(a), 'no reporter identities');
  assert.deepEqual(
    (await t.run((ctx) => pendingVenueReports(ctx))).map((row) => [
      row.venueId,
      row.kind,
      row.reporters,
    ]),
    [['oslo:tilt', 'closed', 3]],
  );

  // Withdrawing drops below the threshold.
  await t.run((ctx) => withdrawVenueReport(ctx, c, 'oslo:tilt', 'closed'));
  assert.equal((await summary()).closed, false);
  await report(c);

  // A review clears the warning; only newer reports count after it.
  tick(1000);
  await t.run((ctx) => resolveVenueReports(ctx, 'oslo:tilt', 'closed', 'still-right'));
  assert.equal((await summary()).closed, false);
  assert.deepEqual(await t.run((ctx) => pendingVenueReports(ctx)), []);
  tick(1000);
  for (const person of [a, b, d]) await report(person);
  assert.equal((await summary()).closed, true);

  // Reports age out of the window, and expiry deletes them.
  tick(REPORT_WINDOW + 1);
  assert.equal((await summary()).closed, false);
  await t.run((ctx) => expireVenueReports(ctx));
  assert.deepEqual(await t.run((ctx) => ctx.db.query('venueReports').collect()), []);
});

test('a person can report at most a few dozen bars a day', async (context) => {
  const { t, people, report } = await database(context);
  const [a] = people;
  await t.run(async (ctx) => {
    for (let index = 0; index < DAILY_REPORT_LIMIT; index++)
      await ctx.db.insert('venueReports', {
        venueId: `oslo:other-${index}`,
        reporterId: a,
        kind: 'closed',
        createdAt: Date.now(),
      });
  });
  await assert.rejects(report(a), /many bars today/);
});

test('your own reports are in your data export', async (context) => {
  const { t, people, report } = await database(context);
  const [a] = people;
  await report(a, 'prices');
  const page = await t.run(async (ctx) =>
    exportPersonPage(ctx, (await ctx.db.get(a))!, 'venue-reports', { numItems: 10, cursor: null }),
  );
  assert.deepEqual(page.page, [{ venueId: 'oslo:tilt', kind: 'prices', createdAt: START }]);
});

test('the proximity check is shared and the venue index carries coordinates', () => {
  const now = Date.now();
  const position = { ...HERE, accuracy: 10, timestamp: now };
  checkNearVenue(HERE, position, now);
  assert.throws(() => checkNearVenue({ latitude: null, longitude: null }, position, now));
  assert.throws(
    () => checkNearVenue(HERE, { ...position, latitude: 59.93 }, now, 'Too far'),
    /Too far/,
  );
  assert.deepEqual(
    venueIndexWithRedirects(
      [
        { id: 'placed', name: 'Placed', ...HERE },
        { id: 'unplaced', name: 'Unplaced', latitude: null, longitude: null },
      ],
      {},
    ),
    [
      { key: 'placed', name: 'Placed', ...HERE },
      { key: 'unplaced', name: 'Unplaced' },
    ],
  );
});
