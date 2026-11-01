import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, readFileSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { startServer } from '../artifacts/gaute-release/server/hosted/index.mjs';
import { ConvexClient, ConvexHttpClient } from 'convex/browser';
import { makeFunctionReference } from 'convex/server';
const root = mkdtempSync(path.join(os.tmpdir(), 'gaute-integration-'));
const service = await startServer({
  host: '127.0.0.1',
  port: 0,
  dataDir: root,
  webDir: path.resolve('artifacts/gaute-release/web'),
  catalogueFile: path.resolve('src/data/catalogue.json'),
  androidReleaseFile: path.join(root, 'play-release.json'),
  updatesDir: path.join(root, 'no-updates'),
});
const base = 'http://127.0.0.1:' + service.server.address().port;
const client = new ConvexHttpClient(process.env.CONVEX_INTEGRATION_URL || 'http://127.0.0.1:3210');
const call = async (method, args) => {
  const result = await client.mutation(makeFunctionReference('groups:' + method), args);
  if (!['create', 'member', 'viewShare', 'prepareJoin', 'prepareCreate'].includes(method)) {
    const { token, memberToken, adminToken } = args;
    return client.query(makeFunctionReference('groups:snapshot'), {
      token,
      ...(memberToken ? { memberToken } : {}),
      ...(adminToken ? { adminToken } : {}),
    });
  }
  return result;
};
const snapshot = (args) => client.query(makeFunctionReference('groups:snapshot'), args);
const auth = (group) => ({
  token: group.token,
  memberToken: group.memberToken,
  adminToken: group.adminToken,
});
const until = async (predicate) => {
  const deadline = Date.now() + 15000;
  while (!predicate()) {
    assert.ok(Date.now() < deadline, 'Live state did not converge');
    await new Promise((resolve) => setTimeout(resolve, 25));
  }
};
try {
  assert.deepEqual(await (await fetch(base + '/health')).json(), { ok: true });
  const apk = await fetch(base + '/apk', { redirect: 'manual' });
  assert.equal(apk.status, 404);
  assert.equal(apk.headers.get('location'), null);
  assert.equal((await fetch(base + '/android-release')).status, 503);
  writeFileSync(
    path.join(root, 'play-release.json'),
    JSON.stringify({
      packageName: 'dev.stef.gaute',
      track: 'alpha',
      runtimeVersion: '0ac4c5310e30e8ff161253299ab56c63f72c8b1e',
      versionCode: 1051,
      sourceCommit: '2559314a1a221308c761b263b2ed6f99087696e8',
      buildFingerprint: '80c36f6e4ba8009c610a7c345960b9320d5a4615',
      bundleSha256: 'a'.repeat(64),
      releaseLifecycleState: 'RELEASE_LIFECYCLE_STATE_PUBLISHED',
      verifiedAt: '2026-10-22T09:00:00.000Z',
    }),
  );
  assert.deepEqual(await (await fetch(base + '/android-release')).json(), {
    runtimeVersion: '0ac4c5310e30e8ff161253299ab56c63f72c8b1e',
    versionCode: 1051,
  });
  const fullResponse = await fetch(base + '/api/catalogue?full=1&cities=all');
  const full = await fullResponse.json();
  const etag = fullResponse.headers.get('etag');
  assert.ok(etag);
  const unchanged = await fetch(base + '/api/catalogue?full=1&cities=all', {
    headers: { 'If-None-Match': etag },
  });
  assert.equal(unchanged.status, 304);
  assert.equal(unchanged.headers.get('etag'), etag);
  assert.equal(await unchanged.text(), '');
  const source = JSON.parse(readFileSync('src/data/catalogue.json', 'utf8'));
  assert.deepEqual(
    full.venues.map((venue) => ({ id: venue.id, offers: venue.offers.length })),
    source.venues.map((venue) => ({ id: venue.id, offers: venue.offers.length })),
  );
  assert.ok(full.cities.length >= 6);
  const template = readFileSync('artifacts/gaute-release/web/.app-template.html', 'utf8');
  assert.ok(template.includes('<div id="root"></div>'));
  assert.equal((await fetch(base + '/.app-template.html')).status, 404);
  const venueHtml = await (
    await fetch(base + '/venue/' + encodeURIComponent(full.venues[0].id))
  ).text();
  const venueSchema = JSON.parse(
    venueHtml.match(/<script type="application\/ld\+json">([\s\S]*?)<\/script>/)[1],
  );
  assert.equal(venueSchema.name, full.venues[0].name);
  assert.equal(venueSchema['@type'], 'BarOrPub');
  assert.equal((await fetch(base + '/api/live-sse')).status, 404);
  const creation = await call('prepareCreate', {});
  const host = await call('create', { name: 'Host QA', preparation: creation });
  const recoveredHost = await call('create', { name: 'Host QA', preparation: creation });
  assert.equal(recoveredHost.token, host.token);
  assert.equal(recoveredHost.memberId, host.memberId);
  const prepared = await call('prepareJoin', { token: host.token });
  const join = { token: host.token, input: { name: 'Ada', joinToken: prepared.joinToken } };
  const ada = await call('member', join);
  const recovered = await call('member', join);
  assert.equal(recovered.memberToken, ada.memberToken);
  assert.equal(recovered.memberId, ada.memberId);
  assert.equal(recovered.snapshot.metadata.members.length, 2);
  const owner = auth(host),
    friend = { token: host.token, memberToken: ada.memberToken };
  const item = {
    id: 'qa-beer',
    venueId: 'qa-bar',
    venue: 'Test bar',
    beer: 'Pils',
    price: 59,
    ml: 500,
    done: false,
    note: '',
    condition: 'Regular',
    addedAt: '2026-10-19',
    rank: 0,
    city: 'helsingborg',
    currency: 'SEK',
  };
  await call('apply', {
    ...owner,
    input: [
      {
        id: 'qa-add',
        type: 'add',
        itemId: item.id,
        item: {
          ...item,
          unexpectedPayload: 'x'.repeat(800000),
          volumeEstimate: {
            basis: 'Menu photograph',
            confidence: 'low',
            sources: ['https://example.org/photo'],
            alternativesMl: [400],
            unexpectedPayload: 'x'.repeat(800000),
          },
        },
      },
    ],
  });
  const bounded = (await snapshot(owner)).items[0];
  assert.equal(bounded.city, 'helsingborg');
  assert.equal(Object.hasOwn(bounded, 'unexpectedPayload'), false);
  assert.equal(Object.hasOwn(bounded.volumeEstimate, 'unexpectedPayload'), false);
  assert.ok(JSON.stringify(bounded).length < 2048);
  await assert.rejects(
    call('apply', {
      ...owner,
      input: [
        {
          id: 'qa-invalid-note',
          type: 'patch',
          itemId: item.id,
          patch: { note: 'x'.repeat(2001) },
        },
      ],
    }),
    (error) =>
      error.data?.status === 400 && error.data.rejectedOperationIds?.join() === 'qa-invalid-note',
  );
  let view = await call('ratings', {
    ...owner,
    input: { action: 'start', venueId: item.venueId, venueName: item.venue },
  });
  const roundId = view.metadata.rounds[0].id;
  await call('ratings', { ...owner, input: { action: 'vote', roundId, score: 2 } });
  const recoveredRound = await call('ratings', {
    ...owner,
    input: { action: 'start', venueId: item.venueId, venueName: item.venue },
  });
  assert.equal(recoveredRound.metadata.rounds.length, 1);
  assert.equal(recoveredRound.metadata.rounds[0].id, roundId);
  assert.equal(recoveredRound.metadata.rounds[0].myScore, 2);
  view = await snapshot(friend);
  assert.equal(view.metadata.rounds[0].ratings, undefined);
  assert.equal(view.metadata.rounds[0].myScore, undefined);
  assert.ok(!JSON.stringify(view).includes('tokenHash'));
  await assert.rejects(call('ratings', { ...friend, input: { action: 'reveal', roundId } }));
  await call('ratings', { ...friend, input: { action: 'vote', roundId, score: 5 } });
  assert.equal((await snapshot(owner)).metadata.rounds[0].status, 'revealed');
  const { viewToken } = await call('viewShare', owner);
  await assert.rejects(call('apply', { token: viewToken, input: [] }));
  // Actual WebSocket subscriptions and concurrent writes against the isolated
  // Convex deployment, separate from the in-memory domain test harness.
  const clients = [],
    stop = [],
    latencies = [];
  try {
    for (let group = 0; group < 4; group++) {
      const owner = await call('create', { name: 'Load host' });
      const members = [
        owner,
        ...(await Promise.all(
          Array.from({ length: 5 }, (_, i) =>
            call('member', { token: owner.token, input: { name: 'Guest ' + i } }),
          ),
        )),
      ];
      await call('apply', {
        ...auth(owner),
        input: [{ id: 'add', type: 'add', itemId: item.id, item }],
      });
      for (const member of members) {
        const transport = new ConvexClient(
          process.env.CONVEX_INTEGRATION_URL || 'http://127.0.0.1:3210',
        );
        const entry = {
          transport,
          token: owner.token,
          memberToken: member.memberToken,
          memberId: member.memberId,
          snapshot: null,
        };
        clients.push(entry);
        stop.push(
          transport.onUpdate(
            makeFunctionReference('groups:snapshot'),
            { token: entry.token, memberToken: entry.memberToken },
            (value) => {
              entry.snapshot = value;
            },
          ),
        );
      }
    }
    await until(() => clients.every((c) => c.snapshot));
    const started = performance.now();
    await Promise.all(
      clients.map(async (c) => {
        const start = performance.now();
        const input = [
          {
            id: 'count-' + c.memberId,
            type: 'drink',
            itemId: item.id,
            memberId: c.memberId,
            delta: 1,
          },
        ];
        const args = { token: c.token, memberToken: c.memberToken, input };
        await c.transport.mutation(makeFunctionReference('groups:apply'), args);
        await c.transport.mutation(makeFunctionReference('groups:apply'), args);
        latencies.push(performance.now() - start);
      }),
    );
    await until(() =>
      clients.every(
        (c) =>
          Object.values(c.snapshot.items[0].beerCounts || {}).length === 6 &&
          Object.values(c.snapshot.items[0].beerCounts).every((n) => n === 1),
      ),
    );
    latencies.sort((a, b) => a - b);
    console.log(
      JSON.stringify({
        clients: clients.length,
        p95Ms: latencies[Math.ceil(latencies.length * 0.95) - 1],
        elapsedMs: performance.now() - started,
      }),
    );
  } finally {
    for (const unsubscribe of stop) unsubscribe();
    await Promise.all(clients.map((c) => c.transport.close()));
  }
  const erasable = await call('create', {
    name: 'Deletion QA',
    preparation: await call('prepareCreate', {}),
  });
  await call('apply', {
    ...auth(erasable),
    input: [{ id: 'erase-add', type: 'add', itemId: item.id, item }],
  });
  const erase = () =>
    client.mutation(makeFunctionReference('groups:deleteMembership'), auth(erasable));
  assert.deepEqual(await erase(), { deleted: false, pending: true });
  let erased = false;
  for (let attempt = 0; !erased && attempt < 10; attempt++) {
    const result = await erase();
    erased = result.deleted === true;
    if (!erased) assert.deepEqual(result, { deleted: false, pending: true });
  }
  assert.ok(erased, 'bounded erasure completes across independent transactions');
  assert.deepEqual(await erase(), { deleted: true }, 'a lost final response remains safe to retry');
  await assert.rejects(snapshot(auth(erasable)), (error) => error.data?.status === 404);
  console.log('Compiled hosting and Convex integration passed');
} finally {
  await service.close();
  rmSync(root, { recursive: true, force: true });
}
