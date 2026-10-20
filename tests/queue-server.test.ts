import { test } from 'node:test';
import assert from 'node:assert/strict';
import { database } from './convex-fixture';
const item = {
  id: 'beer',
  venueId: 'bar',
  venue: 'Bar',
  beer: 'Pils',
  price: 59,
  ml: 500,
  done: false,
  note: '',
  condition: 'Regular menu price',
  source: 'https://example.org',
  addedAt: '2026-10-16',
  rank: 0,
};
test('Convex transactions merges racing fields, retries idempotently and never resurrects a tombstone', async () => {
  const { queue, close, stored } = database();
  try {
    const c = await queue.create('Gaute');
    await queue.apply(c.token, [{ id: 'add', itemId: item.id, type: 'add', item }], {
      memberToken: c.memberToken,
    });
    await Promise.all([
      queue.apply(
        c.token,
        [{ id: 'note', itemId: item.id, type: 'patch', patch: { note: 'Outside' } }],
        { memberToken: c.memberToken },
      ),
      queue.apply(
        c.token,
        [{ id: 'done', itemId: item.id, type: 'patch', patch: { done: true } }],
        { memberToken: c.memberToken },
      ),
    ]);
    const merged = await queue.get(c.token);
    assert.equal(merged.items[0].note, 'Outside');
    assert.equal(merged.items[0].done, true);
    const retry = await queue.apply(
      c.token,
      [{ id: 'note', itemId: item.id, type: 'patch', patch: { note: 'Outside' } }],
      { memberToken: c.memberToken },
    );
    assert.equal(retry.revision, merged.revision);
    await queue.apply(c.token, [{ id: 'remove', itemId: item.id, type: 'remove' }], {
      memberToken: c.memberToken,
    });
    const stale = await queue.apply(
      c.token,
      [
        { id: 'late', itemId: item.id, type: 'patch', patch: { note: 'late' } },
        { id: 'retry-add', itemId: item.id, type: 'add', item },
      ],
      { memberToken: c.memberToken },
    );
    assert.equal(stale.items[0].deleted, true);
    assert.equal(JSON.stringify(await stored()).includes(c.token), false);
  } finally {
    close();
  }
});
test('private ratings remain redacted until everyone votes, including from the creator', async () => {
  const { queue, close } = database();
  try {
    const c = await queue.create('Gaute'),
      host = { memberToken: c.memberToken, adminToken: c.adminToken };
    assert.equal(c.snapshot.metadata.members[0].name, 'Gaute');
    const friend = await queue.member(c.token, { name: 'Friend', installationId: 'public-id' });
    const s = await queue.ratings(
      c.token,
      { action: 'start', venueId: 'bar', venueName: 'Bar' },
      host,
    );
    const round = s.metadata.rounds[0];
    const vote = await queue.ratings(
      c.token,
      { action: 'vote', roundId: round.id, score: 4 },
      host,
    );
    assert.equal(vote.metadata.rounds[0].myScore, 4);
    assert.equal('ratings' in vote.metadata.rounds[0], false);
    assert.equal('ratings' in (await queue.get(c.token, host)).metadata.rounds[0], false);
    const stranger = await queue.member(c.token, {
      name: 'Late guest',
      installationId: 'public-id',
    });
    assert.notEqual(stranger.memberId, friend.memberId);
    assert.equal((await queue.get(c.token)).metadata.rounds[0].eligibleMemberIds.length, 2);
    await assert.rejects(() =>
      queue.ratings(
        c.token,
        { action: 'vote', roundId: round.id, score: 5 },
        { memberToken: stranger.memberToken },
      ),
    );
    const revealed = await queue.ratings(
      c.token,
      { action: 'vote', roundId: round.id, score: 2 },
      { memberToken: friend.memberToken },
    );
    assert.equal(revealed.metadata.rounds[0].status, 'revealed');
    assert.deepEqual(revealed.metadata.rounds[0].ratings?.map((x) => x.score).sort(), [2, 4]);
    assert.equal(JSON.stringify(revealed).includes('tokenHash'), false);
  } finally {
    close();
  }
});
test('only creator can force reveal; public member IDs cannot authenticate; malformed saved routes reject', async () => {
  const { queue, close } = database();
  try {
    const c = await queue.create(),
      member = await queue.member(c.token, { name: 'Friend' }),
      s = await queue.ratings(
        c.token,
        { action: 'start', venueId: 'bar', venueName: 'Bar' },
        { adminToken: c.adminToken },
      ),
      id = s.metadata.rounds[0].id;
    await assert.rejects(() =>
      queue.ratings(
        c.token,
        { action: 'reveal', roundId: id },
        { memberToken: member.memberToken },
      ),
    );
    await assert.rejects(() =>
      queue.member(
        c.token,
        { name: 'Hijack', installationId: c.memberId },
        { memberToken: c.memberId },
      ),
    );
    const shown = await queue.ratings(
      c.token,
      { action: 'reveal', roundId: id },
      { adminToken: c.adminToken },
    );
    assert.equal(shown.metadata.rounds[0].status, 'revealed');
    await assert.rejects(() =>
      queue.routes(
        c.token,
        { action: 'save', id: 'route', name: 'Bad', plan: {} },
        { memberToken: c.memberToken },
      ),
    );
    assert.equal((await queue.get(c.token)).metadata.routes.length, 0);
  } finally {
    close();
  }
});

test('view invites expose no editor credentials or private score and reject every mutation before payload or role checks', async () => {
  const { queue, close, stored } = database();
  try {
    const c = await queue.create('Host'),
      auth = { memberToken: c.memberToken, adminToken: c.adminToken };
    const friend = await queue.member(c.token, { name: 'Friend' });
    await assert.rejects(() => queue.viewShare(c.token), { status: 403 });
    const shared = await queue.viewShare(c.token, auth);
    assert.deepEqual(Object.keys(shared), ['viewToken']);
    assert.match(shared.viewToken, /^view\.[a-f0-9]{64}\.[A-Za-z0-9_-]{43}$/);
    const round = (
      await queue.ratings(c.token, { action: 'start', venueId: 'bar', venueName: 'Bar' }, auth)
    ).metadata.rounds[0];
    await queue.ratings(c.token, { action: 'vote', roundId: round.id, score: 4 }, auth);
    const view = await queue.get(shared.viewToken, auth);
    assert.equal(view.access, 'view');
    assert.equal((await queue.get(c.token, auth)).access, 'edit');
    assert.equal(view.metadata.rounds[0].myScore, undefined);
    assert.equal(view.metadata.rounds[0].ratings, undefined);
    for (const fn of [
      () => queue.apply(shared.viewToken, null, auth),
      () => queue.member(shared.viewToken, { name: '' }, auth),
      () => queue.ratings(shared.viewToken, null, auth),
      () => queue.routes(shared.viewToken, null, auth),
      () => queue.presence(shared.viewToken, null, auth),
      () => queue.viewShare(shared.viewToken, auth),
    ])
      await assert.rejects(fn, { status: 403 });
    const serialized = JSON.stringify(view);
    for (const secret of [
      c.token,
      c.memberToken,
      c.adminToken,
      shared.viewToken,
      'viewTokenHash',
      'tokenHash',
      'admin_hash',
    ])
      assert.equal(serialized.includes(secret), false);
    const serializedStored = JSON.stringify(await stored());
    assert.equal(serializedStored.includes(shared.viewToken), false);
    assert.equal(serializedStored.includes(c.token), false);
    const other = await queue.create();
    const forged = shared.viewToken.replace(
      await queue.resolveId(c.token),
      await queue.resolveId(other.token),
    );
    await assert.rejects(() => queue.get(forged), { status: 403 });
    const revision = (await queue.get(c.token)).revision;
    const next = await queue.viewShare(c.token, { memberToken: friend.memberToken });
    assert.equal(next.viewToken, shared.viewToken);
    assert.equal((await queue.get(c.token)).revision, revision);
    assert.equal((await queue.get(shared.viewToken)).access, 'view');
    const repeated = await queue.viewShare(c.token, auth);
    assert.equal(repeated.viewToken, shared.viewToken);
    assert.equal((await queue.get(c.token)).revision, revision);
  } finally {
    close();
  }
});

test('current bar requires membership and a live queue venue, derives its name, clears and does not start ratings', async () => {
  const { queue, close } = database();
  try {
    const c = await queue.create(),
      auth = { memberToken: c.memberToken, adminToken: c.adminToken };
    await queue.apply(c.token, [{ id: 'add-current', itemId: item.id, type: 'add', item }], {
      memberToken: c.memberToken,
    });
    await assert.rejects(() => queue.presence(c.token, { venueId: 'bar' }), { status: 403 });
    for (const venueId of ['missing', '', undefined])
      await assert.rejects(() => queue.presence(c.token, { venueId }, auth), { status: 400 });
    const current = await queue.presence(
      c.token,
      { venueId: 'bar', venueName: 'Forged name' },
      auth,
    );
    assert.equal(current.metadata.currentVenueId, 'bar');
    assert.equal(current.metadata.currentVenueName, 'Bar');
    assert.equal(current.metadata.rounds.length, 0);
    const shared = await queue.viewShare(c.token, auth);
    assert.equal((await queue.get(shared.viewToken)).metadata.currentVenueName, 'Bar');
    const cleared = await queue.presence(c.token, { venueId: null }, auth);
    assert.equal(cleared.metadata.currentVenueId, undefined);
    assert.equal(cleared.metadata.currentVenueName, undefined);
    assert.equal(cleared.metadata.rounds.length, 0);
    await queue.presence(c.token, { venueId: 'bar' }, auth);
    const rating = await queue.ratings(
      c.token,
      { action: 'start', venueId: 'other-bar', venueName: 'Retrospective bar' },
      auth,
    );
    assert.equal(rating.metadata.currentVenueId, 'bar');
    assert.equal(rating.metadata.currentVenueName, 'Bar');
    assert.equal(rating.metadata.rounds[0].venueId, 'other-bar');
    await queue.apply(c.token, [{ id: 'remove-current', itemId: item.id, type: 'remove' }], {
      memberToken: c.memberToken,
    });
    await assert.rejects(() => queue.presence(c.token, { venueId: 'bar' }, auth), { status: 400 });
  } finally {
    close();
  }
});

test('empty groups can meet and check in at a catalogue venue without adding a beer', async () => {
  const { queue, close, seedVenue } = database();
  await seedVenue('catalogue-only', 'Canonical venue name');
  try {
    const c = await queue.create('Host'),
      auth = { memberToken: c.memberToken };
    const meeting = await queue.presence(
      c.token,
      { venueId: 'catalogue-only', venueName: 'Forged name' },
      auth,
    );
    assert.equal(meeting.items.length, 0);
    assert.equal(meeting.metadata.currentVenueName, 'Canonical venue name');
    const checkIn = await queue.presence(
      c.token,
      { venueId: 'catalogue-only', scope: 'member' },
      auth,
    );
    assert.equal(checkIn.metadata.members[0].checkedInVenueName, 'Canonical venue name');
    assert.equal(checkIn.items.length, 0);
    await assert.rejects(() => queue.presence(c.token, { venueId: 'unknown' }, auth), {
      status: 400,
    });
    await assert.rejects(() => queue.presence(c.token, { venueId: 'catalogue-only' }), {
      status: 403,
    });
    const viewer = await queue.viewShare(c.token, auth);
    await assert.rejects(
      () => queue.presence(viewer.viewToken, { venueId: 'catalogue-only' }, auth),
      { status: 403 },
    );
  } finally {
    close();
  }
});

test('beer counters authenticate each person, merge concurrently and deduplicate retries', async () => {
  const { queue, close } = database();
  try {
    const host = await queue.create('Host'),
      friend = await queue.member(host.token, { name: 'Friend' });
    const bar = { ...item, kind: 'bar', beer: '', price: 0, ml: 0 };
    await queue.apply(host.token, [{ id: 'bar', type: 'add', itemId: bar.id, item: bar }], {
      memberToken: host.memberToken,
    });
    const mine = { id: 'mine', type: 'drink', itemId: bar.id, memberId: host.memberId, delta: 1 };
    const theirs = {
      id: 'theirs',
      type: 'drink',
      itemId: bar.id,
      memberId: friend.memberId,
      delta: 1,
    };
    await Promise.all([
      queue.apply(host.token, [mine], { memberToken: host.memberToken }),
      queue.apply(host.token, [theirs], { memberToken: friend.memberToken }),
    ]);
    const before = await queue.get(host.token);
    const retry = await queue.apply(host.token, [mine], { memberToken: host.memberToken });
    assert.equal(retry.revision, before.revision);
    assert.deepEqual(retry.items[0].beerCounts, { [host.memberId]: 1, [friend.memberId]: 1 });
    await assert.rejects(
      () =>
        queue.apply(host.token, [{ ...theirs, id: 'forged' }], { memberToken: host.memberToken }),
      /own beer count/,
    );
    await assert.rejects(
      () => queue.apply(host.token, [{ ...mine, id: 'public-id' }], { memberToken: host.memberId }),
      /membership is unavailable/,
    );
    const view = await queue.viewShare(host.token, { memberToken: host.memberToken });
    await assert.rejects(
      () =>
        queue.apply(view.viewToken, [{ ...mine, id: 'viewer' }], { memberToken: host.memberToken }),
      /view-only/,
    );
    assert.deepEqual(
      (await queue.get(view.viewToken)).items[0].beerCounts,
      retry.items[0].beerCounts,
    );
    await assert.rejects(
      () =>
        queue.apply(host.token, [{ ...mine, id: 'bad-delta', delta: 100 }], {
          memberToken: host.memberToken,
        }),
      /Invalid queue changes/,
    );
    await assert.rejects(
      () =>
        queue.apply(
          host.token,
          [
            {
              id: 'spoof-add',
              type: 'add',
              itemId: 'spoof',
              item: { ...bar, id: 'spoof', beerCounts: { [friend.memberId]: 99 } },
            },
          ],
          { memberToken: host.memberToken },
        ),
      /own beer counts/,
    );
  } finally {
    close();
  }
});

test('counter corrections stay bounded and deleted bars ignore late offline increments', async () => {
  const { queue, close } = database();
  try {
    const host = await queue.create(),
      auth = { memberToken: host.memberToken };
    await queue.apply(
      host.token,
      [
        {
          id: 'bar',
          type: 'add',
          itemId: item.id,
          item: { ...item, beerCounts: { [host.memberId]: 999 } },
        },
      ],
      auth,
    );
    const change = (id: string, delta: number) => ({
      id,
      type: 'drink',
      itemId: item.id,
      memberId: host.memberId,
      delta,
    });
    assert.equal(
      (await queue.apply(host.token, [change('cap', 1)], auth)).items[0].beerCounts?.[
        host.memberId
      ],
      999,
    );
    assert.equal(
      (await queue.apply(host.token, [change('correct', -1)], auth)).items[0].beerCounts?.[
        host.memberId
      ],
      998,
    );
    await queue.apply(host.token, [{ id: 'remove', itemId: item.id, type: 'remove' }], auth);
    const late = await queue.apply(host.token, [change('late', 1)], auth);
    assert.equal(late.items[0].deleted, true);
    assert.equal(late.items[0].beerCounts?.[host.memberId], 998);
  } finally {
    close();
  }
});

test('round payments share one repeating order, enforce membership and deduplicate concurrent payments', async () => {
  const { queue, close } = database();
  try {
    const host = await queue.create('Host'),
      auth = { memberToken: host.memberToken };
    await assert.rejects(() => queue.paymentRounds(host.token, { action: 'start' }, auth), {
      status: 400,
    });
    const friend = await queue.member(host.token, { name: 'Friend' });
    await queue.member(host.token, { name: 'Third' });
    await assert.rejects(() => queue.paymentRounds(host.token, { action: 'start' }), {
      status: 403,
    });
    const start = await queue.paymentRounds(host.token, { action: 'start' }, auth),
      order = start.metadata!.paymentRounds!.order;
    assert.equal(order.length, 3);
    assert.equal(new Set(order).size, 3);
    const again = await queue.paymentRounds(host.token, { action: 'start' }, auth);
    assert.deepEqual(again.metadata!.paymentRounds!.order, order);
    assert.equal(again.revision, start.revision);
    for (let i = 0; i < 6; i++) {
      const next = await queue.paymentRounds(
        host.token,
        { action: 'paid', id: 'round-' + i, expectedVersion: i },
        auth,
      );
      assert.deepEqual(next.metadata!.paymentRounds!.order, order);
      assert.equal(
        next.metadata!.paymentRounds!.order[next.metadata!.paymentRounds!.nextIndex],
        order[(i + 1) % 3],
      );
    }
    const duplicate = await queue.paymentRounds(
      host.token,
      { action: 'paid', id: 'round-5', expectedVersion: 5 },
      auth,
    );
    assert.deepEqual(Object.values(duplicate.metadata!.paymentRounds!.counts), [2, 2, 2]);
    const concurrent = await Promise.allSettled([
      queue.paymentRounds(
        host.token,
        { action: 'paid', id: 'same-turn-a', expectedVersion: 6 },
        auth,
      ),
      queue.paymentRounds(
        host.token,
        { action: 'paid', id: 'same-turn-b', expectedVersion: 6 },
        { memberToken: friend.memberToken },
      ),
    ]);
    assert.equal(concurrent.filter((x) => x.status === 'fulfilled').length, 1);
    const current = (await queue.get(host.token, auth)).metadata!.paymentRounds!;
    const undone = await queue.paymentRounds(
      host.token,
      { action: 'undo', id: current.lastPayment!.id, expectedVersion: current.version },
      auth,
    );
    assert.equal(undone.metadata!.paymentRounds!.nextIndex, 0);
    const later = await queue.member(host.token, { name: 'Later' });
    assert.deepEqual(later.snapshot.metadata!.paymentRounds!.order, [...order, later.memberId]);
    const view = await queue.viewShare(host.token, auth);
    assert.deepEqual((await queue.get(view.viewToken)).metadata!.paymentRounds!.order, [
      ...order,
      later.memberId,
    ]);
    await assert.rejects(
      () =>
        queue.paymentRounds(
          view.viewToken,
          { action: 'paid', id: 'viewer', expectedVersion: 8 },
          auth,
        ),
      { status: 403 },
    );
  } finally {
    close();
  }
});

test('on-my-way status shares a destination and server-based ETA, then check-in confirms arrival', async () => {
  const { queue, close, seedVenue } = database();
  await seedVenue('old', 'Old pub');
  await seedVenue('next', 'Next pub');
  try {
    const host = await queue.create('Host'),
      friend = await queue.member(host.token, { name: 'Friend' }),
      auth = { memberToken: host.memberToken };
    await queue.presence(host.token, { scope: 'member', venueId: 'old' }, auth);
    await queue.presence(host.token, { venueId: 'old' }, auth);
    const before = Date.now();
    const traveling = await queue.presence(
      host.token,
      {
        scope: 'travel',
        venueId: 'next',
        etaMinutes: 15,
        memberId: friend.memberId,
        venueName: 'Forged',
      },
      auth,
    );
    const me = traveling.metadata.members.find((m) => m.id === host.memberId)!;
    assert.equal(me.travel?.venueName, 'Next pub');
    assert.ok(Date.parse(me.travel!.arrivesAt) >= before + 15 * 60000);
    assert.ok(Date.parse(me.travel!.arrivesAt) <= Date.now() + 15 * 60000);
    assert.equal(me.checkedInVenueId, undefined);
    assert.equal(traveling.metadata.currentVenueId, 'old');
    assert.equal(
      traveling.metadata.members.find((m) => m.id === friend.memberId)?.travel,
      undefined,
    );
    const view = await queue.viewShare(host.token, auth);
    assert.deepEqual(
      (await queue.get(view.viewToken)).metadata.members.find((m) => m.id === host.memberId)
        ?.travel,
      me.travel,
    );
    const changed = await queue.presence(
      host.token,
      { scope: 'travel', venueId: 'next', etaMinutes: 30 },
      auth,
    );
    assert.equal(
      changed.metadata.members.find((m) => m.id === host.memberId)?.travel?.startedAt,
      me.travel?.startedAt,
    );
    assert.ok(
      Date.parse(changed.metadata.members.find((m) => m.id === host.memberId)!.travel!.arrivesAt) >
        Date.parse(me.travel!.arrivesAt),
    );
    const arrived = await queue.presence(host.token, { scope: 'member', venueId: 'next' }, auth);
    const here = arrived.metadata.members.find((m) => m.id === host.memberId)!;
    assert.equal(here.travel, undefined);
    assert.equal(here.checkedInVenueId, 'next');
    assert.equal(arrived.metadata.currentVenueId, 'old');
    await queue.presence(host.token, { scope: 'travel', venueId: 'next', etaMinutes: 10 }, auth);
    const cancelled = await queue.presence(host.token, { scope: 'travel', venueId: null }, auth);
    assert.equal(cancelled.metadata.members.find((m) => m.id === host.memberId)?.travel, undefined);
    assert.equal(
      cancelled.metadata.members.find((m) => m.id === host.memberId)?.checkedInVenueId,
      undefined,
    );
  } finally {
    close();
  }
});

test('on-my-way status requires membership, a real pub, and a bounded whole-minute ETA', async () => {
  const { queue, close, seedVenue } = database();
  await seedVenue('pub', 'Pub');
  try {
    const host = await queue.create('Host'),
      auth = { memberToken: host.memberToken };
    for (const etaMinutes of [undefined, 0, -1, 241, 1.5, '15', null, NaN, Infinity])
      await assert.rejects(
        () => queue.presence(host.token, { scope: 'travel', venueId: 'pub', etaMinutes }, auth),
        { status: 400 },
      );
    await assert.rejects(
      () =>
        queue.presence(host.token, { scope: 'travel', venueId: 'unknown', etaMinutes: 15 }, auth),
      { status: 400 },
    );
    await assert.rejects(
      () => queue.presence(host.token, { scope: 'travel', venueId: 'pub', etaMinutes: 15 }),
      { status: 403 },
    );
    const view = await queue.viewShare(host.token, auth);
    await assert.rejects(
      () =>
        queue.presence(view.viewToken, { scope: 'travel', venueId: 'pub', etaMinutes: 15 }, auth),
      { status: 403 },
    );
    assert.equal((await queue.get(host.token, auth)).metadata.members[0].travel, undefined);
  } finally {
    close();
  }
});

test('passing an ETA never marks someone as checked in automatically', async () => {
  const { queue, t, seedVenue } = database();
  await seedVenue('pub', 'Pub');
  const host = await queue.create('Host'),
    auth = { memberToken: host.memberToken };
  await queue.presence(host.token, { scope: 'travel', venueId: 'pub', etaMinutes: 1 }, auth);
  await t.run(async (ctx) => {
    const [member] = await ctx.db.query('members').collect();
    await ctx.db.patch(member._id, {
      value: {
        ...member.value,
        travel: { ...member.value.travel, arrivesAt: new Date(Date.now() - 120000).toISOString() },
      },
    });
  });
  const member = (await queue.get(host.token, auth)).metadata.members[0];
  assert.ok(Date.parse(member.travel!.arrivesAt) < Date.now());
  assert.equal(member.checkedInVenueId, undefined);
  assert.equal(member.travel?.venueId, 'pub');
});

test('one group journey moves from pub to pub and archives the previous stop atomically', async () => {
  const { queue, close } = database();
  try {
    const host = await queue.create('Journey host'),
      auth = { memberToken: host.memberToken };
    const friend = await queue.member(host.token, { name: 'Journey friend' });
    const items = [
      { ...item, id: 'a', venueId: 'a', venue: 'First pub', beerCounts: { [host.memberId]: 3 } },
      { ...item, id: 'b', venueId: 'b', venue: 'Next pub' },
      { ...item, id: 'c', venueId: 'c', venue: 'Later pub' },
    ];
    await queue.apply(
      host.token,
      items.map((i) => ({ id: 'add-' + i.id, itemId: i.id, type: 'add', item: i })),
      auth,
    );
    await queue.presence(host.token, { scope: 'journey', action: 'arrive', venueId: 'a' }, auth);
    await queue.presence(
      host.token,
      { scope: 'member', venueId: 'a' },
      { memberToken: friend.memberToken },
    );
    const departing = await queue.presence(
      host.token,
      { scope: 'journey', action: 'travel', venueId: 'b', etaMinutes: 15 },
      auth,
    );
    assert.equal(departing.metadata.currentVenueId, 'a');
    assert.equal(departing.metadata.travel?.venueId, 'b');
    assert.ok(
      Math.abs(Date.parse(departing.metadata.travel!.arrivesAt) - Date.now() - 900000) < 1000,
    );
    assert.equal(
      departing.metadata.members.find((m) => m.id === host.memberId)?.checkedInVenueId,
      undefined,
    );
    assert.equal(
      departing.metadata.members.find((m) => m.id === friend.memberId)?.checkedInVenueId,
      'a',
    );
    assert.equal(
      departing.items.find((i) => i.id === 'a')?.done,
      false,
      'Travel must be cancellable without changing history',
    );
    const view = await queue.viewShare(host.token, auth);
    assert.equal((await queue.get(view.viewToken)).metadata.travel?.venueId, 'b');
    const arrived = await queue.presence(
      host.token,
      { scope: 'journey', action: 'arrive', venueId: 'b' },
      auth,
    );
    assert.equal(arrived.metadata.travel, undefined);
    assert.equal(arrived.metadata.currentVenueId, 'b');
    assert.equal(arrived.metadata.members.find((m) => m.id === host.memberId)?.travel, undefined);
    assert.equal(
      arrived.metadata.members.find((m) => m.id === host.memberId)?.checkedInVenueId,
      'b',
    );
    assert.equal(
      arrived.metadata.members.find((m) => m.id === friend.memberId)?.checkedInVenueId,
      'a',
      'Do not claim everyone arrived',
    );
    const persisted = await queue.get(host.token, auth);
    assert.equal(persisted.items.find((i) => i.id === 'a')?.done, true);
    assert.equal(persisted.items.find((i) => i.id === 'a')?.beerCounts?.[host.memberId], 3);
    assert.equal(persisted.items.find((i) => i.id === 'b')?.done, false);
    assert.equal(persisted.items.find((i) => i.id === 'c')?.done, false);
  } finally {
    close();
  }
});
test('cancel and ETA edits keep the current pub and all beer counts intact', async () => {
  const { queue, close } = database();
  try {
    const host = await queue.create('Host'),
      auth = { memberToken: host.memberToken };
    await queue.apply(host.token, [{ id: 'add', itemId: item.id, type: 'add', item }], auth);
    await queue.presence(
      host.token,
      { scope: 'journey', action: 'arrive', venueId: item.venueId },
      auth,
    );
    const travel = await queue.presence(
      host.token,
      { scope: 'journey', action: 'travel', venueId: item.venueId, etaMinutes: 15 },
      auth,
    );
    const edited = await queue.presence(
      host.token,
      { scope: 'journey', action: 'travel', venueId: item.venueId, etaMinutes: 30 },
      auth,
    );
    assert.equal(edited.metadata.travel?.startedAt, travel.metadata.travel?.startedAt);
    assert.ok(
      Date.parse(edited.metadata.travel!.arrivesAt) > Date.parse(travel.metadata.travel!.arrivesAt),
    );
    const cancelled = await queue.presence(
      host.token,
      { scope: 'journey', action: 'cancel' },
      auth,
    );
    assert.equal(cancelled.metadata.travel, undefined);
    assert.equal(cancelled.metadata.currentVenueId, item.venueId);
    assert.equal(cancelled.items[0].done, false);
  } finally {
    close();
  }
});
test('journey rejects viewers, invalid destinations and estimates, and stale arrivals', async () => {
  const { queue, close } = database();
  try {
    const host = await queue.create('Host'),
      auth = { memberToken: host.memberToken };
    await queue.apply(
      host.token,
      [
        { id: 'add', itemId: item.id, type: 'add', item },
        {
          id: 'add-next',
          itemId: 'next',
          type: 'add',
          item: { ...item, id: 'next', venueId: 'next' },
        },
      ],
      auth,
    );
    const view = await queue.viewShare(host.token, auth);
    await assert.rejects(
      () =>
        queue.presence(
          view.viewToken,
          { scope: 'journey', action: 'travel', venueId: item.venueId, etaMinutes: 15 },
          auth,
        ),
      { status: 403 },
    );
    await assert.rejects(() => queue.presence(host.token, { scope: 'journey', action: 'cancel' }), {
      status: 403,
    });
    for (const etaMinutes of [0, 241, 1.5, '15', null])
      await assert.rejects(
        () =>
          queue.presence(
            host.token,
            { scope: 'journey', action: 'travel', venueId: item.venueId, etaMinutes },
            auth,
          ),
        { status: 400 },
      );
    await assert.rejects(
      () =>
        queue.presence(
          host.token,
          { scope: 'journey', action: 'arrive', venueId: 'unknown' },
          auth,
        ),
      { status: 400 },
    );
    await queue.presence(
      host.token,
      { scope: 'journey', action: 'travel', venueId: 'next', etaMinutes: 15 },
      auth,
    );
    await assert.rejects(
      () =>
        queue.presence(
          host.token,
          { scope: 'journey', action: 'arrive', venueId: item.venueId },
          auth,
        ),
      { status: 409 },
    );
    const unchanged = await queue.get(host.token, auth);
    assert.equal(unchanged.metadata.travel?.venueId, 'next');
    assert.equal(unchanged.metadata.currentVenueId, undefined);
  } finally {
    close();
  }
});
