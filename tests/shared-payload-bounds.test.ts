import test from 'node:test';
import { groupApi } from './group-harness';
import assert from 'node:assert/strict';
import { getDocumentSize } from 'convex/values';
import { database } from './convex-fixture';
import { internal } from '../convex/_generated/api';
import { routeFixture } from './route-fixture';
import { publicPlannedBeer, publicSavedPlan } from '../src/lib/public-prices';
import type { Id } from '../convex/_generated/dataModel';

const poison = 'x'.repeat(800000);
const item = (id: string) => ({
  id,
  venueId: id,
  venue: 'Bar',
  beer: 'Beer',
  price: 60,
  ml: 500,
  note: '',
  condition: 'Regular price',
  done: false,
  rank: 0,
  addedAt: '2026-10-29',
});
const priceEstimate = {
  low: 50,
  high: 80,
  confidence: 'low' as const,
  basis: 'Comparable published menu prices.',
  sources: ['https://example.org/menu'],
};
const volumeEstimate = {
  confidence: 'medium' as const,
  basis: 'Glass measurements support this serving.',
  sources: ['https://example.org/photo'],
  alternativesMl: [400],
};
const access = {
  type: 'students' as const,
  source: 'https://example.org/access',
  checkedAt: '2026-10-29',
  notes: 'Student card required.',
};
const bytes = (value: unknown) => new TextEncoder().encode(JSON.stringify(value)).byteLength;
const isBadInput = (error: unknown) => {
  assert.equal((error as { data?: { status?: number } }).data?.status, 400);
  return true;
};
const groupId = async (t: ReturnType<typeof database>['t']) =>
  (await t.run((ctx) => ctx.db.query('groups').first()))!._id;

async function repair(
  t: ReturnType<typeof database>['t'],
  table: 'items' | 'routes',
  group: Id<'groups'>,
) {
  let cursor: string | null = null,
    scanned = 0,
    repaired = 0,
    removed = 0,
    done = false;
  for (let page = 0; !done && page < 400; page++) {
    const result: {
      scanned: number;
      bytesRead: number;
      continueCursor: string;
      isDone: boolean;
      repaired: number;
      removed: number;
    } = await t.mutation(internal.moderation.repairSharedRecords, {
      table,
      groupId: group,
      cursor,
    });
    assert.ok(result.scanned <= 1);
    assert.ok(result.bytesRead < 2 * 1024 * 1024);
    cursor = result.continueCursor;
    done = result.isDone;
    scanned += result.scanned;
    repaired += result.repaired;
    removed += result.removed;
  }
  assert.ok(done, 'bounded pages complete without loading the poisoned group');
  return { scanned, repaired, removed };
}

test('public apply strips repeated 800k unknown item, estimate, and operation metadata before storage', async () => {
  const { queue, t } = database(true);
  const host = await queue.create('Host');
  for (let i = 0; i < 21; i++) {
    const id = 'safe-' + i;
    await t.mutation(groupApi.apply, {
      token: host.token,
      memberToken: host.memberToken,
      input: [
        {
          id: 'add-' + id,
          itemId: id,
          type: 'add',
          unexpectedOperation: poison,
          item: {
            ...item(id),
            unexpectedItem: poison,
            createdByMemberId: 'forged-owner',
            priceEstimate: { ...priceEstimate, unexpectedEstimate: poison },
            volumeEstimate: { ...volumeEstimate, unexpectedVolume: poison },
          },
        },
      ],
    });
  }
  const rows = await t.run((ctx) => ctx.db.query('items').collect());
  assert.equal(rows.length, 21);
  for (const row of rows) {
    assert.ok(getDocumentSize(row) < 2048);
    assert.equal(row.value.createdByMemberId, host.memberId);
    assert.equal(Object.hasOwn(row.value, 'unexpectedItem'), false);
    assert.equal(Object.hasOwn(row.value.priceEstimate, 'unexpectedEstimate'), false);
    assert.equal(Object.hasOwn(row.value.volumeEstimate, 'unexpectedVolume'), false);
  }
  const snapshot = await t.query(groupApi.snapshot, {
    token: host.token,
    memberToken: host.memberToken,
  });
  assert.equal(snapshot.items.length, 21);
  assert.ok(bytes(snapshot) < 32768);
  assert.equal(JSON.stringify(snapshot).includes('unexpected'), false);
});

test('known estimate limits reject oversized metadata without committing partial changes', async () => {
  const { queue, t } = database(true);
  const host = await queue.create('Host');
  const oversized = [
    { priceEstimate: { ...priceEstimate, basis: poison } },
    { priceEstimate: { ...priceEstimate, sources: Array(11).fill('https://example.org/menu') } },
    { priceEstimate: { ...priceEstimate, sources: ['https://example.org/' + 'x'.repeat(2000)] } },
    { priceEstimate: { ...priceEstimate, sources: ['https://example.org/' + 'å'.repeat(400)] } },
    { volumeEstimate: { ...volumeEstimate, basis: poison } },
    { volumeEstimate: { ...volumeEstimate, alternativesMl: Array(21).fill(400) } },
    {
      priceEstimate: {
        ...priceEstimate,
        basis: 'b'.repeat(2000),
        sources: Array(10).fill('https://example.org/' + 's'.repeat(1900)),
      },
    },
    { priceEstimate: { ...priceEstimate, basis: 'fuck you' } },
  ];
  for (const [i, metadata] of oversized.entries()) {
    const id = 'bad-' + i;
    await assert.rejects(
      () =>
        t.mutation(groupApi.apply, {
          token: host.token,
          memberToken: host.memberToken,
          input: [{ id: 'add-' + id, itemId: id, type: 'add', item: { ...item(id), ...metadata } }],
        }),
      isBadInput,
    );
  }
  assert.deepEqual(await t.run((ctx) => ctx.db.query('items').collect()), []);
  assert.deepEqual(await t.run((ctx) => ctx.db.query('operations').collect()), []);
  assert.equal((await queue.get(host.token)).revision, 0);
  try {
    await t.mutation(groupApi.apply, {
      token: host.token,
      memberToken: host.memberToken,
      input: [
        {
          id: 'binary-counters',
          type: 'add',
          itemId: 'binary',
          item: { ...item('binary'), beerCounts: new ArrayBuffer(800000) },
        },
      ],
    });
  } catch (error) {
    isBadInput(error);
  }
  const rows = await t.run((ctx) => ctx.db.query('items').collect());
  for (const row of rows)
    assert.ok(getDocumentSize(row) < 2048, 'binary counters cannot persist payload bytes');
});

test('Unicode URL normalization cannot bypass item or route projection budgets', async () => {
  const { queue, t } = database(true);
  const host = await queue.create('Host');
  const sources = Array.from(
    { length: 10 },
    (_, i) => 'https://example.org/' + 'å'.repeat(320) + '?n=' + i,
  );
  const metadata = {
    priceEstimate: { ...priceEstimate, sources },
    volumeEstimate: { ...volumeEstimate, sources },
  };
  const input = { ...item('unicode'), ...metadata };
  assert.ok(bytes(input) < 16 * 1024);
  assert.ok(bytes(publicPlannedBeer(input)) > 16 * 1024);
  await assert.rejects(
    () =>
      t.mutation(groupApi.apply, {
        token: host.token,
        memberToken: host.memberToken,
        input: [{ id: 'unicode-add', type: 'add', itemId: input.id, item: input }],
      }),
    isBadInput,
  );
  const plan = routeFixture(
    Array.from({ length: 5 }, (_, i) => ({
      venue: {
        id: 'venue-' + i,
        name: 'Venue',
        address: '',
        latitude: 59.91,
        longitude: 10.75,
        offers: [],
      },
      offer: {
        id: 'offer-' + i,
        beer: 'Beer',
        price: 60,
        ml: 500,
        checkedAt: '2026-10-29',
        condition: 'Estimated price',
        sourceKind: 'imported',
        priceEstimate: { ...metadata.priceEstimate, basis: 'p'.repeat(500) },
        volumeEstimate: { ...metadata.volumeEstimate, basis: 'v'.repeat(500) },
      },
    })),
  );
  assert.ok(bytes(plan) < 128 * 1024);
  assert.ok(bytes(publicSavedPlan(plan)) > 128 * 1024);
  await assert.rejects(
    () =>
      queue.routes(host.token, { action: 'save', id: 'unicode-route', name: 'Walk', plan }, host),
    { status: 400 },
  );
});

test('note and counter merges enforce stored-item limits and identify only affected rejected operations', async () => {
  const { queue, t } = database(true);
  const host = await queue.create('Host');
  const rich = {
    ...item('rich'),
    condition: 'Estimated price; ' + 'c'.repeat(800),
    priceEstimate: {
      ...priceEstimate,
      basis: 'b'.repeat(2000),
      sources: Array.from(
        { length: 6 },
        (_, i) => 'https://example.org/' + i + '/?q=' + 's'.repeat(1930),
      ),
    },
  };
  await queue.apply(
    host.token,
    [
      { id: 'rich-add', itemId: 'rich', type: 'add', item: rich },
      { id: 'other-add', itemId: 'other', type: 'add', item: item('other') },
    ],
    host,
  );
  await assert.rejects(
    () =>
      t.mutation(groupApi.apply, {
        token: host.token,
        memberToken: host.memberToken,
        input: [
          { id: 'rejected-note', type: 'patch', itemId: 'rich', patch: { note: 'n'.repeat(2000) } },
          { id: 'unrelated-note', type: 'patch', itemId: 'other', patch: { note: 'Preserve me' } },
        ],
      }),
    (error: any) => {
      assert.equal(error.data.status, 400);
      assert.deepEqual(error.data.rejectedOperationIds, ['rejected-note']);
      return true;
    },
  );
  await queue.apply(
    host.token,
    [{ id: 'unrelated-note', type: 'patch', itemId: 'other', patch: { note: 'Preserve me' } }],
    host,
  );
  assert.equal(
    (await queue.get(host.token)).items.find((row) => row.id === 'other')!.note,
    'Preserve me',
  );
  await t.run(async (ctx) => {
    const row = (await ctx.db.query('items').collect()).find((record) => record.key === 'rich')!;
    const value = { ...row.value, note: '', beerCounts: { [host.memberId]: 9 } };
    const room = 16 * 1024 - Math.max(bytes(value), bytes(publicPlannedBeer(value)));
    assert.ok(room > 0 && room <= 2000);
    value.note = 'n'.repeat(room);
    assert.equal(bytes(publicPlannedBeer(value)), 16 * 1024);
    await ctx.db.patch(row._id, { value });
  });
  await assert.rejects(
    () =>
      t.mutation(groupApi.apply, {
        token: host.token,
        memberToken: host.memberToken,
        input: [
          {
            id: 'rejected-counter',
            type: 'drink',
            itemId: 'rich',
            memberId: host.memberId,
            delta: 1,
          },
        ],
      }),
    (error: any) => {
      assert.deepEqual(error.data.rejectedOperationIds, ['rejected-counter']);
      return true;
    },
  );
  await queue.apply(host.token, [{ id: 'remove-at-budget', type: 'remove', itemId: 'rich' }], host);
  assert.equal((await queue.get(host.token)).items.find((row) => row.id === 'rich')!.deleted, true);
});

test('300 densely populated legitimate items remain readable below the transaction limit', async () => {
  const { queue, t } = database(true);
  const host = await queue.create('Host');
  const group = await groupId(t);
  const beerCounts = Object.fromEntries(
    Array.from({ length: 50 }, (_, i) => [('member-' + i).padEnd(160, 'x'), 999]),
  );
  for (let batch = 0; batch < 3; batch++)
    await t.run(async (ctx) => {
      for (let i = batch * 100; i < (batch + 1) * 100; i++) {
        const value = {
          ...item('full-' + i),
          venue: 'v'.repeat(300),
          beer: 'b'.repeat(300),
          note: 'n'.repeat(2000),
          condition: 'c'.repeat(2000),
          beerCounts,
          priceEstimate: {
            ...priceEstimate,
            basis: 'p'.repeat(350),
            sources: Array(10).fill('https://example.org/' + 'q'.repeat(75)),
          },
          volumeEstimate: {
            ...volumeEstimate,
            basis: 'v'.repeat(350),
            sources: Array(10).fill('https://example.org/' + 's'.repeat(75)),
            alternativesMl: Array(20).fill(400),
          },
          source: 'https://example.org/',
          sourceKind: 'imported',
          createdByMemberId: host.memberId,
          noteByMemberId: host.memberId,
          deleted: false,
        };
        const room = 16 * 1024 - bytes(value);
        assert.ok(room >= 0 && room <= 1900);
        value.source += 'x'.repeat(room);
        assert.equal(bytes(value), 16 * 1024);
        await ctx.db.insert('items', { groupId: group, key: value.id, value });
      }
    });
  const snapshot = await t.query(groupApi.snapshot, {
    token: host.token,
    memberToken: host.memberToken,
  });
  assert.equal(snapshot.items.length, 300);
  assert.ok(bytes(snapshot) < 5 * 1024 * 1024);
});

test('operator repair recovers 21 legacy 800k records one bounded page at a time', async () => {
  const { queue, t } = database(true);
  const host = await queue.create('Host');
  const group = await groupId(t);
  for (let i = 0; i < 21; i++)
    await t.run((ctx) =>
      ctx.db.insert('items', {
        groupId: group,
        key: 'legacy-' + i,
        value: {
          ...item('legacy-' + i),
          unexpected: poison,
          note: 'Keep this note',
          done: true,
          beerCounts: { [host.memberId]: 3 },
          createdByMemberId: host.memberId,
          noteByMemberId: host.memberId,
          deleted: i === 0,
        },
      }),
    );
  await assert.rejects(() => queue.get(host.token), /read|limit/i);
  const dry = await t.mutation(internal.moderation.repairSharedRecords, {
    table: 'items',
    groupId: group,
    cursor: null,
    dryRun: true,
  });
  assert.equal(dry.scanned, 1);
  assert.equal(dry.repaired, 1);
  assert.equal((await t.run((ctx) => ctx.db.get(group)))!.revision, 0);
  assert.deepEqual(await repair(t, 'items', group), { scanned: 21, repaired: 21, removed: 0 });
  const snapshot = await queue.get(host.token);
  assert.equal(snapshot.items.length, 21);
  assert.equal(snapshot.revision, 21);
  assert.equal(snapshot.items[0].deleted, true);
  for (const row of snapshot.items) {
    assert.equal(row.note, 'Keep this note');
    assert.equal(row.done, true);
    assert.deepEqual(row.beerCounts, { [host.memberId]: 3 });
    assert.equal(row.createdByMemberId, host.memberId);
  }
  assert.ok(bytes(snapshot) < 16384);
  assert.deepEqual(await repair(t, 'items', group), { scanned: 21, repaired: 0, removed: 0 });
});

test('operator repair downgrades unusable inferred evidence and deletes irrecoverable core data', async () => {
  const { queue, t } = database(true);
  const host = await queue.create('Host');
  const group = await groupId(t);
  await t.run((ctx) =>
    ctx.db.insert('items', {
      groupId: group,
      key: 'inferred',
      value: {
        ...item('inferred'),
        priceEstimate: { ...priceEstimate, basis: poison },
        note: 'Keep my note',
        done: true,
        beerCounts: { [host.memberId]: 2 },
        createdByMemberId: host.memberId,
        noteByMemberId: host.memberId,
      },
    }),
  );
  await t.run((ctx) =>
    ctx.db.insert('items', {
      groupId: group,
      key: 'broken',
      value: { ...item('broken'), venue: poison },
    }),
  );
  const result = await repair(t, 'items', group);
  assert.equal(result.repaired, 1);
  assert.equal(result.removed, 1);
  const recovered = (await queue.get(host.token)).items[0];
  assert.equal(recovered.kind, 'bar');
  assert.equal(recovered.price, 0);
  assert.equal(recovered.ml, 0);
  assert.equal(recovered.priceEstimate, undefined);
  assert.equal(recovered.source, undefined);
  assert.equal(recovered.note, 'Keep my note');
  assert.equal(recovered.done, true);
  assert.deepEqual(recovered.beerCounts, { [host.memberId]: 2 });
  assert.equal(recovered.noteByMemberId, host.memberId);
});

test('route access extras are stripped and bounded fields and total plans are enforced', async () => {
  const { queue, t } = database(true);
  const host = await queue.create('Host');
  const plan = routeFixture();
  await t.mutation(groupApi.routes, {
    token: host.token,
    memberToken: host.memberToken,
    input: {
      action: 'save',
      id: 'safe-route',
      name: 'Public walk',
      plan: {
        ...plan,
        unexpected: poison,
        start: { ...plan.start, access: { ...access, unexpected: poison } },
      },
    },
  });
  const row = (await t.run((ctx) => ctx.db.query('routes').collect()))[0];
  assert.ok(getDocumentSize(row) < 2048);
  assert.deepEqual(row.value.plan.start.access, access);
  for (const [field, value] of [
    ['notes', poison],
    ['source', 'https://example.org/' + 'x'.repeat(2000)],
    ['checkedAt', 'x'.repeat(101)],
  ] as const)
    await assert.rejects(
      () =>
        t.mutation(groupApi.routes, {
          token: host.token,
          memberToken: host.memberToken,
          input: {
            action: 'save',
            id: 'bad-' + field,
            name: 'Bad',
            plan: { ...plan, start: { ...plan.start, access: { ...access, [field]: value } } },
          },
        }),
      isBadInput,
    );
  const precise = {
    ...plan,
    walk: { ...plan.walk, coordinates: Array(4998).fill([10.123456789012345, 59.123456789012345]) },
  };
  await assert.rejects(
    () =>
      queue.routes(
        host.token,
        { action: 'save', id: 'too-big', name: 'Too big', plan: precise },
        host,
      ),
    { status: 400 },
  );
  const compact = { ...plan, walk: { ...plan.walk, coordinates: Array(4998).fill([10, 59]) } };
  await queue.routes(
    host.token,
    { action: 'save', id: 'compact', name: 'Compact', plan: compact },
    host,
  );
  assert.equal(
    (await queue.get(host.token)).metadata.routes.find((route) => route.id === 'compact')!.plan.walk
      .coordinates.length,
    4998,
  );
});

test('operator repair recovers route metadata poisoning and removes invalid inferred route tariffs', async () => {
  const { queue, t } = database(true);
  const host = await queue.create('Host');
  const group = await groupId(t);
  const plan = routeFixture();
  for (let i = 0; i < 20; i++)
    await t.run((ctx) =>
      ctx.db.insert('routes', {
        groupId: group,
        key: 'route-' + i,
        value: {
          id: 'route-' + i,
          name: 'Walk',
          createdAt: '2026-10-29',
          createdByMemberId: host.memberId,
          plan: {
            ...plan,
            start: { ...plan.start, access: { ...access, unexpected: 'x'.repeat(850000) } },
          },
        },
      }),
    );
  await assert.rejects(() => queue.get(host.token), /read|limit/i);
  assert.deepEqual(await repair(t, 'routes', group), { scanned: 20, repaired: 20, removed: 0 });
  assert.equal((await queue.get(host.token)).metadata.routes.length, 20);
  await t.run((ctx) =>
    ctx.db.insert('routes', {
      groupId: group,
      key: 'bad-tariff',
      value: {
        id: 'bad-tariff',
        name: 'Bad tariff',
        createdAt: '2026-10-29',
        plan: routeFixture([
          {
            venue: {
              id: 'bar',
              name: 'Bar',
              address: '',
              latitude: 59.91,
              longitude: 10.75,
              offers: [],
            },
            offer: {
              id: 'beer',
              beer: 'Beer',
              price: 60,
              ml: 500,
              checkedAt: '2026-10-29',
              condition: 'Estimated price',
              sourceKind: 'imported',
              priceEstimate: { ...priceEstimate, basis: poison },
            },
          },
        ]),
      },
    }),
  );
  const result = await repair(t, 'routes', group);
  assert.equal(result.removed, 1);
  assert.equal((await queue.get(host.token)).metadata.routes.length, 20);
});

test('push subscription tokens cannot carry arbitrary-sized payloads', async () => {
  const { queue, t } = database(true);
  const host = await queue.create('Host');
  await assert.rejects(
    () =>
      t.mutation(groupApi.notifications, {
        token: host.token,
        memberToken: host.memberToken,
        input: { action: 'subscribe', pushToken: 'ExpoPushToken[' + 'x'.repeat(800000) + ']' },
      }),
    isBadInput,
  );
  assert.equal((await t.run((ctx) => ctx.db.query('pushSubscriptions').collect())).length, 0);
  await queue.notifications(
    host.token,
    { action: 'subscribe', pushToken: 'ExpoPushToken[valid-token]' },
    host,
  );
  assert.equal((await t.run((ctx) => ctx.db.query('pushSubscriptions').collect())).length, 1);
});
