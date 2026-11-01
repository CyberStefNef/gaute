import test, { type TestContext } from 'node:test';
import assert from 'node:assert/strict';
import { convexTest } from 'convex-test';
import schema from '../convex/schema';
import { ensurePerson } from '../convex/personIdentity';
import { EventModel } from '../convex/eventModel';
import { SocialModel } from '../convex/socialModel';
import { submitPersonReport, resolvePersonReport } from '../convex/socialSafetyModel';
import { maySeeVisit } from '../convex/socialPolicy';
async function database(context: TestContext) {
  context.mock.timers.enable({ apis: ['Date', 'setTimeout'], now: Date.UTC(2026, 9, 23, 20) });
  const social = process.env.GAUTE_SOCIAL_ENABLED,
    sharing = process.env.GAUTE_SHARING_ENABLED;
  process.env.GAUTE_SOCIAL_ENABLED = '1';
  process.env.GAUTE_SHARING_ENABLED = '1';
  context.after(() => {
    if (social === undefined) delete process.env.GAUTE_SOCIAL_ENABLED;
    else process.env.GAUTE_SOCIAL_ENABLED = social;
    if (sharing === undefined) delete process.env.GAUTE_SHARING_ENABLED;
    else process.env.GAUTE_SHARING_ENABLED = sharing;
  });
  const t = convexTest(schema, {
    '../convex/_generated/server.js': () => import('../convex/_generated/server.js'),
    '../convex/socialSafety.ts': () => import('../convex/socialSafety'),
  });
  const [a, b, c] = await t.run(async (ctx) =>
    Promise.all(
      ['Alice', 'Bob', 'Carol'].map(async (name) => {
        const id = await ensurePerson(ctx, `auth-${name}`);
        await ctx.db.patch(id, { displayName: name });
        return id;
      }),
    ),
  );
  await t.run((ctx) => ctx.db.insert('venues', { key: 'oslo:venue', name: 'Catalogue venue' }));
  await t.run(async (ctx) => {
    const invite = await new SocialModel(ctx, (await ctx.db.get(a))!).createFriendInvite();
    await new SocialModel(ctx, (await ctx.db.get(b))!).acceptFriendInvite(
      invite.inviteId,
      invite.token,
    );
  });
  return {
    t,
    a,
    b,
    c,
    report: (operationId = 'report-1', details = 'A concern about this account') =>
      t.run(async (ctx) =>
        submitPersonReport(ctx, (await ctx.db.get(a))!, {
          operationId,
          targetId: b,
          reason: 'abuse',
          details,
        }),
      ),
  };
}
test('reports are private, rate bounded and idempotent, including after a block', async (context) => {
  const { t, a, b, c, report } = await database(context);
  const id = await report();
  assert.equal(await report(), id);
  await assert.rejects(report('report-1', 'Different details'), /already used/);
  await t.run(async (ctx) =>
    new SocialModel(ctx, (await ctx.db.get(a))!).setBlock(b, true, 'Bob when blocked'),
  );
  await report('report-after-block');
  await assert.rejects(
    t.run(async (ctx) =>
      submitPersonReport(ctx, (await ctx.db.get(a))!, {
        operationId: 'unknown-person',
        targetId: c,
        reason: 'spam',
        details: '',
      }),
    ),
    /unavailable/,
  );
  for (let i = 0; i < 3; i++) await report(`more-${i}`);
  await assert.rejects(report('over-limit'), /limit reached/);
  assert.equal((await t.run((ctx) => ctx.db.query('personReports').collect())).length, 5);
});
test('report evidence never retains reusable invite URLs or bearer credentials', async (context) => {
  const { t, report } = await database(context);
  const id = await report(
    'redact',
    'The invite https://gaute.beer/friend-invite#id=private&token=secret and Bearer abc.def.ghi were posted.',
  );
  const row = (await t.run((ctx) => ctx.db.get(id)))!;
  assert.ok(!row.details.includes('token=secret'));
  assert.ok(!row.details.includes('abc.def.ghi'));
  assert.match(row.details, /link removed/);
});
test('moderation suspension withdraws live activity, retains private logging, and cannot backfill old sharing after resume', async (context) => {
  const { t, a, b, report } = await database(context);
  const input = {
    operationId: 'shared-1',
    venueId: 'oslo:venue',
    occurredAt: Date.now(),
    timeZone: 'Europe/Oslo',
    audience: 'friends' as const,
    privacyRevision: 0,
  };
  const visit = await t.run(async (ctx) =>
    new SocialModel(ctx, (await ctx.db.get(b))!).checkIn(input),
  );
  const id = await report();
  await t.run((ctx) => resolvePersonReport(ctx, id, 'suspend-sharing'));
  await assert.rejects(
    t.run(async (ctx) =>
      new SocialModel(ctx, (await ctx.db.get(b))!).checkIn({ ...input, operationId: 'shared-2' }),
    ),
    /suspended/,
  );
  assert.ok(
    await t.run(async (ctx) =>
      new SocialModel(ctx, (await ctx.db.get(b))!).checkIn({
        ...input,
        operationId: 'private',
        audience: 'private',
      }),
    ),
  );
  await t.run((ctx) => ctx.db.patch(b, { suspendedAt: undefined }));
  assert.equal(await t.run(async (ctx) => maySeeVisit(ctx, a, (await ctx.db.get(visit!))!)), false);
  const fresh = await t.run(async (ctx) =>
    new SocialModel(ctx, (await ctx.db.get(b))!).checkIn({ ...input, operationId: 'fresh' }),
  );
  assert.equal(await t.run(async (ctx) => maySeeVisit(ctx, a, (await ctx.db.get(fresh!))!)), true);
});
test('private visit logging does not require a public display name, while friend sharing does', async (context) => {
  const { t, a } = await database(context);
  await t.run((ctx) => ctx.db.patch(a, { displayName: '' }));
  const input = {
    operationId: 'private-first',
    venueId: 'oslo:venue',
    occurredAt: Date.now(),
    timeZone: 'Europe/Oslo',
    audience: 'private' as const,
    privacyRevision: 0,
  };
  assert.ok(
    await t.run(async (ctx) => new SocialModel(ctx, (await ctx.db.get(a))!).checkIn(input)),
  );
  await assert.rejects(
    t.run(async (ctx) =>
      new SocialModel(ctx, (await ctx.db.get(a))!).checkIn({
        ...input,
        operationId: 'public-first',
        audience: 'friends',
      }),
    ),
    /display name/,
  );
});

test('event reports do not reveal hidden membership or capture new text after a reporter is removed', async (context) => {
  const { t, a, b, c } = await database(context);
  const eventId = await t.run(async (ctx) => {
    const invite = await new SocialModel(ctx, (await ctx.db.get(a))!).createFriendInvite();
    await new SocialModel(ctx, (await ctx.db.get(c))!).acceptFriendInvite(
      invite.inviteId,
      invite.token,
    );
    return new EventModel(ctx, (await ctx.db.get(a))!).create(
      'event-for-report',
      {
        title: 'A private plan',
        note: 'A private note',
        when: { kind: 'date', date: '2026-10-30', timeZone: 'Europe/Oslo' },
      },
      [b, c],
      false,
    );
  });
  await assert.rejects(
    t.run(async (ctx) =>
      submitPersonReport(ctx, (await ctx.db.get(c))!, {
        operationId: 'hidden-member',
        targetId: b,
        eventId,
        reason: 'other',
        details: '',
      }),
    ),
    /unavailable/,
  );
  const id = await t.run(async (ctx) =>
    submitPersonReport(ctx, (await ctx.db.get(b))!, {
      operationId: 'visible-owner',
      targetId: a,
      eventId,
      reason: 'other',
      details: '',
    }),
  );
  assert.deepEqual((await t.run((ctx) => ctx.db.get(id)))?.eventEvidence, {
    title: 'A private plan',
    note: 'A private note',
  });
  await t.run(async (ctx) => new EventModel(ctx, (await ctx.db.get(a))!).removeMember(eventId, b));
  const after = await t.run(async (ctx) =>
    submitPersonReport(ctx, (await ctx.db.get(b))!, {
      operationId: 'removed-reporter',
      targetId: a,
      eventId,
      reason: 'other',
      details: 'Reporting what I already saw',
    }),
  );
  assert.equal((await t.run((ctx) => ctx.db.get(after)))?.eventEvidence, undefined);
});
