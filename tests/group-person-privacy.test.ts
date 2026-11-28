import test, { type TestContext } from 'node:test';
import assert from 'node:assert/strict';
import { database } from './convex-fixture';
import { makeFunctionReference } from 'convex/server';
import { authComponent } from '../convex/auth';
import { SharedQueue, type QueueHeaders } from '../convex/model';
import { SocialModel } from '../convex/socialModel';
import { ensurePerson } from '../convex/personIdentity';
import { internal } from '../convex/_generated/api';
import { exportPersonPage } from '../convex/personalData';
import { groupPrivacyPolicy } from '../convex/groupPrivacyPolicy';
import { eveningSummaries, shareEvening } from '../convex/eveningModel';
import { socialPair } from '../convex/socialPolicy';
import type { Id } from '../convex/_generated/dataModel';
async function fixture(context: TestContext) {
  context.mock.timers.enable({ apis: ['Date', 'setTimeout'], now: Date.UTC(2026, 9, 23, 20) });
  const f = database(),
    { t, queue } = f;
  await f.seedVenue('bar', 'The Bar');
  const host = await queue.create('Same name'),
    other = await queue.member(host.token, { name: 'Same name' });
  const [a, b] = await t.run(async (ctx) =>
    Promise.all(['group-alice', 'group-bob'].map((id) => ensurePerson(ctx, id))),
  );
  async function link(personId: Id<'people'>, memberToken: string) {
    return t.run(async (ctx) =>
      new SharedQueue(ctx).linkPerson(host.token, memberToken, (await ctx.db.get(personId))!),
    );
  }
  await link(a, host.memberToken);
  await link(b, other.memberToken);
  const social = <T>(id: Id<'people'>, work: (model: SocialModel) => Promise<T>) =>
    t.run(async (ctx) => work(new SocialModel(ctx, (await ctx.db.get(id))!)));
  async function auth(id = a, exceptionConfirmed = false): Promise<QueueHeaders> {
    const person = await t.run((ctx) => ctx.db.get(id));
    return {
      memberToken: id === a ? host.memberToken : other.memberToken,
      viewerPerson: id,
      socialActor: {
        personId: id,
        privacyRevision: person!.privacyRevision,
        exceptionConfirmed,
        timeZone: 'Europe/Oslo',
      },
    };
  }
  const item = {
    id: 'bar-item',
    venueId: 'bar',
    venue: 'The Bar',
    beer: 'Lager',
    price: 50,
    ml: 500,
    rank: 0,
    note: 'A group note',
    condition: 'Regular menu price',
    done: false,
    addedAt: new Date().toISOString(),
  };
  await queue.apply(
    host.token,
    [
      {
        id: 'add-item',
        itemId: item.id,
        type: 'add',
        item,
        occurredAt: Date.now(),
        privacyRevision: 0,
      },
    ],
    await auth(),
  );
  return { ...f, host, other, a, b, auth, social, link, item };
}
test('group identity adoption proves member-secret possession and never matches names or overwrites a binding', async (context) => {
  const { t, host, other, a, b, link } = await fixture(context);
  await assert.rejects(link(b, host.memberToken), /another Gaute identity/);
  await assert.rejects(
    t.run(async (ctx) =>
      new SharedQueue(ctx).linkPerson(
        host.token,
        other.memberToken + 'wrong',
        (await ctx.db.get(a))!,
      ),
    ),
    /unavailable/,
  );
  assert.equal((await t.run((ctx) => ctx.db.query('personGroupLinks').collect())).length, 2);
});
test('Ghost withdraws legacy group presence, notes and counts while preserving owner data and preventing later backfill', async (context) => {
  const { queue, t, host, other, a, b, auth, social, item } = await fixture(context);
  await queue.apply(
    host.token,
    [
      {
        id: 'drink-1',
        itemId: item.id,
        type: 'drink',
        memberId: host.memberId,
        delta: 1,
        occurredAt: Date.now(),
        privacyRevision: 0,
      },
    ],
    await auth(),
  );
  await queue.presence(host.token, { scope: 'member', venueId: 'bar' }, await auth());
  let visible = await queue.get(host.token, { memberToken: other.memberToken });
  assert.equal(
    visible.metadata.members.find((member) => member.id === host.memberId)?.checkedInVenueId,
    'bar',
  );
  assert.equal(visible.items[0].beerCounts?.[host.memberId], 1);
  await social(a, (model) => model.setGhost('tonight', 'Europe/Oslo', 0));
  visible = await queue.get(host.token, { memberToken: other.memberToken });
  assert.equal(
    visible.metadata.members.find((member) => member.id === host.memberId)?.checkedInVenueId,
    undefined,
  );
  assert.equal(visible.items[0].note, '');
  assert.equal(visible.items[0].beerCounts?.[host.memberId], undefined);
  assert.equal(
    (await queue.get(host.token, { memberToken: host.memberToken })).items[0].beerCounts?.[
      host.memberId
    ],
    1,
  );
  await queue.apply(
    host.token,
    [{ id: 'private-drink', itemId: item.id, type: 'drink', memberId: host.memberId, delta: 1 }],
    { memberToken: host.memberToken },
  );
  assert.equal(
    (await queue.get(host.token, { memberToken: other.memberToken })).items[0].beerCounts?.[
      host.memberId
    ],
    undefined,
  );
  await social(a, (model) => model.setGhost('off', 'Europe/Oslo', 1));
  await queue.apply(
    host.token,
    [
      {
        id: 'new-drink',
        itemId: item.id,
        type: 'drink',
        memberId: host.memberId,
        delta: 1,
        occurredAt: Date.now() + 1,
        privacyRevision: 2,
      },
    ],
    await auth(),
  );
  visible = await queue.get(host.token, { memberToken: other.memberToken });
  assert.equal(visible.items[0].beerCounts?.[host.memberId], 1);
  assert.equal(
    (await queue.get(host.token, { memberToken: host.memberToken })).items[0].beerCounts?.[
      host.memberId
    ],
    3,
  );
  assert.equal(visible.items[0].note, '');
  assert.equal((await t.run((ctx) => ctx.db.get(b)))?.privacyRevision, 0);
});
test('neither a group admin nor an old capability can grant a Ghost exception; authenticated approval is action-scoped', async (context) => {
  const { queue, host, other, a, auth, social } = await fixture(context);
  await social(a, (model) => model.setGhost('indefinite', 'Europe/Oslo', 0));
  await assert.rejects(
    queue.presence(
      host.token,
      { scope: 'member', venueId: 'bar' },
      { memberToken: host.memberToken, adminToken: host.adminToken },
    ),
    /Review/,
  );
  await queue.presence(host.token, { scope: 'member', venueId: 'bar' }, await auth(a, true));
  const visible = await queue.get(host.token, { memberToken: other.memberToken });
  assert.equal(
    visible.metadata.members.find((member) => member.id === host.memberId)?.checkedInVenueId,
    'bar',
  );
  assert.equal(visible.items[0].note, '');
  const after = await social(a, (model) => model.ghostStatus());
  assert.equal(after.mode, 'indefinite');
});
test('blocks suppress both group directions and unblocking cannot republish old actor fields or counts', async (context) => {
  const { queue, host, other, a, b, auth, social, item } = await fixture(context);
  await queue.apply(
    host.token,
    [
      {
        id: 'first-drink',
        itemId: item.id,
        type: 'drink',
        memberId: host.memberId,
        delta: 1,
        occurredAt: Date.now(),
        privacyRevision: 0,
      },
    ],
    await auth(),
  );
  await social(b, (model) => model.setBlock(a, true));
  assert.ok(
    !(await queue.get(host.token, { memberToken: other.memberToken })).metadata.members.some(
      (member) => member.id === host.memberId,
    ),
  );
  await social(b, (model) => model.setBlock(a, false));
  const restored = await queue.get(host.token, { memberToken: other.memberToken });
  assert.equal(restored.items[0].beerCounts?.[host.memberId], undefined);
  await queue.apply(
    host.token,
    [
      {
        id: 'after-unblock',
        itemId: item.id,
        type: 'drink',
        memberId: host.memberId,
        delta: 1,
        occurredAt: Date.now(),
        privacyRevision: 1,
      },
    ],
    await auth(),
  );
  assert.equal(
    (await queue.get(host.token, { memberToken: other.memberToken })).items[0].beerCounts?.[
      host.memberId
    ],
    1,
  );
});
test('linked group check-in expires at the frozen night boundary and queued push delivery rechecks Ghost', async (context) => {
  const { queue, t, host, other, a, auth, social } = await fixture(context);
  await queue.notifications(
    host.token,
    { action: 'subscribe', pushToken: 'ExpoPushToken[aaaaaaaaaaaaaaaaaaaaaa]' },
    { memberToken: other.memberToken },
  );
  await queue.presence(host.token, { scope: 'member', venueId: 'bar' }, await auth());
  const [job] = await t.run((ctx) => ctx.db.query('pushDeliveries').collect());
  assert.ok(await t.query(internal.push.pending, { id: job._id }));
  await social(a, (model) => model.setGhost('tonight', 'Europe/Oslo', 0));
  assert.equal(await t.query(internal.push.pending, { id: job._id }), null);
  context.mock.timers.tick(12 * 3600000);
  const view = await queue.get(host.token, { memberToken: other.memberToken });
  assert.equal(
    view.metadata.members.find((member) => member.id === host.memberId)?.checkedInVenueId,
    undefined,
  );
});

test('a deliberate same-venue check-in requires a new evening after morning closure', async (context) => {
  const { queue, host, other, auth, t } = await fixture(context);
  await queue.presence(host.token, { scope: 'member', venueId: 'bar' }, await auth());
  const original = (await queue.get(host.token, { memberToken: other.memberToken })).metadata
    .members[0].checkedInAt;
  context.mock.timers.tick(12 * 3600000);
  await t.mutation(internal.groupPrivacy.expire, {});
  const after = await queue.get(host.token, { memberToken: other.memberToken });
  assert.equal(after.metadata.members.find((m) => m.id === host.memberId)?.checkedInAt, undefined);
  await assert.rejects(
    queue.presence(host.token, { scope: 'member', venueId: 'bar' }, await auth()),
    /Tonight has ended/,
  );
  await queue.lifecycle(
    host.token,
    { action: 'start', eveningRevision: 1, operationId: 'next-group-night' },
    await auth(),
  );
  await queue.presence(
    host.token,
    { scope: 'member', venueId: 'bar' },
    { ...(await auth()), eveningRevision: 2, participationRevision: 3 },
  );
  const renewed = await queue.get(host.token, { memberToken: other.memberToken });
  assert.equal(
    renewed.metadata.members.find((m) => m.id === host.memberId)?.checkedInVenueId,
    'bar',
  );
  // An explicit new check-in has a fresh occurrence and deadline; nothing is
  // renewed merely because the old raw record remains.
  assert.notEqual(
    renewed.metadata.members.find((m) => m.id === host.memberId)?.checkedInAt,
    original,
  );
  const links = await t.run((ctx) => ctx.db.query('personGroupLinks').collect());
  assert.ok(links.find((link) => link.memberId === host.memberId)!.nextExpiryAt! > Date.now());
});

test('an authenticated invite viewer gains no person activity until they prove their own group membership', async (context) => {
  const { queue, t, host, a, auth } = await fixture(context);
  const stranger = await t.run((ctx) => ensurePerson(ctx, 'unjoined-invite-viewer'));
  await queue.presence(host.token, { scope: 'member', venueId: 'bar' }, await auth());
  const preview = await queue.get(host.token, { viewerPerson: stranger });
  assert.equal(
    preview.metadata.members.find((member) => member.id === host.memberId)?.checkedInVenueId,
    undefined,
  );
  // It remains a usable invite preview: the itinerary is not attendance.
  assert.equal(preview.items[0].venueId, 'bar');
  const joined = await queue.member(host.token, { name: 'Stranger' });
  await t.run(async (ctx) =>
    new SharedQueue(ctx).linkPerson(host.token, joined.memberToken, (await ctx.db.get(stranger))!),
  );
  assert.equal(
    (
      await queue.get(host.token, { memberToken: joined.memberToken, viewerPerson: stranger })
    ).metadata.members.find((member) => member.id === host.memberId)?.checkedInVenueId,
    'bar',
  );
  assert.notEqual(stranger, a);
});

test('group-only visits keep person history, avoid friends publication and share one live venue with legacy groups', async (context) => {
  const { t, queue, host, other, a, b, auth, social } = await fixture(context);
  await t.run(async (ctx) => {
    await ctx.db.patch(a, { displayName: 'Alice' });
    await ctx.db.patch(b, { displayName: 'Bob' });
  });
  const invite = await social(a, (model) => model.createFriendInvite());
  await social(b, (model) => model.acceptFriendInvite(invite.inviteId, invite.token));
  await t.run((ctx) => ctx.db.patch(a, { displayName: 'Alice' }));
  const choice = await t.run(async (ctx) =>
    new SharedQueue(ctx).personGroupChoice(
      host.snapshot.metadata!.notificationGroupId!,
      (await ctx.db.get(a))!,
    ),
  );
  assert.ok(choice);
  const input = {
    operationId: 'group-visit-one',
    venueId: 'bar',
    occurredAt: Date.now(),
    timeZone: 'Europe/Oslo',
    privacyRevision: 0,
    audience: 'group' as const,
    groupLinkId: choice.linkId,
    groupAudience: choice.members.map((row) => row.id),
  };
  const id = await social(a, (model) => model.checkIn(input));
  assert.equal((await t.run((ctx) => ctx.db.get(id!)))!.audience, 'group');
  assert.equal(
    (await queue.get(host.token, { memberToken: other.memberToken })).metadata!.members.find(
      (row) => row.id === host.memberId,
    )!.checkedInVenueId,
    'bar',
  );
  assert.deepEqual(await social(b, (model) => model.presence()), []);
  assert.equal(await social(a, (model) => model.checkIn(input)), id);
  context.mock.timers.tick(1000);
  await social(a, (model) =>
    model.checkIn({
      ...input,
      operationId: 'replacement-private-visit',
      occurredAt: Date.now(),
      audience: 'private',
    }),
  );
  assert.equal(
    (await queue.get(host.token, { memberToken: other.memberToken })).metadata!.members.find(
      (row) => row.id === host.memberId,
    )!.checkedInVenueId,
    undefined,
  );
  assert.ok((await t.run((ctx) => ctx.db.get(id!)))!.endedAt);
  context.mock.timers.tick(1000);
  const fresh = { ...input, operationId: 'group-visit-two', occurredAt: Date.now() };
  await social(a, (model) => model.checkIn(fresh));
  await social(a, (model) => model.finishVisit(fresh.operationId));
  const after = await queue.get(host.token, { memberToken: other.memberToken });
  assert.equal(
    after.metadata!.members.find((row) => row.id === host.memberId)!.checkedInVenueId,
    undefined,
  );
  assert.equal(
    after.metadata!.notifications!.some((row) => row.memberId === host.memberId),
    false,
  );
  // A deliberately shared legacy group check-in also supersedes a friends check-in.
  context.mock.timers.tick(1000);
  await social(a, (model) =>
    model.checkIn({
      ...input,
      operationId: 'friends-visit',
      occurredAt: Date.now(),
      audience: 'friends',
    }),
  );
  assert.equal((await social(b, (model) => model.presence())).length, 1);
  await queue.presence(host.token, { scope: 'member', venueId: null }, await auth());
  assert.equal((await social(b, (model) => model.presence())).length, 1);
  await queue.presence(host.token, { scope: 'member', venueId: 'bar' }, await auth());
  assert.deepEqual(await social(b, (model) => model.presence()), []);
});

test('group check-ins require owned membership and unchanged audience, and withdrawal hides legacy attendance', async (context) => {
  const { t, queue, host, other, a, b, social } = await fixture(context);
  await t.run((ctx) => ctx.db.patch(a, { displayName: 'Alice' }));
  await t.run((ctx) => ctx.db.patch(b, { displayName: 'Bob' }));
  const choice = await t.run(async (ctx) =>
    new SharedQueue(ctx).personGroupChoice(
      host.snapshot.metadata!.notificationGroupId!,
      (await ctx.db.get(a))!,
    ),
  );
  const input = {
    operationId: 'owned-group-visit',
    venueId: 'bar',
    occurredAt: Date.now(),
    timeZone: 'Europe/Oslo',
    privacyRevision: 0,
    audience: 'group' as const,
    groupLinkId: choice!.linkId,
    groupAudience: choice!.members.map((row) => row.id),
  };
  await assert.rejects(
    social(b, (model) => model.checkIn(input)),
    /own evening membership/,
  );
  await assert.rejects(
    social(a, (model) => model.checkIn({ ...input, groupAudience: [host.memberId] })),
    /audience changed/,
  );
  assert.deepEqual(await t.run((ctx) => ctx.db.query('visits').collect()), []);
  const id = await social(a, (model) => model.checkIn(input));
  await social(a, (model) => model.withdrawVisit(id!, false));
  assert.equal((await t.run((ctx) => ctx.db.get(id!)))!.audience, 'private');
  assert.equal(
    (await queue.get(host.token, { memberToken: other.memberToken })).metadata!.members.find(
      (row) => row.id === host.memberId,
    )!.checkedInVenueId,
    undefined,
  );
});

for (const automatic of [false, true])
  test(`${automatic ? 'morning closure' : 'ending a group evening'} ends its own current visit and retains the private history`, async (context) => {
    const { t, queue, host, a, auth, social } = await fixture(context);
    await t.run((ctx) => ctx.db.patch(a, { displayName: 'Alice' }));
    const choice = await t.run(async (ctx) =>
      new SharedQueue(ctx).personGroupChoice(
        host.snapshot.metadata!.notificationGroupId!,
        (await ctx.db.get(a))!,
      ),
    );
    assert.ok(choice);
    const visitId = await social(a, (model) =>
      model.checkIn({
        operationId: 'end-group-visit',
        venueId: 'bar',
        occurredAt: Date.now(),
        timeZone: 'Europe/Oslo',
        privacyRevision: 0,
        audience: 'group',
        groupLinkId: choice.linkId,
        groupAudience: choice.members.map((m) => m.id),
        groupEveningRevision: choice.eveningRevision,
        groupParticipationRevision: choice.participationRevision,
      }),
    );
    const before = await t.run((ctx) => ctx.db.get(a));
    context.mock.timers.tick(1000);
    if (automatic) {
      const [group] = await t.run((ctx) => ctx.db.query('groups').collect());
      context.mock.timers.setTime(group.eveningExpiresAt!);
      await t.mutation(internal.groups.expireEvening, { groupId: group._id, eveningRevision: 1 });
    } else await queue.lifecycle(host.token, { action: 'end', eveningRevision: 1 }, await auth());
    const visit = await t.run((ctx) => ctx.db.get(visitId!));
    assert.ok(visit?.endedAt);
    assert.equal(visit!.venueId, 'bar');
    const owner = await t.run((ctx) => ctx.db.get(a));
    assert.equal(owner!.visitRevision, (before!.visitRevision ?? 0) + 1);
    assert.ok(owner!.liveStatusRevision! > before!.liveStatusRevision!);
    const op = await t.run((ctx) =>
      ctx.db
        .query('socialOperations')
        .withIndex('operation', (q) => q.eq('ownerId', a).eq('operationId', 'end-group-visit'))
        .unique(),
    );
    assert.equal(op!.endedAt, visit!.endedAt);
  });

test('ending an old group does not end a newer personal visit and stale group visits cannot join a new evening', async (context) => {
  const { t, queue, host, a, auth, social } = await fixture(context);
  await t.run((ctx) => ctx.db.patch(a, { displayName: 'Alice' }));
  const choice = await t.run(async (ctx) =>
    new SharedQueue(ctx).personGroupChoice(
      host.snapshot.metadata!.notificationGroupId!,
      (await ctx.db.get(a))!,
    ),
  );
  assert.ok(choice);
  const input = {
    operationId: 'old-group-checkin',
    venueId: 'bar',
    occurredAt: Date.now(),
    timeZone: 'Europe/Oslo',
    privacyRevision: 0,
    audience: 'group' as const,
    groupLinkId: choice.linkId,
    groupAudience: choice.members.map((m) => m.id),
    groupEveningRevision: choice.eveningRevision,
    groupParticipationRevision: choice.participationRevision,
  };
  await social(a, (model) => model.checkIn(input));
  context.mock.timers.tick(1000);
  const newer = await social(a, (model) =>
    model.checkIn({
      ...input,
      operationId: 'newer-private',
      occurredAt: Date.now(),
      audience: 'private',
    }),
  );
  const ownerBefore = await t.run((ctx) => ctx.db.get(a));
  await queue.lifecycle(host.token, { action: 'end', eveningRevision: 1 }, await auth());
  assert.equal((await t.run((ctx) => ctx.db.get(newer!)))!.endedAt, undefined);
  assert.equal(
    (await t.run((ctx) => ctx.db.get(a)))!.liveStatusRevision,
    ownerBefore!.liveStatusRevision,
  );
  await queue.lifecycle(
    host.token,
    { action: 'start', eveningRevision: 1, operationId: 'new-evening' },
    await auth(),
  );
  await assert.rejects(
    social(a, (model) => model.checkIn({ ...input, operationId: 'delayed-old-checkin' })),
    /evening|group.*changed|Review/,
  );
  assert.equal(
    await t.run((ctx) =>
      ctx.db
        .query('socialOperations')
        .withIndex('operation', (q) => q.eq('ownerId', a).eq('operationId', 'delayed-old-checkin'))
        .unique(),
    ),
    null,
  );
});

test('saved group names follow their author privacy and blocking', async (context) => {
  const { t, queue, host, other, a, b, auth, social } = await fixture(context);
  await queue.lifecycle(
    host.token,
    { action: 'save', name: 'Alice’s crew', eveningRevision: 1 },
    await auth(),
  );
  assert.equal(
    (await queue.get(host.token, { memberToken: other.memberToken })).metadata!.name,
    'Alice’s crew',
  );
  const exported = await t.run(async (ctx) =>
    exportPersonPage(ctx, (await ctx.db.get(a))!, 'groups', { numItems: 50, cursor: null }),
  );
  assert.equal(
    (exported.page[0] as { authoredGroupName?: string }).authoredGroupName,
    'Alice’s crew',
  );
  const peerExport = await t.run(async (ctx) =>
    exportPersonPage(ctx, (await ctx.db.get(b))!, 'groups', { numItems: 50, cursor: null }),
  );
  assert.equal('authoredGroupName' in peerExport.page[0], false);
  await social(b, (model) => model.setBlock(a, true));
  assert.equal(
    (await queue.get(host.token, { memberToken: other.memberToken })).metadata!.name,
    undefined,
  );
  assert.equal((await queue.get(host.token, await auth())).metadata!.name, 'Alice’s crew');
});

test('hidden rounds ask only the member whose own details are withheld to share', async (context) => {
  const { queue, host, other, a, b, auth, social } = await fixture(context);
  await social(b, (model) => model.setGhost('tonight', 'Europe/Oslo', 0));
  await social(b, (model) => model.setGhost('off', 'Europe/Oslo', 1));
  await queue.paymentRounds(host.token, { action: 'start' }, await auth());
  const waiting = await queue.get(host.token, {
    memberToken: host.memberToken,
    viewerPerson: a,
  });
  assert.equal(waiting.metadata.paymentsHidden, true);
  assert.equal(waiting.metadata.ownPaymentsHidden, false);
  const asked = await queue.get(host.token, {
    memberToken: other.memberToken,
    viewerPerson: b,
  });
  assert.equal(asked.metadata.paymentsHidden, false);
  assert.equal(asked.metadata.ownPaymentsHidden, true);
});

test('an authenticated person cannot read with or leave through another person’s membership', async (context) => {
  const { t, queue, host, a, b } = await fixture(context);
  await assert.rejects(
    queue.get(host.token, { memberToken: host.memberToken, viewerPerson: b }),
    /your own group identity/,
  );
  context.mock.method(
    authComponent,
    'getAuthUser',
    async (ctx: { auth: { getUserIdentity: () => Promise<{ subject: string } | null> } }) =>
      ({ _id: (await ctx.auth.getUserIdentity())!.subject }) as never,
  );
  const perform = makeFunctionReference<'mutation'>('groupPrivacy:perform');
  const leave = async (subject: string, personId: Id<'people'>) =>
    t.withIdentity({ subject }).mutation(perform, {
      token: host.token,
      memberToken: host.memberToken,
      method: 'deleteMembership',
      privacyRevision: (await t.run((ctx) => ctx.db.get(personId)))!.privacyRevision,
      timeZone: 'Europe/Oslo',
    });
  await assert.rejects(leave('group-bob', b), /your own group identity/);
  assert.equal(
    await t.run((ctx) => new SharedQueue(ctx).linkedPerson(host.token, host.memberToken)),
    a,
  );
  await leave('group-alice', a);
});

test('group preparations are bound to their creator and capped per person', async (context) => {
  const { t, a, b } = await fixture(context);
  const prepare = (personId: Id<'people'>) =>
    t.run((ctx) => new SharedQueue(ctx).prepareCreate(personId));
  const first = await prepare(a);
  for (let count = 1; count < 10; count++) await prepare(a);
  await assert.rejects(prepare(a), /Too many unfinished groups/);
  await prepare(b);
  await assert.rejects(
    t.run((ctx) => new SharedQueue(ctx).create('Thief', first, b)),
    /prepared by another identity/,
  );
  const created = await t.run((ctx) => new SharedQueue(ctx).create('Alice', first, a));
  assert.equal(created.token, first.token);
});

test('group snapshots read independent member policies concurrently and re-read privacy on the next request', async () => {
  const ids = ['alice', 'bob'] as Id<'people'>[];
  const links = ids.map((personId) => ({
    personId,
    memberId: personId,
    publication: { fields: {}, counts: {} },
  }));
  let release!: () => void;
  const gate = new Promise<void>((resolve) => {
    release = resolve;
  });
  const started: string[] = [];
  let hidden = false;
  const ctx = {
    db: {
      get: async (id: string) => {
        started.push(id);
        await gate;
        return { _id: id };
      },
      query: (table: string) => {
        const fields: Record<string, string> = {};
        const query = {
          withIndex: (_name: string, select: (index: unknown) => unknown) => {
            const index = {
              eq: (key: string, value: string) => {
                fields[key] = value;
                return index;
              },
            };
            select(index);
            return query;
          },
          take: async () => links,
          unique: async () =>
            table === 'socialPolicies' && fields.ownerId === 'bob' && hidden
              ? { ghost: 'indefinite' }
              : null,
        };
        return query;
      },
    },
  };
  const pending = groupPrivacyPolicy(ctx as any, 'group' as Id<'groups'>, 'alice');
  try {
    for (let turn = 0; turn < 4; turn++)
      await new Promise<void>((resolve) => setImmediate(resolve));
    assert.deepEqual(started.sort(), ids, 'A slow person read must not stall every other member');
  } finally {
    release();
  }
  const visible = await pending;
  assert.equal(visible.allowed('bob'), true);
  hidden = true;
  const fresh = await groupPrivacyPolicy(ctx as any, 'group' as Id<'groups'>, 'alice');
  assert.equal(
    fresh.allowed('bob'),
    false,
    'The next snapshot must observe a newly enabled Ghost mode',
  );
});
test('your own group evening names who you were with, as the group screen does, and nobody else sees them', async (context) => {
  const { t, queue, host, a, b, auth, social, seedVenue } = await fixture(context);
  await seedVenue('pub', 'The Pub');
  await t.run((ctx) => ctx.db.patch(a, { displayName: 'Alice' }));
  const choice = (await t.run(async (ctx) =>
    new SharedQueue(ctx).personGroupChoice(
      host.snapshot.metadata!.notificationGroupId!,
      (await ctx.db.get(a))!,
    ),
  ))!;
  for (const [index, venueId] of ['bar', 'pub'].entries()) {
    await social(a, (model) =>
      model.checkIn({
        operationId: `companion-visit-${index}`,
        venueId,
        occurredAt: Date.now(),
        timeZone: 'Europe/Oslo',
        privacyRevision: 0,
        audience: 'group',
        groupLinkId: choice.linkId,
        groupAudience: choice.members.map((row) => row.id),
      }),
    );
    context.mock.timers.tick(30 * 60_000);
  }
  const summaries = (id: Id<'people'>) =>
    t.run(async (ctx) => {
      const person = (await ctx.db.get(id))!;
      const queue = new SharedQueue(ctx);
      const friends = await new SocialModel(ctx, person).friends();
      return eveningSummaries(ctx, person, friends, Date.now(), (linkId, night) =>
        queue.eveningCompanions(linkId, person, night),
      );
    });
  const [own] = await summaries(a);
  assert.deepEqual(own.groupWith, ['Same name']);
  const companions = (id: Id<'people'>, night: number) =>
    t.run(async (ctx) =>
      new SharedQueue(ctx).eveningCompanions(choice.linkId, (await ctx.db.get(id))!, night),
    );
  assert.equal(await companions(b, own.nightStartsAt), null, 'only the link’s own person');
  assert.equal(
    await companions(a, own.nightStartsAt - 86_400_000),
    null,
    'another night’s evening names nobody',
  );
  assert.deepEqual(await summaries(b), [], 'group stops and names stay inside the group');

  // The morning after, once the group's evening has closed, the names remain.
  context.mock.timers.tick(24 * 3_600_000);
  const closed = await t.run(async (ctx) => {
    const link = (await ctx.db.get(choice.linkId))!;
    const group = (await ctx.db.get(link.groupId))!;
    await new SharedQueue(ctx).expireEvening(group._id, group.metadata.eveningRevision ?? 1);
    return (await ctx.db.get(link.groupId))!.metadata.eveningClosedAt;
  });
  assert.ok(closed, 'the group evening closed');
  const [after] = await summaries(a);
  assert.equal(after.live, false);
  assert.deepEqual(after.groupWith, ['Same name']);

  // A friend who sees the shared evening gets the stops, never the names.
  await t.run(async (ctx) => {
    const pair = socialPair(a, b),
      left = pair.split(':')[0] as Id<'people'>;
    await ctx.db.patch(b, { displayName: 'Bob' });
    await ctx.db.insert('friendships', {
      pair,
      left,
      right: left === a ? b : a,
      leftCutoff: 0,
      rightCutoff: 0,
      state: 'accepted',
      acceptedAt: 0,
      updatedAt: 0,
    });
    await shareEvening(ctx, (await ctx.db.get(a))!, after.nightStartsAt, true);
  });
  const [seen] = await summaries(b);
  assert.deepEqual(
    seen.stops.map((stop) => stop.venueName),
    ['The Bar', 'The Pub'],
  );
  assert.equal(seen.own, false);
  assert.equal(seen.groupWith, null);

  // A group the screen itself cannot read never breaks Activity.
  const groupId = await t.run(async (ctx) => (await ctx.db.get(choice.linkId))!.groupId);
  const extra = await t.run((ctx) =>
    Promise.all(
      Array.from({ length: 50 }, (_, index) =>
        ctx.db.insert('personGroupLinks', {
          groupId,
          memberId: `unreconciled-${index}`,
          personId: b,
          createdAt: Date.now(),
          publication: { fields: {}, counts: {} },
        }),
      ),
    ),
  );
  const [unreadable] = await summaries(a);
  assert.deepEqual(
    unreadable.stops.map((stop) => stop.venueName),
    ['The Bar', 'The Pub'],
  );
  assert.equal(unreadable.groupWith, null);
  await t.run(async (ctx) => {
    for (const id of extra) await ctx.db.delete(id);
  });

  // Once the group starts another evening, the earlier one names nobody.
  await queue.lifecycle(
    host.token,
    { action: 'start', eveningRevision: 1, operationId: 'companion-next-evening' },
    await auth(),
  );
  const [moved] = await summaries(a);
  assert.equal(moved.nightStartsAt, after.nightStartsAt);
  assert.equal(moved.groupWith, null);
});
