import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, readFileSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { startServer } from '../artifacts/gaute-release/server/hosted/index.mjs';
import { makeFunctionReference } from 'convex/server';
import * as social from './integration-social.mjs';
const { credentials, guest } = social;
const root = mkdtempSync(path.join(os.tmpdir(), 'gaute-integration-'));
const service = await startServer({
  host: '127.0.0.1',
  port: 0,
  dataDir: root,
  webDir: path.resolve('artifacts/gaute-release/web'),
  catalogueFile: path.resolve('output/synthetic-catalogue.json'),
  androidReleaseFile: path.join(root, 'play-release.json'),
  updatesDir: path.join(root, 'no-updates'),
});
const base = 'http://127.0.0.1:' + service.server.address().port;
const auth = credentials;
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
  const source = JSON.parse(readFileSync('output/synthetic-catalogue.json', 'utf8'));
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
  const hostGuest = await guest(),
    adaGuest = await guest();
  const creation = await hostGuest.call('prepareCreate');
  const host = await hostGuest.call('create', {}, { name: 'Host QA', preparation: creation });
  const recoveredHost = await hostGuest.call(
    'create',
    {},
    { name: 'Host QA', preparation: creation },
  );
  assert.equal(recoveredHost.token, host.token);
  assert.equal(recoveredHost.memberId, host.memberId);
  await assert.rejects(
    adaGuest.call('create', {}, { name: 'Thief', preparation: creation }),
    'A preparation cannot be claimed by another identity',
  );
  const prepared = await hostGuest.call('prepareJoin', { token: host.token });
  const joinInput = { name: 'Ada', joinToken: prepared.joinToken };
  const ada = await adaGuest.call('member', { token: host.token }, joinInput);
  const recovered = await adaGuest.call('member', { token: host.token }, joinInput);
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
  await hostGuest.call('apply', owner, [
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
  ]);
  const bounded = (await hostGuest.snapshot(owner)).items[0];
  assert.equal(bounded.city, 'helsingborg');
  assert.equal(Object.hasOwn(bounded, 'unexpectedPayload'), false);
  assert.equal(Object.hasOwn(bounded.volumeEstimate, 'unexpectedPayload'), false);
  assert.ok(JSON.stringify(bounded).length < 2048);
  await assert.rejects(
    hostGuest.call('apply', owner, [
      {
        id: 'qa-invalid-note',
        type: 'patch',
        itemId: item.id,
        patch: { note: 'x'.repeat(2001) },
      },
    ]),
    (error) =>
      error.data?.status === 400 && error.data.rejectedOperationIds?.join() === 'qa-invalid-note',
  );
  let view = await hostGuest.act('ratings', owner, {
    action: 'start',
    venueId: item.venueId,
    venueName: item.venue,
  });
  const roundId = view.metadata.rounds[0].id;
  await hostGuest.call('ratings', owner, { action: 'vote', roundId, score: 2 });
  const recoveredRound = await hostGuest.act('ratings', owner, {
    action: 'start',
    venueId: item.venueId,
    venueName: item.venue,
  });
  assert.equal(recoveredRound.metadata.rounds.length, 1);
  assert.equal(recoveredRound.metadata.rounds[0].id, roundId);
  assert.equal(recoveredRound.metadata.rounds[0].myScore, 2);
  view = await adaGuest.snapshot(friend);
  assert.equal(view.metadata.rounds[0].ratings, undefined);
  assert.equal(view.metadata.rounds[0].myScore, undefined);
  assert.ok(!JSON.stringify(view).includes('tokenHash'));
  await assert.rejects(adaGuest.call('ratings', friend, { action: 'reveal', roundId }));
  await adaGuest.call('ratings', friend, { action: 'vote', roundId, score: 5 });
  assert.equal((await hostGuest.snapshot(owner)).metadata.rounds[0].status, 'revealed');
  await assert.rejects(
    adaGuest.call('apply', owner, []),
    'Another identity cannot act with a membership it does not own',
  );
  const { viewToken } = await hostGuest.call('viewShare', owner);
  await assert.rejects(hostGuest.call('apply', { token: viewToken }, []));
  // Actual WebSocket subscriptions and concurrent writes against the isolated
  // Convex deployment, separate from the in-memory domain test harness.
  const clients = [],
    stop = [],
    latencies = [];
  try {
    for (let group = 0; group < 4; group++) {
      const ownerGuest = await guest();
      const owner = await ownerGuest.call('create', {}, { name: 'Load host' });
      const members = [
        { person: ownerGuest, ...owner },
        ...(await Promise.all(
          Array.from({ length: 5 }, async (_, i) => {
            const person = await guest();
            // Each invitation is single-use: its token becomes the new member's.
            const join = await ownerGuest.call('prepareJoin', { token: owner.token });
            const member = await person.call(
              'member',
              { token: owner.token },
              { name: 'Guest ' + i, joinToken: join.joinToken },
            );
            return { person, ...member };
          }),
        )),
      ];
      await ownerGuest.call('apply', auth(owner), [
        { id: 'add', type: 'add', itemId: item.id, item },
      ]);
      for (const member of members) {
        const transport = member.person.live();
        const entry = {
          person: member.person,
          transport,
          token: owner.token,
          memberToken: member.memberToken,
          memberId: member.memberId,
          snapshot: null,
        };
        clients.push(entry);
        stop.push(
          transport.onUpdate(
            makeFunctionReference('groupPrivacy:snapshot'),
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
        const args = { token: c.token, memberToken: c.memberToken };
        await c.person.call('apply', args, input);
        await c.person.call('apply', args, input);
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
        concurrencyRetries: social.conflicts,
        elapsedMs: performance.now() - started,
      }),
    );
  } finally {
    for (const unsubscribe of stop) unsubscribe();
    await Promise.all(clients.map((c) => c.transport.close()));
  }
  const erasable = await hostGuest.call(
    'create',
    {},
    { name: 'Deletion QA', preparation: await hostGuest.call('prepareCreate') },
  );
  await hostGuest.call('apply', auth(erasable), [
    { id: 'erase-add', type: 'add', itemId: item.id, item },
  ]);
  const erase = () => hostGuest.call('deleteMembership', auth(erasable));
  assert.deepEqual(await erase(), { deleted: false, pending: true });
  let erased = false;
  for (let attempt = 0; !erased && attempt < 10; attempt++) {
    const result = await erase();
    erased = result.deleted === true;
    if (!erased) assert.deepEqual(result, { deleted: false, pending: true });
  }
  assert.ok(erased, 'bounded erasure completes across independent transactions');
  assert.deepEqual(await erase(), { deleted: true }, 'a lost final response remains safe to retry');
  await assert.rejects(hostGuest.snapshot(auth(erasable)), (error) => error.data?.status === 404);
  console.log('Compiled hosting and Convex integration passed');
} finally {
  await service.close();
  rmSync(root, { recursive: true, force: true });
}
