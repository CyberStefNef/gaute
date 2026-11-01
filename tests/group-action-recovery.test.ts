import test from 'node:test';
import assert from 'node:assert/strict';
import { database } from './convex-fixture';
import { api } from '../convex/_generated/api';
import { createGroupBackend } from '../src/lib/group-client';
import { SharedQueueSync } from '../src/lib/shared-queue';
import { SHARED_BASE_URL, type SharedSession } from '../src/lib/shared-protocol';
import { routeFixture } from './route-fixture';

for (const feature of ['ratings', 'routes'] as const) {
  for (const failure of ['mutation response', 'snapshot query'] as const) {
    test(`${feature} retry after a lost ${failure} preserves one committed creation`, async () => {
      const { queue, t } = database();
      const host = await queue.create('Host');
      let fail = true;
      const backend = createGroupBackend('https://gaute.test', (async (_url, init) => {
        const body = JSON.parse(String(init?.body));
        const args = body.args[0];
        let result;
        if (body.path === 'groups:snapshot') {
          if (fail && failure === 'snapshot query') {
            fail = false;
            throw new TypeError('Snapshot unavailable');
          }
          result = await t.query(api.groups.snapshot, args);
        } else {
          assert.equal(body.path, 'groups:' + feature);
          result =
            feature === 'ratings'
              ? await t.mutation(api.groups.ratings, args)
              : await t.mutation(api.groups.routes, args);
          if (fail && failure === 'mutation response') {
            fail = false;
            throw new TypeError('Response lost');
          }
        }
        return Response.json({ status: 'success', value: result });
      }) as typeof fetch);
      const state = new Map<string, unknown>([
        [
          'convexSession',
          {
            ...host,
            baseUrl: SHARED_BASE_URL,
            installationId: 'device',
            memberName: 'Host',
            outbox: [],
          } satisfies SharedSession,
        ],
      ]);
      const shared = new SharedQueueSync(() => {}, {
        request: backend.request,
        close: backend.close,
        subscribe: () => () => {},
        readState: async <T>(key: string) => structuredClone(state.get(key) ?? null) as T | null,
        writeState: async (key, value) => {
          state.set(key, structuredClone(value));
        },
      });
      const plan = routeFixture();
      const run = () =>
        feature === 'ratings'
          ? shared.startRatingRound('bar', 'Bar')
          : shared.saveRoute('Walk', plan);
      try {
        await shared.hydrate();
        await assert.rejects(run, /Connection unavailable/);
        const first = (await queue.get(host.token, host)).metadata[
          feature === 'ratings' ? 'rounds' : 'routes'
        ];
        assert.equal(first.length, 1);
        const recovered = await run();
        const after = (await queue.get(host.token, host)).metadata[
          feature === 'ratings' ? 'rounds' : 'routes'
        ];
        assert.equal(after.length, 1);
        assert.equal(after[0].id, first[0].id);
        if (feature === 'routes') assert.equal(recovered!.route.id, first[0].id);
      } finally {
        backend.close();
      }
    });
  }
}

test('recovering an active rating preserves votes and eligibility while a revealed round can be rated again', async () => {
  const { queue } = database();
  const host = await queue.create('Host');
  await queue.member(host.token, { name: 'Peer' });
  const input = { action: 'start', venueId: 'bar', venueName: 'Bar' };
  const first = await queue.ratings(host.token, input, host);
  const round = first.metadata.rounds[0];
  await queue.ratings(host.token, { action: 'vote', roundId: round.id, score: 4 }, host);
  await queue.member(host.token, { name: 'Late peer' });
  const retry = await queue.ratings(host.token, input, host);
  assert.equal(retry.metadata.rounds.length, 1);
  assert.equal(retry.metadata.rounds[0].myScore, 4);
  assert.deepEqual(retry.metadata.rounds[0].eligibleMemberIds, round.eligibleMemberIds);
  await queue.ratings(host.token, { action: 'reveal', roundId: round.id }, host);
  assert.equal((await queue.ratings(host.token, input, host)).metadata.rounds.length, 2);
});
