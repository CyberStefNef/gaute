import test from 'node:test';
import assert from 'node:assert/strict';
import { database } from './convex-fixture';
import { SharedQueueSync } from '../src/lib/shared-queue';
import { GPS_ROUTE_SHARING_ERROR } from '../src/lib/route-privacy';
import { isRoutePlan } from '../src/lib/route-sharing';
import type { RoutePlan } from '../src/lib/routes';
import {
  SHARED_BASE_URL,
  type QueueSnapshot,
  type SharedSession,
} from '../src/lib/shared-protocol';

const start = { id: 'station', name: 'Oslo S', latitude: 59.91, longitude: 10.75 };
const end = { id: 'finish', name: 'Finish', latitude: 59.92, longitude: 10.76 };
const walk: RoutePlan['walk'] = {
  duration: 600,
  distance: 700,
  coordinates: [
    [10.75, 59.91],
    [10.76, 59.92],
  ],
};
const publicPlan: RoutePlan = {
  start,
  end,
  stops: [],
  walk,
  direct: walk,
  requestedStops: 3,
  maxExtraSeconds: 600,
  considered: 0,
};
const gps = { id: 'gps', name: 'My position', latitude: 59.91437, longitude: 10.75639 };
function gpsPlan(endpoint: 'start' | 'end'): RoutePlan {
  const coordinates: [number, number][] =
    endpoint === 'start'
      ? [[gps.longitude, gps.latitude], ...walk.coordinates]
      : [...walk.coordinates, [gps.longitude, gps.latitude]];
  return {
    ...publicPlan,
    [endpoint]: gps,
    walk: { ...walk, coordinates },
    direct: { ...walk, coordinates },
  };
}
const saved = (id: string, plan: RoutePlan) => ({
  id,
  name: id,
  plan,
  createdAt: '2026-10-20T12:00:00.000Z',
});

test('server rejects GPS starts and swapped GPS destinations without changing saved routes', async () => {
  const { queue, t } = database();
  const host = await queue.create('Host');
  await queue.routes(
    host.token,
    { action: 'save', id: 'public', name: 'Public walk', plan: publicPlan },
    host,
  );
  for (const endpoint of ['start', 'end'] as const)
    for (const id of ['gps', 'my-position']) {
      const plan = gpsPlan(endpoint);
      plan[endpoint] = { ...plan[endpoint], id };
      // Personal GPS planning remains valid; sharing is the restricted operation.
      assert.equal(isRoutePlan(plan), true);
      await assert.rejects(
        () =>
          queue.routes(host.token, { action: 'save', id: 'public', name: 'GPS walk', plan }, host),
        { status: 400, message: GPS_ROUTE_SHARING_ERROR },
      );
    }
  assert.deepEqual(
    (await queue.get(host.token, host)).metadata.routes.map((r) => r.plan),
    [publicPlan],
  );
  assert.equal((await t.run((ctx) => ctx.db.query('routes').collect())).length, 1);
});

test('legacy GPS routes and both paths are withheld from all shared snapshot audiences', async () => {
  const { queue, t } = database();
  const host = await queue.create('Host');
  const viewer = await queue.viewShare(host.token, host);
  const groupId = await t.run(async (ctx) => (await ctx.db.query('groups').collect())[0]._id);
  const routes = [
    saved('public', publicPlan),
    saved('legacy-start', gpsPlan('start')),
    saved('legacy-end', gpsPlan('end')),
  ];
  await t.run(async (ctx) => {
    for (const route of routes)
      await ctx.db.insert('routes', { groupId, key: route.id, value: route });
  });
  for (const snapshot of [
    await queue.get(host.token),
    await queue.get(host.token, host),
    await queue.get(viewer.viewToken),
  ]) {
    assert.deepEqual(snapshot.metadata.routes, [routes[0]]);
    assert.ok(!JSON.stringify(snapshot).includes(String(gps.latitude)));
    assert.ok(!JSON.stringify(snapshot).includes(String(gps.longitude)));
  }
  // Projection protection is intentionally separate from historical-data deletion.
  assert.equal((await t.run((ctx) => ctx.db.query('routes').collect())).length, 3);
});

test('client blocks GPS plans before any network request and scrubs cached and live shared paths', async () => {
  const { queue } = database();
  const host = await queue.create('Host');
  const routes = [saved('public', publicPlan), saved('legacy', gpsPlan('start'))];
  const original: SharedSession = {
    ...host,
    baseUrl: SHARED_BASE_URL,
    installationId: 'test-device',
    memberName: 'Host',
    outbox: [],
    snapshot: { ...host.snapshot, metadata: { ...host.snapshot.metadata!, routes } },
  };
  const state = new Map<string, unknown>([['convexSession', original]]);
  const requests: { method: string; input: unknown }[] = [];
  let nextSnapshot: ((snapshot: QueueSnapshot) => void) | undefined;
  const sync = new SharedQueueSync(() => {}, {
    readState: async <T>(key: string) => structuredClone(state.get(key) ?? null) as T | null,
    writeState: async (key, value) => {
      state.set(key, structuredClone(value));
    },
    close: () => {},
    subscribe: (_, next) => {
      nextSnapshot = next;
      return () => {};
    },
    request: async (method, _, input) => {
      requests.push({ method, input });
      if (method === 'snapshot') return host.snapshot;
      assert.equal(method, 'routes');
      const data = input as { id: string; name: string; plan: RoutePlan };
      return {
        ...host.snapshot,
        revision: 3,
        metadata: {
          ...host.snapshot.metadata!,
          routes: [{ ...data, createdAt: routes[0].createdAt }],
        },
      };
    },
  });
  // No session exists yet: the guard runs before joining or creating any group.
  for (const endpoint of ['start', 'end'] as const)
    await assert.rejects(() => sync.saveRoute('GPS walk', gpsPlan(endpoint)), {
      message: GPS_ROUTE_SHARING_ERROR,
    });
  assert.equal(requests.length, 0);
  await sync.hydrate();
  assert.deepEqual(sync.session!.snapshot.metadata!.routes, [routes[0]]);
  assert.deepEqual((state.get('convexSession') as SharedSession).snapshot.metadata!.routes, [
    routes[0],
  ]);
  await assert.rejects(() => sync.saveRoute('GPS walk', gpsPlan('start')), {
    message: GPS_ROUTE_SHARING_ERROR,
  });
  assert.equal(requests.length, 0);
  sync.setActive(true);
  nextSnapshot!({ ...original.snapshot, revision: 2 });
  assert.deepEqual(sync.session!.snapshot.metadata!.routes, [routes[0]]);
  const result = await sync.saveRoute('Public walk', publicPlan);
  assert.equal(requests.filter((request) => request.method === 'routes').length, 1);
  assert.ok(!JSON.stringify(requests).includes(String(gps.latitude)));
  assert.deepEqual(result.route.plan, publicPlan);
  assert.ok(result.invite.includes('&route='));
  sync.setActive(false);
});

test('saved route display fields are validated before storing and unknown fields are stripped', async () => {
  const { queue } = database();
  const host = await queue.create('Host');
  const stop = {
    venue: { ...start, address: 'Station', offers: [] },
    offer: {
      id: 'lager',
      beer: 'Lager',
      price: 60,
      ml: 500,
      condition: '',
      checkedAt: '2026-10-20',
      sourceKind: 'imported' as const,
      currency: 'NOK' as const,
    },
  };
  const plan = { ...publicPlan, stops: [stop] };
  assert.equal(isRoutePlan(plan), true);
  assert.equal(
    isRoutePlan({ ...plan, stops: [{ ...stop, offer: { ...stop.offer, currency: 'INVALID' } }] }),
    false,
  );
  for (const invalid of [
    { ...stop, offer: { ...stop.offer, condition: {} } },
    { ...stop, offer: { ...stop.offer, currency: 'INVALID' } },
    { ...stop, venue: { ...stop.venue, address: [] } },
  ]) {
    await assert.rejects(
      () =>
        queue.routes(
          host.token,
          { action: 'save', id: 'invalid', name: 'Walk', plan: { ...plan, stops: [invalid] } },
          host,
        ),
      { status: 400 },
    );
  }
  await queue.routes(
    host.token,
    {
      action: 'save',
      id: 'valid',
      name: 'A route name longer than forty characters is allowed',
      plan: { ...plan, exactHalf: true, mode: 'spread', privatePayload: 'discard' },
    },
    host,
  );
  const stored = (await queue.get(host.token, host)).metadata.routes[0];
  assert.equal(stored.plan.stops[0].offer.condition, '');
  assert.equal(stored.plan.exactHalf, true);
  assert.equal(stored.plan.mode, 'spread');
  assert.equal('privatePayload' in stored.plan, false);
});
