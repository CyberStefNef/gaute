import { createHash } from 'node:crypto';
import assert from 'node:assert/strict';
import { readFileSync, mkdtempSync, rmSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
const directory = process.env.QUEUE_TEST_BASE
  ? undefined
  : mkdtempSync(path.join(os.tmpdir(), 'gaute-integration-'));
const service = directory
  ? await (
      await import('../artifacts/gaute-release/server/hosted/index.mjs')
    ).startServer({
      host: '127.0.0.1',
      port: 0,
      dataDir: directory,
      webDir: path.resolve('artifacts/gaute-release/web'),
      catalogueFile: path.resolve('src/data/catalogue.json'),
      apkFile: path.resolve('artifacts/gaute-release/gaute.apk'),
      updatesDir: path.resolve('updates'),
    })
  : undefined;
const base = process.env.QUEUE_TEST_BASE || 'http://127.0.0.1:' + service.server.address().port;
try {
  async function request(path, body, auth = {}, status = 200) {
    const r = await fetch(base + path, {
      method: body === undefined ? 'GET' : 'POST',
      headers: {
        'Content-Type': 'application/json',
        ...(auth.token ? { Authorization: 'Bearer ' + auth.token } : {}),
        ...(auth.memberToken ? { 'X-Queue-Member': auth.memberToken } : {}),
        ...(auth.adminToken ? { 'X-Queue-Admin': auth.adminToken } : {}),
      },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    });
    const data = await r.json();
    assert.equal(r.status, status, JSON.stringify(data));
    return data;
  }
  const fullResponse = await fetch(base + '/api/catalogue?full=1');
  assert.equal(fullResponse.status, 200);
  const full = await fullResponse.text();
  assert.equal(
    createHash('sha256').update(full).digest('hex'),
    createHash('sha256')
      .update(readFileSync(new URL('../src/data/catalogue.json', import.meta.url)))
      .digest('hex'),
  );
  const host = await request('/api/queues', { name: 'Host QA' }, {}, 201);
  assert.equal(host.snapshot.metadata.members[0].name, 'Host QA');
  const invite = { token: host.token },
    ada = await request('/api/members', { name: 'Ada' }, invite),
    ben = await request('/api/members', { name: 'Ben' }, invite),
    a = { ...invite, memberToken: ada.memberToken },
    b = { ...invite, memberToken: ben.memberToken };
  const item = {
    id: 'qa-beer',
    venueId: 'qa-bar',
    venue: 'Oslo test bar',
    beer: 'Pils',
    price: 59,
    ml: 500,
    done: false,
    note: '',
    condition: 'Regular menu price',
    source: 'https://example.org',
    addedAt: new Date().toISOString(),
    rank: 0,
  };
  await request(
    '/api/queue',
    { operations: [{ id: 'qa-add', type: 'add', itemId: item.id, item }] },
    host,
  );
  let s = await request(
      '/api/ratings',
      { action: 'start', venueId: item.venueId, venueName: item.venue },
      host,
    ),
    round = s.metadata.rounds.at(-1);
  assert.equal(round.eligibleMemberIds.length, 3);
  s = await request('/api/ratings', { action: 'vote', roundId: round.id, score: 2 }, host);
  assert.equal(s.metadata.rounds.at(-1).myScore, 2);
  assert.equal(s.metadata.rounds.at(-1).ratings, undefined);
  const privateView = await request('/api/queue', undefined, a);
  assert.equal(privateView.metadata.rounds.at(-1).myScore, undefined);
  assert.equal(privateView.metadata.rounds.at(-1).ratings, undefined);
  assert.equal(JSON.stringify(privateView).includes('tokenHash'), false);
  assert.equal(JSON.stringify(privateView).includes('scores'), false);
  await request('/api/ratings', { action: 'reveal', roundId: round.id }, b, 403);
  await request(
    '/api/ratings',
    { action: 'reveal', roundId: round.id },
    { ...b, adminToken: ada.memberToken },
    403,
  );
  await request('/api/ratings', { action: 'vote', roundId: round.id, score: 5 }, a);
  s = await request('/api/ratings', { action: 'vote', roundId: round.id, score: 4 }, b);
  assert.equal(s.metadata.rounds.at(-1).status, 'revealed');
  assert.deepEqual(
    s.metadata.rounds
      .at(-1)
      .ratings.map((v) => v.score)
      .sort(),
    [2, 4, 5],
  );
  s = await request(
    '/api/ratings',
    { action: 'start', venueId: item.venueId, venueName: item.venue },
    host,
  );
  round = s.metadata.rounds.at(-1);
  await request('/api/ratings', { action: 'vote', roundId: round.id, score: 3 }, a);
  s = await request('/api/ratings', { action: 'reveal', roundId: round.id }, host);
  assert.equal(s.metadata.rounds.at(-1).ratings.length, 1);
  await Promise.all([
    request(
      '/api/queue',
      {
        operations: [
          { id: 'qa-note', type: 'patch', itemId: item.id, patch: { note: 'Concurrent note' } },
        ],
      },
      a,
    ),
    request(
      '/api/queue',
      { operations: [{ id: 'qa-done', type: 'patch', itemId: item.id, patch: { done: true } }] },
      b,
    ),
  ]);
  s = await request('/api/queue', undefined, host);
  assert.equal(s.items[0].done, true);
  assert.equal(s.items[0].note, 'Concurrent note');
  const revision = s.revision;
  await request(
    '/api/queue',
    {
      operations: [
        { id: 'qa-note', type: 'patch', itemId: item.id, patch: { note: 'Concurrent note' } },
      ],
    },
    a,
  );
  assert.equal((await request('/api/queue', undefined, host)).revision, revision);
  const start = { id: 'a', name: 'Oslo S', latitude: 59.911, longitude: 10.752 },
    end = { id: 'b', name: 'Nationaltheatret', latitude: 59.915, longitude: 10.731 },
    walk = {
      distance: 1500,
      duration: 1200,
      coordinates: [
        [10.752, 59.911],
        [10.74, 59.914],
        [10.731, 59.915],
      ],
    },
    plan = {
      start,
      end,
      stops: [],
      walk,
      direct: walk,
      considered: 0,
      requestedStops: 3,
      maxExtraSeconds: 600,
    };
  await request('/api/routes', { action: 'save', id: 'route-bad', name: 'Bad', plan: {} }, a, 400);
  s = await request(
    '/api/routes',
    { action: 'save', id: 'qa-route', name: 'Evening walk', plan },
    a,
  );
  assert.equal(s.metadata.routes.length, 1);
  assert.deepEqual(s.metadata.routes[0].plan.walk.coordinates, walk.coordinates);
  // Exercise the compiled service on its isolated database with 24 live clients
  // and concurrent group writes. This is a bounded regression baseline, not a
  // production capacity claim. External test targets retain the smaller suite.
  let load;
  if (service) {
    const clients = [],
      connections = [],
      latencies = [];
    for (let group = 0; group < 4; group++) {
      const owner = await request('/api/queues', { name: 'Load host' }, {}, 201);
      const guests = await Promise.all(
        Array.from({ length: 5 }, (_, i) =>
          request('/api/members', { name: 'Guest ' + i }, { token: owner.token }),
        ),
      );
      const members = [owner, ...guests.map((guest) => ({ ...guest, token: owner.token }))];
      assert.equal(
        new Set(members.map((member) => member.memberId)).size,
        6,
        'Load clients need distinct member identities',
      );
      await request(
        '/api/queue',
        { operations: [{ id: 'load-add', type: 'add', itemId: item.id, item }] },
        owner,
      );
      clients.push(...members);
    }
    const started = performance.now();
    try {
      await Promise.all(
        clients.map(async (client) => {
          const controller = new AbortController();
          const response = await fetch(base + '/api/live-sse', {
            headers: {
              Authorization: 'Bearer ' + client.token,
              'X-Queue-Member': client.memberToken,
            },
            signal: AbortSignal.any([controller.signal, AbortSignal.timeout(10000)]),
          });
          assert.equal(response.status, 200);
          const reader = response.body.getReader();
          connections.push({ controller, reader });
        }),
      );
      const timed = async (route, payload, client) => {
        const start = performance.now();
        try {
          return await request(route, payload, client);
        } finally {
          latencies.push(performance.now() - start);
        }
      };
      await Promise.all(
        clients.map((client) =>
          timed(
            '/api/queue',
            {
              operations: [
                {
                  id: 'load-drink-' + client.memberId,
                  type: 'drink',
                  itemId: item.id,
                  memberId: client.memberId,
                  delta: 1,
                },
              ],
            },
            client,
          ),
        ),
      );
      for (let wave = 0; wave < 4; wave++) {
        const snapshots = await Promise.all(
          clients.map((client) => timed('/api/queue', undefined, client)),
        );
        for (const snapshot of snapshots) {
          assert.deepEqual(Object.values(snapshot.items[0].beerCounts).sort(), [1, 1, 1, 1, 1, 1]);
          assert.equal(JSON.stringify(snapshot).includes('tokenHash'), false);
        }
      }
      await Promise.all(
        connections.map(async ({ reader }) => {
          const decoder = new TextDecoder();
          let pending = '';
          for (;;) {
            const { value, done } = await reader.read();
            assert.equal(
              done,
              false,
              'Live connection ended before delivering the concurrent changes',
            );
            pending += decoder.decode(value, { stream: true });
            let boundary;
            while ((boundary = pending.indexOf('\n\n')) >= 0) {
              const frame = pending.slice(0, boundary);
              pending = pending.slice(boundary + 2);
              const data = frame.split('\n').find((line) => line.startsWith('data: '));
              if (!data) continue;
              const snapshot = JSON.parse(data.slice(6));
              const counts = snapshot.items[0]?.beerCounts || {};
              if (Object.values(counts).reduce((sum, count) => sum + count, 0) === 6) return;
            }
          }
        }),
      );
      latencies.sort((a, b) => a - b);
      const percentile = (p) => Number(latencies[Math.ceil(latencies.length * p) - 1].toFixed(2));
      load = {
        clients: clients.length,
        groups: 4,
        requests: latencies.length,
        p50Ms: percentile(0.5),
        p95Ms: percentile(0.95),
        maxMs: percentile(1),
        elapsedMs: Math.round(performance.now() - started),
        processRssMiB: Math.round(process.memoryUsage().rss / 1024 ** 2),
      };
    } finally {
      for (const { controller } of connections) controller.abort();
      await Promise.all(connections.map(({ reader }) => reader.cancel().catch(() => {})));
    }
  }
  const checks = [
    'complete public catalogue matches the source seed',
    'three member group',
    'private scores absent from other/anonymous payloads',
    'creator-only reveal rejects member/forgery',
    'automatic reveal after all votes',
    'creator early reveal',
    'concurrent queue fields preserved',
    'operation retries idempotent',
    'invalid route rejected',
    'saved route persisted',
  ];
  console.log(JSON.stringify({ passed: true, checks, load }));
} finally {
  await service?.close();
  if (directory) rmSync(directory, { recursive: true, force: true });
}
