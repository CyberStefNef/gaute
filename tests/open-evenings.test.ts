import test, { type TestContext } from 'node:test';
import assert from 'node:assert/strict';
import { database } from './convex-fixture';
import { withEnv } from './test-env';
import { ensurePerson } from '../convex/personIdentity';
import { SharedQueue } from '../convex/model';
import { SocialModel } from '../convex/socialModel';
import { submitPersonReport } from '../convex/socialSafetyModel';
import {
  assertJoinAdmission,
  blockGuest,
  decideJoinRequest,
  eveningVisibility,
  expireOpenEvenings,
  friendsOpenEvenings,
  joinOpenEvening,
  OPEN_EVENING_LIMITS,
  publicOpenEvenings,
  reportEvidence,
  requestToJoin,
  setEveningVisibility,
  type Visibility,
} from '../convex/openEveningModel';
import type { Doc, Id } from '../convex/_generated/dataModel';

const DAY = 86_400_000;

async function fixture(context: TestContext) {
  context.mock.timers.enable({ apis: ['Date', 'setTimeout'], now: Date.UTC(2026, 10, 9, 20) });
  withEnv(context, {
    GAUTE_SHARING_PAUSED: undefined,
    GAUTE_RESTORE_MODE: undefined,
    GAUTE_PRIVATE_DATA_KEYS: JSON.stringify({
      active: 'test',
      keys: { test: Buffer.alloc(32, 7).toString('base64') },
    }),
  });
  const { t, queue } = database();
  const [host, friend, stranger, other] = await t.run(async (ctx) =>
    Promise.all(
      ['Alice', 'Bob', 'Carol', 'Dave'].map(async (name) => {
        const id = await ensurePerson(ctx, name);
        // Accounts older than the hosting requirement unless a test says otherwise.
        await ctx.db.patch(id, { displayName: name, createdAt: Date.now() - 30 * DAY });
        return id;
      }),
    ),
  );
  const social = <T>(id: Id<'people'>, fn: (model: SocialModel) => Promise<T>) =>
    t.run(async (ctx) => fn(new SocialModel(ctx, (await ctx.db.get(id))!)));
  const invite = await social(host, (m) => m.createFriendInvite());
  await social(friend, (m) => m.acceptFriendInvite(invite.inviteId, invite.token));
  const group = await queue.create('Alice');
  await t.run(async (ctx) =>
    new SharedQueue(ctx).linkPerson(group.token, group.memberToken, (await ctx.db.get(host))!),
  );
  const as = <T>(id: Id<'people'>, fn: (ctx: any, person: Doc<'people'>) => Promise<T>) =>
    t.run(async (ctx) => fn(ctx, (await ctx.db.get(id))!));
  const open = (visibility: Visibility, person = host) =>
    as(person, (ctx, p) =>
      setEveningVisibility(ctx, p, {
        token: group.token,
        memberToken: group.memberToken,
        visibility,
        city: 'oslo',
      }),
    );
  const nearby = (person: Id<'people'>) =>
    as(person, (ctx, p) => publicOpenEvenings(ctx, p, 'oslo'));
  const friends = (person: Id<'people'>) => as(person, (ctx, p) => friendsOpenEvenings(ctx, p));
  // Joins the group as a person, through the same admission the app uses.
  const joinGroup = async (person: Id<'people'>) => {
    await as(person, (ctx, p) => assertJoinAdmission(ctx, group.token, p));
    const member = await queue.member(group.token, { name: 'Guest' });
    await t.run(async (ctx) =>
      new SharedQueue(ctx).linkPerson(group.token, member.memberToken, (await ctx.db.get(person))!),
    );
    return member;
  };
  return {
    t,
    queue,
    group,
    host,
    friend,
    stranger,
    other,
    social,
    as,
    open,
    nearby,
    friends,
    joinGroup,
  };
}

test('only invited is the default; friends see a friends-only evening and join directly', async (context) => {
  const h = await fixture(context);
  const status = await h.as(h.host, (ctx, p) =>
    eveningVisibility(ctx, p, h.group.token, h.group.memberToken),
  );
  assert.deepEqual(status, { admin: true, visibility: 'closed', mayHostPublicly: true });
  assert.deepEqual(await h.friends(h.friend), []);

  await h.open('friends');
  const [evening] = await h.friends(h.friend);
  assert.equal(evening.hostName, 'Alice');
  assert.equal(evening.going, 1);
  assert.equal(evening.joined, false);
  assert.deepEqual(await h.nearby(h.stranger), [], 'strangers never see a friends evening');
  assert.ok(!JSON.stringify(evening).includes(h.group.token));
  const stored = await h.t.run((ctx) => ctx.db.get(evening.id));
  assert.ok(!JSON.stringify(stored).includes(h.group.token), 'the capability is sealed at rest');

  assert.deepEqual(await h.as(h.friend, (ctx, p) => joinOpenEvening(ctx, p, evening.id)), {
    token: h.group.token,
  });
  await assert.rejects(
    h.as(h.stranger, (ctx, p) => joinOpenEvening(ctx, p, evening.id)),
    /unavailable/,
  );
  await h.open('closed');
  assert.deepEqual(await h.friends(h.friend), []);
});

test('a stranger sees only coarse details and joins once after the host approves', async (context) => {
  const h = await fixture(context);
  await h.open('public');
  const [evening] = await h.nearby(h.stranger);
  assert.deepEqual(Object.keys(evening).sort(), [
    'city',
    'full',
    'going',
    'id',
    'nextStop',
    'openedAt',
    'request',
    'visibility',
  ]);
  assert.doesNotMatch(JSON.stringify(evening), /Alice/);
  await assert.rejects(
    h.as(h.stranger, (ctx, p) => joinOpenEvening(ctx, p, evening.id)),
    /unavailable/,
    'no capability before approval',
  );

  const requestId = await h.as(h.stranger, (ctx, p) => requestToJoin(ctx, p, evening.id));
  assert.equal(await h.as(h.stranger, (ctx, p) => requestToJoin(ctx, p, evening.id)), requestId);
  const joinItems = <T extends { kind: string }>(rows: T[]) =>
    rows.filter((row) => row.kind.startsWith('join-'));
  const hostInbox = joinItems(await h.social(h.host, (m) => m.inbox()));
  assert.deepEqual(
    hostInbox.map((row) => [row.kind, row.displayName]),
    [['join-request', 'Carol']],
  );
  await assert.rejects(
    h.as(h.other, (ctx, p) => decideJoinRequest(ctx, p, requestId, true)),
    /unavailable/,
    'only the host decides',
  );
  await h.as(h.host, (ctx, p) => decideJoinRequest(ctx, p, requestId, true));
  assert.deepEqual(
    (await h.social(h.stranger, (m) => m.inbox())).map((row) => [row.kind, row.displayName]),
    [['join-approved', 'Alice']],
  );
  assert.equal(
    joinItems(await h.social(h.host, (m) => m.inbox())).length,
    0,
    'answered requests leave',
  );
  assert.deepEqual(await h.as(h.stranger, (ctx, p) => joinOpenEvening(ctx, p, evening.id)), {
    token: h.group.token,
  });
  assert.deepEqual(
    await h.as(h.stranger, (ctx, p) => joinOpenEvening(ctx, p, evening.id)),
    { token: h.group.token },
    'a claim whose join did not complete can be retried',
  );
  await h.joinGroup(h.stranger);
  await assert.rejects(
    h.as(h.stranger, (ctx, p) => joinOpenEvening(ctx, p, evening.id)),
    /unavailable/,
    'an approval admits one membership',
  );
});

test('Block in Group keeps a guest out of the group and the host’s later evenings', async (context) => {
  const h = await fixture(context);
  await h.open('public');
  const [evening] = await h.nearby(h.stranger);
  const requestId = await h.as(h.stranger, (ctx, p) => requestToJoin(ctx, p, evening.id));
  await h.as(h.host, (ctx, p) => decideJoinRequest(ctx, p, requestId, true));
  await h.as(h.stranger, (ctx, p) => joinOpenEvening(ctx, p, evening.id));
  const guest = await h.joinGroup(h.stranger);
  assert.deepEqual(
    await h.as(h.host, (ctx, p) =>
      blockGuest(ctx, p, {
        token: h.group.token,
        memberToken: h.group.memberToken,
        memberId: guest.memberId,
      }),
    ),
    { blocked: true },
  );
  await h.queue.safety(
    h.group.token,
    { action: 'remove-member', memberId: guest.memberId },
    { memberToken: h.group.memberToken },
  );
  await assert.rejects(h.joinGroup(h.stranger), /unavailable/, 'the link no longer admits them');
  assert.deepEqual(await h.nearby(h.stranger), [], 'nor do they see the host’s evenings');
  await assert.rejects(
    h.as(h.friend, (ctx, p) =>
      blockGuest(ctx, p, { token: h.group.token, memberToken: guest.memberToken, memberId: '' }),
    ),
  );
});

test('the member cap holds at the actual join and counts approved requesters', async (context) => {
  const h = await fixture(context);
  await h.open('public');
  const [evening] = await h.nearby(h.stranger);
  const guests = await h.t.run(async (ctx) => {
    const ids = [];
    for (let i = 0; i < OPEN_EVENING_LIMITS.publicMembers; i++) {
      const id = await ensurePerson(ctx, 'cap-' + i);
      await ctx.db.patch(id, { displayName: 'Guest ' + i });
      ids.push(id);
    }
    return ids;
  });
  const requests: Id<'joinRequests'>[] = [];
  for (const id of guests)
    requests.push(await h.as(id, (ctx, p) => requestToJoin(ctx, p, evening.id)));
  // The host is one member: eleven approvals fill the evening.
  for (const id of requests.slice(0, OPEN_EVENING_LIMITS.publicMembers - 1))
    await h.as(h.host, (ctx, p) => decideJoinRequest(ctx, p, id, true));
  await assert.rejects(
    h.as(h.host, (ctx, p) => decideJoinRequest(ctx, p, requests.at(-1)!, true)),
    /full/,
    'approvals not yet joined count toward the cap',
  );
  for (let i = 0; i < OPEN_EVENING_LIMITS.publicMembers - 1; i++) await h.joinGroup(guests[i]);
  await assert.rejects(h.joinGroup(h.other), /full/, 'a forwarded link cannot exceed the cap');
});

test('an evening whose host left tonight or handed over admin is no longer open', async (context) => {
  const h = await fixture(context);
  const member = await h.joinGroup(h.friend);
  await h.open('friends');
  assert.equal((await h.friends(h.friend)).length, 1);
  const snapshot = await h.queue.get(h.group.token, { memberToken: h.group.memberToken });
  await h.queue.lifecycle(
    h.group.token,
    {
      action: 'leave',
      eveningRevision: snapshot.metadata.eveningRevision ?? 1,
      nextAdminMemberId: member.memberId,
    },
    { memberToken: h.group.memberToken },
  );
  assert.deepEqual(await h.friends(h.friend), []);
  assert.deepEqual(
    await h.as(h.friend, (ctx, p) => eveningVisibility(ctx, p, h.group.token, member.memberToken)),
    { admin: true, visibility: 'closed', mayHostPublicly: true },
  );
});

test('a declined request says only that it was not accepted', async (context) => {
  const h = await fixture(context);
  await h.open('public');
  const [evening] = await h.nearby(h.stranger);
  const requestId = await h.as(h.stranger, (ctx, p) => requestToJoin(ctx, p, evening.id));
  await h.as(h.host, (ctx, p) => decideJoinRequest(ctx, p, requestId, false));
  const [answer] = await h.social(h.stranger, (m) => m.inbox());
  assert.equal(answer.kind, 'join-declined');
  assert.equal(answer.displayName, '', 'the host stays anonymous');
  assert.notEqual(answer.actorId, h.host);
  await assert.rejects(
    h.as(h.stranger, (ctx, p) => requestToJoin(ctx, p, evening.id)),
    /not accepted/,
  );
});

test('hosting publicly needs an older or linked account, and Ghost mode, blocks and the pause hide it', async (context) => {
  const h = await fixture(context);
  await h.t.run((ctx) => ctx.db.patch(h.host, { createdAt: Date.now() - DAY }));
  await assert.rejects(h.open('public'), /a week old/);
  await h.open('friends');
  await h.t.run((ctx) => ctx.db.patch(h.host, { createdAt: Date.now() - 30 * DAY }));
  await h.open('public');
  assert.equal((await h.nearby(h.stranger)).length, 1);

  await h.social(h.stranger, (m) => m.setBlock(h.host, true));
  assert.deepEqual(await h.nearby(h.stranger), []);

  assert.equal((await h.nearby(h.other)).length, 1);
  await h.social(h.host, (m) =>
    m.restrictGhost({
      operationId: crypto.randomUUID(),
      mode: 'tonight',
      occurredAt: Date.now(),
      timeZone: 'Europe/Oslo',
    }),
  );
  assert.deepEqual(await h.nearby(h.other), []);
  assert.deepEqual(await h.friends(h.friend), []);
});

test('the sharing pause hides discovery and the morning removes evenings and requests', async (context) => {
  const h = await fixture(context);
  await h.open('public');
  const [evening] = await h.nearby(h.other);
  await h.as(h.other, (ctx, p) => requestToJoin(ctx, p, evening.id));
  process.env.GAUTE_SHARING_PAUSED = '1';
  assert.deepEqual(await h.nearby(h.other), []);
  delete process.env.GAUTE_SHARING_PAUSED;
  context.mock.timers.tick(DAY);
  await h.t.run((ctx) => expireOpenEvenings(ctx));
  assert.equal((await h.t.run((ctx) => ctx.db.query('openEvenings').collect())).length, 0);
  assert.equal((await h.t.run((ctx) => ctx.db.query('joinRequests').collect())).length, 0);
});

test('request caps limit pending requests per evening and per requester', async (context) => {
  const h = await fixture(context);
  assert.equal(OPEN_EVENING_LIMITS.publicMembers, 12);
  await h.open('public');
  const [evening] = await h.nearby(h.stranger);
  const requesters = await h.t.run(async (ctx) => {
    const ids = [];
    for (let i = 0; i < OPEN_EVENING_LIMITS.pendingPerEvening; i++) {
      const id = await ensurePerson(ctx, 'guest-' + i);
      await ctx.db.patch(id, { displayName: 'Guest ' + i });
      ids.push(id);
    }
    return ids;
  });
  for (const id of requesters) await h.as(id, (ctx, p) => requestToJoin(ctx, p, evening.id));
  await assert.rejects(
    h.as(h.stranger, (ctx, p) => requestToJoin(ctx, p, evening.id)),
    /too many requests/,
  );
});

test('only the admin chooses who can join', async (context) => {
  const h = await fixture(context);
  await assert.rejects(h.open('friends', h.friend), /ownership/);
});

test('a report on a public evening keeps what the reporter saw as evidence', async (context) => {
  const h = await fixture(context);
  await h.open('public');
  const [evening] = await h.nearby(h.stranger);
  await h.as(h.stranger, async (ctx, p) => {
    const row = (await ctx.db.get(evening.id))!;
    await submitPersonReport(ctx, p, {
      operationId: 'report-1',
      targetId: row.hostId,
      reason: 'abuse',
      details: '',
      publicEvening: await reportEvidence(ctx, row),
    });
  });
  const [report] = await h.t.run((ctx) => ctx.db.query('personReports').collect());
  assert.deepEqual(report.eventEvidence, { title: 'Open evening in oslo', note: '' });
  assert.equal(report.nameEvidence, undefined, 'a stranger never captures the host’s name');
});
