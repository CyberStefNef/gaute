import { cleanupMembers } from '../server/queue/member-cleanup';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { SharedQueue, bearer } from '../server/queue/queue';
import { queueStream } from '../server/queue/queue-stream';
import { setImmediate as flush } from 'node:timers/promises';
import { SQLiteDatabase } from '../server/hosted/sqlite';
function database() {
  const db = new SQLiteDatabase(':memory:');
  return { queue: new SharedQueue(db), sqlite: db.sqlite, db };
}
function cleanupOnce(sqlite: DatabaseSync) {
  for (const row of sqlite.prepare('SELECT id,metadata FROM shared_queues').all()) {
    const metadata = JSON.parse(String(row.metadata));
    const items = sqlite
      .prepare('SELECT value FROM shared_items WHERE queue_id=?')
      .all(row.id as string)
      .map((r) => JSON.parse(String(r.value)));
    const result = cleanupMembers(metadata, items);
    if (!result.removed) continue;
    sqlite
      .prepare('UPDATE shared_queues SET metadata=?,revision=revision+1 WHERE id=?')
      .run(JSON.stringify(metadata), row.id as string);
    for (const item of items)
      sqlite
        .prepare('UPDATE shared_items SET value=? WHERE queue_id=? AND id=?')
        .run(JSON.stringify(item), row.id as string, item.id);
  }
}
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
test('SQLite CAS merges racing fields, retries idempotently and never resurrects a tombstone', async () => {
  const { queue, sqlite } = database();
  try {
    const c = await queue.create('Gaute');
    await queue.apply(c.token, [{ id: 'add', itemId: item.id, type: 'add', item }]);
    await Promise.all([
      queue.apply(c.token, [
        { id: 'note', itemId: item.id, type: 'patch', patch: { note: 'Outside' } },
      ]),
      queue.apply(c.token, [{ id: 'done', itemId: item.id, type: 'patch', patch: { done: true } }]),
    ]);
    const merged = await queue.get(c.token);
    assert.equal(merged.items[0].note, 'Outside');
    assert.equal(merged.items[0].done, true);
    const retry = await queue.apply(c.token, [
      { id: 'note', itemId: item.id, type: 'patch', patch: { note: 'Outside' } },
    ]);
    assert.equal(retry.revision, merged.revision);
    await queue.apply(c.token, [{ id: 'remove', itemId: item.id, type: 'remove' }]);
    const stale = await queue.apply(c.token, [
      { id: 'late', itemId: item.id, type: 'patch', patch: { note: 'late' } },
      { id: 'retry-add', itemId: item.id, type: 'add', item },
    ]);
    assert.equal(stale.items[0].deleted, true);
    assert.equal(
      JSON.stringify(sqlite.prepare('SELECT * FROM shared_queues').all()).includes(c.token),
      false,
    );
  } finally {
    sqlite.close();
  }
});
test('private ratings remain redacted until everyone votes, including from the creator', async () => {
  const { queue, sqlite } = database();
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
    sqlite.close();
  }
});
test('only creator can force reveal; public member IDs cannot authenticate; malformed saved routes reject', async () => {
  const { queue, sqlite } = database();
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
    sqlite.close();
  }
});

test('bearer accepts only exact editor and view capability formats', () => {
  const edit = 'a'.repeat(43),
    view = 'view.' + 'a'.repeat(64) + '.' + 'b'.repeat(43);
  for (const token of [edit, view])
    assert.equal(
      bearer(new Request('https://example.org', { headers: { Authorization: 'Bearer ' + token } })),
      token,
    );
  for (const token of [
    '',
    edit + '.',
    'view.' + 'A'.repeat(64) + '.' + 'b'.repeat(43),
    view + '.',
    'view.' + 'a'.repeat(63) + '.' + 'b'.repeat(43),
  ])
    assert.throws(
      () =>
        bearer(
          new Request('https://example.org', { headers: { Authorization: 'Bearer ' + token } }),
        ),
      { status: 401 },
    );
});

test('view invites expose no editor credentials or private score and reject every mutation before payload or role checks', async () => {
  const { queue, sqlite } = database();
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
    const stored = JSON.stringify(sqlite.prepare('SELECT * FROM shared_queues').all());
    assert.equal(stored.includes(shared.viewToken), false);
    assert.equal(stored.includes(c.token), false);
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
    sqlite.close();
  }
});

test('current bar requires membership and a live queue venue, derives its name, clears and does not start ratings', async () => {
  const { queue, sqlite } = database();
  try {
    const c = await queue.create(),
      auth = { memberToken: c.memberToken, adminToken: c.adminToken };
    await queue.apply(c.token, [{ id: 'add-current', itemId: item.id, type: 'add', item }]);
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
    sqlite
      .prepare(
        "UPDATE shared_queues SET metadata=json_remove(metadata,'$.currentVenueName') WHERE id=?",
      )
      .run(await queue.resolveId(c.token));
    assert.equal((await queue.get(c.token)).metadata.currentVenueName, 'Bar');
    await queue.apply(c.token, [{ id: 'remove-current', itemId: item.id, type: 'remove' }]);
    await assert.rejects(() => queue.presence(c.token, { venueId: 'bar' }, auth), { status: 400 });
  } finally {
    sqlite.close();
  }
});

test('view SSE follows current-bar changes and remains valid after repeated sharing', async (t) => {
  const { queue, sqlite, db } = database();
  t.mock.timers.enable({ apis: ['setInterval', 'setTimeout'] });
  let reader: ReadableStreamDefaultReader<Uint8Array> | undefined;
  try {
    const c = await queue.create(),
      auth = { memberToken: c.memberToken };
    await queue.apply(c.token, [{ id: 'sse-add', itemId: item.id, type: 'add', item }]);
    const { viewToken } = await queue.viewShare(c.token, auth);
    const response = await queueStream(
      new Request('https://example.org/api/live', {
        headers: { Authorization: 'Bearer ' + viewToken },
      }),
      db,
    );
    assert.equal(response.status, 200);
    reader = response.body!.getReader();
    const decode = (bytes: Uint8Array) => new TextDecoder().decode(bytes),
      snapshot = (bytes: Uint8Array) => JSON.parse(decode(bytes).split('data: ')[1].trim());
    assert.match(decode((await reader.read()).value!), /: connected/);
    assert.equal(snapshot((await reader.read()).value!).access, 'view');
    await queue.presence(c.token, { venueId: 'bar' }, auth);
    t.mock.timers.tick(1000);
    await flush();
    const current = snapshot((await reader.read()).value!);
    assert.equal(current.metadata.currentVenueName, 'Bar');
    assert.equal(current.metadata.rounds.length, 0);
    await queue.presence(c.token, { venueId: null }, auth);
    t.mock.timers.tick(1000);
    await flush();
    assert.equal(snapshot((await reader.read()).value!).metadata.currentVenueName, undefined);
    const revision = (await queue.get(c.token)).revision;
    assert.equal((await queue.viewShare(c.token, auth)).viewToken, viewToken);
    assert.equal((await queue.get(c.token)).revision, revision);
    await queue.presence(c.token, { venueId: 'bar' }, auth);
    t.mock.timers.tick(1000);
    await flush();
    assert.equal(snapshot((await reader.read()).value!).metadata.currentVenueName, 'Bar');
  } finally {
    await reader?.cancel().catch(() => {});
    t.mock.timers.reset();
    sqlite.close();
  }
});

test('empty groups can meet and check in at a catalogue venue without adding a beer', async () => {
  const { sqlite, db } = database();
  const queue = new SharedQueue(db, (id) =>
    id === 'catalogue-only' ? { id, name: 'Canonical venue name' } : undefined,
  );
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
    sqlite.close();
  }
});

test('beer counters authenticate each person, merge concurrently and deduplicate retries', async () => {
  const { queue, sqlite } = database();
  try {
    const host = await queue.create('Host'),
      friend = await queue.member(host.token, { name: 'Friend' });
    const bar = { ...item, kind: 'bar', beer: '', price: 0, ml: 0 };
    await queue.apply(host.token, [{ id: 'bar', type: 'add', itemId: bar.id, item: bar }]);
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
      /own beer count/,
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
    sqlite.close();
  }
});

test('counter corrections stay bounded and deleted bars ignore late offline increments', async () => {
  const { queue, sqlite } = database();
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
    sqlite.close();
  }
});

test('round payments share one repeating order, enforce membership and deduplicate concurrent payments', async () => {
  const { queue, sqlite } = database();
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
    sqlite.close();
  }
});

test('latest registration replaces duplicate-name turns, preserving credentials, counts and pending drinks', async () => {
  const { queue, sqlite } = database();
  try {
    const first = await queue.create('Stefan');
    const gaute = await queue.member(first.token, { name: 'Gaute' });
    const auth = { memberToken: first.memberToken };
    await queue.apply(
      first.token,
      [
        {
          id: 'old-beers',
          type: 'add',
          itemId: item.id,
          item: { ...item, kind: 'bar', beerCounts: { [first.memberId]: 2 } },
        },
      ],
      auth,
    );
    const initial = await queue.paymentRounds(first.token, { action: 'start' }, auth);
    const paid = await queue.paymentRounds(
      first.token,
      { action: 'paid', id: 'paid', expectedVersion: 0 },
      auth,
    );
    const previous = paid.metadata.paymentRounds!;
    const nextBefore = previous.order[previous.nextIndex];
    const latest = await queue.member(first.token, { name: ' stefan ' });
    cleanupOnce(sqlite);
    const cleaned = await queue.get(first.token, { memberToken: latest.memberToken });
    const state = cleaned.metadata.paymentRounds!;
    assert.deepEqual(
      cleaned.metadata.members.map((x) => x.id),
      [gaute.memberId, latest.memberId],
    );
    assert.equal(state.order.length, 2);
    assert.equal(new Set(state.order).size, 2);
    assert.equal(
      state.order[state.nextIndex],
      nextBefore === first.memberId ? latest.memberId : nextBefore,
    );
    assert.equal(
      Object.values(state.counts).reduce((a, b) => a + b, 0),
      1,
    );
    assert.equal(cleaned.items[0].beerCounts?.[latest.memberId], 2);
    const oldSession = await queue.get(first.token, auth);
    assert.equal(oldSession.memberId, latest.memberId);
    const drink = await queue.apply(
      first.token,
      [
        {
          id: 'pending-old-drink',
          type: 'drink',
          itemId: item.id,
          memberId: first.memberId,
          delta: 1,
        },
      ],
      auth,
    );
    assert.equal(drink.items[0].beerCounts?.[latest.memberId], 3);
    assert.equal(drink.items[0].beerCounts?.[first.memberId], undefined);
    await assert.rejects(
      () =>
        queue.apply(
          first.token,
          [
            {
              id: 'impersonate',
              type: 'drink',
              itemId: item.id,
              memberId: gaute.memberId,
              delta: 1,
            },
          ],
          auth,
        ),
      { status: 403 },
    );
    assert.equal(JSON.stringify(oldSession).includes('tokenHash'), false);
    assert.ok(state.version > initial.metadata.paymentRounds!.version);
  } finally {
    sqlite.close();
  }
});

test('an unnamed legacy creator is absent from the payer queue and can still enter their real name', async () => {
  const { queue, sqlite } = database();
  try {
    const host = await queue.create('Host');
    const friend = await queue.member(host.token, { name: 'Gaute' });
    cleanupOnce(sqlite);
    assert.deepEqual(
      (await queue.get(host.token)).metadata.members.map((x) => x.name),
      ['Gaute'],
    );
    const other = await queue.member(host.token, { name: 'Jørgen' });
    const rounds = await queue.paymentRounds(
      host.token,
      { action: 'start' },
      { memberToken: friend.memberToken },
    );
    const next = rounds.metadata.paymentRounds!.order[rounds.metadata.paymentRounds!.nextIndex];
    const renamed = await queue.member(
      host.token,
      { name: 'Stefan' },
      { memberToken: host.memberToken },
    );
    assert.equal(renamed.memberId, host.memberId);
    assert.deepEqual(
      renamed.snapshot.metadata.members.map((x) => x.name),
      ['Gaute', 'Jørgen', 'Stefan'],
    );
    assert.deepEqual(
      new Set(renamed.snapshot.metadata.paymentRounds!.order),
      new Set([friend.memberId, other.memberId, host.memberId]),
    );
    assert.equal(
      renamed.snapshot.metadata.paymentRounds!.order[
        renamed.snapshot.metadata.paymentRounds!.nextIndex
      ],
      next,
    );
    assert.equal(renamed.snapshot.metadata.adminMemberId, host.memberId);
  } finally {
    sqlite.close();
  }
});

test('on-my-way status shares a destination and server-based ETA, then check-in confirms arrival', async () => {
  const { sqlite, db } = database();
  const queue = new SharedQueue(db, (id) =>
    ['old', 'next'].includes(id) ? { id, name: id === 'next' ? 'Next pub' : 'Old pub' } : undefined,
  );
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
    sqlite.close();
  }
});

test('on-my-way status requires membership, a real pub, and a bounded whole-minute ETA', async () => {
  const { sqlite, db } = database(),
    queue = new SharedQueue(db, (id) => (id === 'pub' ? { id, name: 'Pub' } : undefined));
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
    sqlite.close();
  }
});

test('passing an ETA never marks someone as checked in automatically', async (t) => {
  t.mock.timers.enable({ apis: ['Date'], now: new Date('2026-10-18T18:00:00Z') });
  const { sqlite, db } = database(),
    queue = new SharedQueue(db, (id) => (id === 'pub' ? { id, name: 'Pub' } : undefined));
  try {
    const host = await queue.create('Host'),
      auth = { memberToken: host.memberToken };
    await queue.presence(host.token, { scope: 'travel', venueId: 'pub', etaMinutes: 1 }, auth);
    t.mock.timers.tick(120000);
    const member = (await queue.get(host.token, auth)).metadata.members[0];
    assert.ok(Date.parse(member.travel!.arrivesAt) < Date.now());
    assert.equal(member.checkedInVenueId, undefined);
    assert.equal(member.travel?.venueId, 'pub');
  } finally {
    sqlite.close();
    t.mock.timers.reset();
  }
});

test('one group journey moves from pub to pub and archives the previous stop atomically', async () => {
  const { queue, sqlite } = database();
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
    sqlite.close();
  }
});
test('cancel and ETA edits keep the current pub and all beer counts intact', async () => {
  const { queue, sqlite } = database();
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
    sqlite.close();
  }
});
test('journey rejects viewers, invalid destinations and estimates, and stale arrivals', async () => {
  const { queue, sqlite } = database();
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
    sqlite.close();
  }
});
