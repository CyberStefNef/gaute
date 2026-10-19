import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, writeFileSync, rmSync, symlinkSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { SQLiteDatabase } from '../server/hosted/sqlite';
import { startServer, hostedConfig, type HostedConfig } from '../server/hosted';

function fixture() {
  const root = mkdtempSync(path.join(os.tmpdir(), 'gaute-hosted-')),
    webDir = path.join(root, 'web'),
    updatesDir = path.join(root, 'updates'),
    catalogueFile = path.join(root, 'catalogue.json'),
    apkFile = path.join(root, 'gaute-1.1.2.apk');
  mkdirSync(webDir);
  mkdirSync(path.join(webDir, '.well-known'));
  writeFileSync(path.join(webDir, '.well-known/assetlinks.json'), '[]');
  writeFileSync(path.join(webDir, '.well-known/private.json'), 'private');
  writeFileSync(path.join(webDir, '.env'), 'private');
  mkdirSync(path.join(webDir, '_expo/static/js'), { recursive: true });
  mkdirSync(path.join(updatesDir, 'assets'), { recursive: true });
  mkdirSync(path.join(updatesDir, 'runtimes'));
  writeFileSync(path.join(webDir, 'index.html'), '<html>Gaute app</html>');
  writeFileSync(path.join(webDir, '_expo/static/js/app.js'), 'console.log("Gaute")');
  writeFileSync(path.join(root, 'secret.txt'), 'private');
  symlinkSync(path.join(root, 'secret.txt'), path.join(webDir, 'escaped.txt'));
  const catalogue = {
    fetchedAt: '2026-10-16',
    source: 'menu',
    venues: [
      {
        id: 'bar',
        name: 'Oslo Bar',
        address: 'Oslo',
        latitude: 59.91,
        longitude: 10.75,
        offers: [
          {
            id: 'menu',
            beer: 'Pils',
            price: 80,
            ml: 500,
            sourceKind: 'menu',
            condition: 'Regular menu price',
            source: 'https://example.org',
            checkedAt: '2026-10-16',
          },
          {
            id: 'guide',
            beer: 'Guide',
            price: 20,
            ml: 500,
            sourceKind: 'guide',
            condition: 'Regular menu price',
            source: 'https://example.org',
            checkedAt: '2026-10-16',
          },
        ],
      },
    ],
  };
  const seed = JSON.stringify(catalogue, null, 2) + '\n';
  writeFileSync(catalogueFile, seed);
  writeFileSync(apkFile, Buffer.from('0123456789'));
  const manifest = JSON.stringify({
    id: 'update',
    runtimeVersion: '1.1.2',
    launchAsset: { url: 'https://gaute.beer/assets/' + 'a'.repeat(43) + '.hbc' },
  });
  writeFileSync(
    path.join(updatesDir, 'current.json'),
    JSON.stringify({ manifest, signature: 'c2lnbmVk' }),
  );
  writeFileSync(path.join(updatesDir, 'assets', 'a'.repeat(43) + '.hbc'), 'bytecode');
  const config: HostedConfig = {
    host: '127.0.0.1',
    port: 0,
    dataDir: path.join(root, 'data'),
    webDir,
    updatesDir,
    catalogueFile,
    apkFile,
  };
  return {
    root,
    config,
    seed,
    manifest,
    cleanup: () => rmSync(root, { recursive: true, force: true }),
  };
}
test('D1 adapter uses canonical schema, atomic rollback and guarded CAS writes', async () => {
  const db = new SQLiteDatabase(':memory:');
  try {
    assert.equal(
      (await db.prepare('PRAGMA foreign_keys').first<{ foreign_keys: number }>())?.foreign_keys,
      1,
    );
    assert.deepEqual(
      (
        await db
          .prepare("SELECT name FROM sqlite_master WHERE type='table' ORDER BY name")
          .all<{ name: string }>()
      ).results.map((r) => r.name),
      [
        'push_deliveries',
        'push_subscriptions',
        'shared_items',
        'shared_operations',
        'shared_queues',
      ],
    );
    await assert.rejects(
      db.batch([
        db.prepare("INSERT INTO shared_operations VALUES('queue','operation')"),
        db.prepare('INSERT INTO nonexistent VALUES(1)'),
      ]),
    );
    assert.equal(
      await db.prepare('SELECT COUNT(*) AS n FROM shared_operations').first<number>('n'),
      0,
    );
    await db
      .prepare("INSERT INTO shared_queues VALUES('queue',0,'initial','hash','{}','now','now')")
      .run();
    const changed = await db.batch([
      db.prepare(
        "UPDATE shared_queues SET revision=1,mutation_id='winner' WHERE id='queue' AND revision=0",
      ),
      db.prepare(
        "INSERT INTO shared_items SELECT 'queue','beer','{}' WHERE EXISTS(SELECT 1 FROM shared_queues WHERE mutation_id='winner')",
      ),
    ]);
    assert.equal(changed[0].meta.changes, 1);
    const lost = await db.batch([
      db.prepare(
        "UPDATE shared_queues SET revision=1,mutation_id='loser' WHERE id='queue' AND revision=0",
      ),
      db.prepare(
        "INSERT INTO shared_items SELECT 'queue','bad','{}' WHERE EXISTS(SELECT 1 FROM shared_queues WHERE mutation_id='loser')",
      ),
    ]);
    assert.equal(lost[0].meta.changes, 0);
    assert.equal(lost[1].meta.changes, 0);
    assert.deepEqual(await db.prepare('SELECT id FROM shared_items').raw(), [['beer']]);
  } finally {
    db.close();
  }
});
test('HTTP static boundaries, exact catalogue, ranges and OTA retain protocols', async () => {
  const f = fixture(),
    service = await startServer(f.config),
    address = service.server.address();
  assert.ok(address && typeof address === 'object');
  const base = 'http://127.0.0.1:' + address.port;
  try {
    assert.deepEqual(await (await fetch(base + '/health')).json(), { ok: true });
    const full = await (await fetch(base + '/api/catalogue?full=1')).text();
    assert.equal(
      createHash('sha256').update(full).digest('hex'),
      createHash('sha256').update(f.seed).digest('hex'),
    );
    const catalogue = await (await fetch(base + '/api/catalogue')).json();
    assert.deepEqual(
      catalogue.venues[0].offers.map((o: { id: string }) => o.id),
      ['menu'],
    );
    for (const route of [
      '/',
      '/join',
      '/route',
      '/queue-map',
      '/venue/bar',
      '/account',
      '/about',
      '/directory',
    ])
      assert.equal(await (await fetch(base + route)).text(), '<html>Gaute app</html>');
    const assetlinks = await fetch(base + '/.well-known/assetlinks.json');
    assert.equal(assetlinks.status, 200);
    assert.match(assetlinks.headers.get('content-type') || '', /^application\/json/);
    assert.deepEqual(await assetlinks.json(), []);
    rmSync(path.join(f.config.webDir, '.well-known/assetlinks.json'));
    symlinkSync(
      path.join(f.root, 'secret.txt'),
      path.join(f.config.webDir, '.well-known/assetlinks.json'),
    );
    assert.equal(
      (await fetch(base + '/.well-known/assetlinks.json')).status,
      404,
      'Whitelisted assetlinks must still reject escaping symlinks',
    );
    for (const route of [
      '/.env',
      '/.well-known/private.json',
      '/.well-known/../.env',
      '/unknown',
      '/escaped.txt',
      '/%2e%2e%2fsecret.txt',
      '/%00',
      '/assets/..%2fsecret.txt',
    ])
      assert.equal((await fetch(base + route)).status, 404, route);
    const asset = await fetch(base + '/_expo/static/js/app.js');
    assert.match(asset.headers.get('cache-control') || '', /immutable/);
    assert.match(asset.headers.get('content-type') || '', /javascript/);
    for (const [range, status, text] of [
      ['bytes=2-5', 206, '2345'],
      ['bytes=-3', 206, '789'],
      ['bytes=8-', 206, '89'],
      ['bytes=9-99', 206, '9'],
    ] as const) {
      const response = await fetch(base + '/apk', { headers: { Range: range } });
      assert.equal(response.status, status);
      assert.equal(await response.text(), text);
    }
    assert.equal((await fetch(base + '/apk', { headers: { Range: 'bytes=99-' } })).status, 416);
    assert.equal((await fetch(base + '/apk', { headers: { Range: 'bytes=-0' } })).status, 416);
    const apk = await fetch(base + '/apk', { method: 'HEAD' });
    assert.equal(apk.headers.get('content-length'), '10');
    assert.equal(await apk.text(), '');
    assert.match(apk.headers.get('content-disposition') || '', /gaute-1.1.2.apk/);
    const update = await fetch(base + '/updates', {
      headers: { 'expo-platform': 'android', 'expo-runtime-version': '1.1.2' },
    });
    assert.equal(await update.text(), f.manifest);
    assert.match(update.headers.get('expo-signature') || '', /c2lnbmVk/);
    assert.equal(update.headers.get('expo-protocol-version'), '1');
    assert.equal(
      (
        await fetch(base + '/updates', {
          headers: { 'expo-platform': 'android', 'expo-runtime-version': 'other' },
        })
      ).status,
      204,
    );
    assert.equal((await fetch(base + '/updates')).status, 406);
    const ota = await fetch(base + '/assets/' + 'a'.repeat(43) + '.hbc');
    assert.equal(await ota.text(), 'bytecode');
    assert.match(ota.headers.get('cache-control') || '', /immutable/);
    // Persistent data is not under the static root.
    assert.equal((await fetch(base + '/queues.sqlite')).status, 404);
  } finally {
    await service.close();
    f.cleanup();
  }
});
test('HTTP preserves concurrent edits, private ratings and viewer presence over a cancellable live stream', async () => {
  const f = fixture(),
    service = await startServer(f.config),
    address = service.server.address();
  assert.ok(address && typeof address === 'object');
  const base = 'http://127.0.0.1:' + address.port;
  type Auth = { token?: string; memberToken?: string; adminToken?: string };
  async function request(route: string, data?: unknown, auth: Auth = {}, status = 200) {
    const response = await fetch(base + route, {
      method: data === undefined ? 'GET' : 'POST',
      headers: {
        'Content-Type': 'application/json',
        ...(auth.token ? { Authorization: 'Bearer ' + auth.token } : {}),
        ...(auth.memberToken ? { 'X-Queue-Member': auth.memberToken } : {}),
        ...(auth.adminToken ? { 'X-Queue-Admin': auth.adminToken } : {}),
      },
      ...(data === undefined ? {} : { body: JSON.stringify(data) }),
    });
    const value = await response.json();
    assert.equal(response.status, status, JSON.stringify(value));
    return value;
  }
  const controller = new AbortController();
  try {
    const host = await request('/api/queues', { name: 'Gaute' }, {}, 201),
      friend = {
        token: host.token,
        ...(await request('/api/members', { name: 'Friend' }, { token: host.token })),
      };
    const item = {
      id: 'beer',
      venueId: 'bar',
      venue: 'Oslo Bar',
      beer: 'Pils',
      price: 80,
      ml: 500,
      done: false,
      note: '',
      condition: 'Regular menu price',
      source: 'https://example.org',
      addedAt: '2026-10-16',
      rank: 0,
    };
    await request(
      '/api/queue',
      { operations: [{ id: 'add', type: 'add', itemId: 'beer', item }] },
      host,
    );
    await Promise.all([
      request(
        '/api/queue',
        { operations: [{ id: 'done', type: 'patch', itemId: 'beer', patch: { done: true } }] },
        host,
      ),
      request(
        '/api/queue',
        { operations: [{ id: 'note', type: 'patch', itemId: 'beer', patch: { note: 'Outside' } }] },
        friend,
      ),
    ]);
    const both = await request('/api/queue', undefined, host);
    assert.equal(both.items[0].done, true);
    assert.equal(both.items[0].note, 'Outside');
    const { viewToken } = await request('/api/share', {}, host),
      view = { token: viewToken };
    const stream = await fetch(base + '/api/live-sse', {
      headers: { Authorization: 'Bearer ' + viewToken },
      signal: controller.signal,
    });
    assert.equal(stream.status, 200);
    assert.match(stream.headers.get('content-type') || '', /text\/event-stream/);
    const reader = stream.body!.getReader();
    let text = '';
    const decoder = new TextDecoder();
    const next = async (predicate: (s: Record<string, unknown>) => boolean) => {
      for (;;) {
        let boundary;
        while ((boundary = text.indexOf('\n\n')) >= 0) {
          const frame = text.slice(0, boundary);
          text = text.slice(boundary + 2);
          if (frame.startsWith('event: snapshot\n')) {
            const state = JSON.parse(frame.slice(frame.indexOf('data: ') + 6));
            if (predicate(state)) return state;
          }
        }
        const value = await reader.read();
        assert.equal(value.done, false);
        text += decoder.decode(value.value, { stream: true });
      }
    };
    assert.equal((await next(() => true)).access, 'view');
    const changed = await request('/api/presence', { venueId: 'bar' }, friend);
    const pushed = await next((s) => s.revision === changed.revision);
    assert.equal(pushed.metadata.currentVenueName, 'Oslo Bar');
    const vote = await request(
        '/api/ratings',
        { action: 'start', venueId: 'bar', venueName: 'Oslo Bar' },
        host,
      ),
      roundId = vote.metadata.rounds[0].id;
    await request('/api/ratings', { action: 'vote', roundId, score: 5 }, host);
    const privateView = await request('/api/queue', undefined, { ...host, token: viewToken });
    assert.equal(privateView.metadata.rounds[0].myScore, undefined);
    assert.equal(privateView.metadata.rounds[0].ratings, undefined);
    assert.equal(JSON.stringify(privateView).includes(host.token), false);
    for (const [route, data] of [
      ['/api/members', { name: 'Viewer' }],
      ['/api/queue', { operations: [] }],
      ['/api/presence', { venueId: null }],
      ['/api/share', {}],
      ['/api/ratings', { action: 'vote', roundId, score: 1 }],
      ['/api/routes', { action: 'remove', id: 'none' }],
    ])
      await request(route as string, data, { ...host, token: viewToken }, 403);
    await request(
      '/api/queue',
      { operations: [{ id: 'done', type: 'patch', itemId: 'beer', patch: { done: true } }] },
      host,
    );
    assert.equal((await request('/api/queue', undefined, host)).items[0].note, 'Outside');
    const oversized = await fetch(base + '/api/queues', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ name: 'x'.repeat(70000) }),
    });
    assert.equal(oversized.status, 413);
    const chunks = new ReadableStream({
      start(c) {
        for (let i = 0; i < 20; i++) c.enqueue(new TextEncoder().encode('x'.repeat(4096)));
        c.close();
      },
    });
    const chunked = await fetch(base + '/api/queues', {
      method: 'POST',
      body: chunks,
      duplex: 'half',
    } as RequestInit);
    assert.equal(chunked.status, 413);
    controller.abort();
    await reader.cancel().catch(() => {});
    assert.equal((await request('/api/queue', undefined, view)).access, 'view');
  } finally {
    controller.abort();
    await service.close();
    f.cleanup();
  }
});
test('configuration rejects relative persistent paths', () => {
  assert.throws(() => hostedConfig({ GAUTE_DATA_DIR: 'relative' }), /absolute path/);
  assert.throws(() => hostedConfig({ GAUTE_PORT: 'bad' }), /valid port/);
  assert.equal(hostedConfig({}).port, 4790);
  assert.equal(hostedConfig({}).host, '127.0.0.1');
});

test('source-less imported beers sync and old source links stay private without rewriting stored queues', async () => {
  const f = fixture(),
    service = await startServer(f.config),
    address = service.server.address();
  assert.ok(address && typeof address === 'object');
  const base = 'http://127.0.0.1:' + address.port;
  try {
    const host = await (
      await fetch(base + '/api/queues', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ name: 'Host' }),
      })
    ).json();
    const headers = {
      Authorization: 'Bearer ' + host.token,
      'Content-Type': 'application/json',
      'X-Queue-Member': host.memberToken,
    };
    const item = {
      id: 'imported',
      venueId: 'bar',
      venue: 'Bar',
      beer: 'Pils',
      price: 99,
      ml: 500,
      done: false,
      note: 'Keep this note',
      condition: 'Regular',
      sourceKind: 'imported',
      addedAt: '2026-10-16',
      rank: 0,
    };
    const operations = [
      { id: 'add-imported', itemId: item.id, type: 'add', item },
      {
        id: 'add-prior',
        itemId: 'prior',
        type: 'add',
        item: {
          ...item,
          id: 'prior',
          rank: 1,
          sourceKind: 'guide',
          source: 'https://old-import.example/bar',
        },
      },
      {
        id: 'add-menu',
        itemId: 'menu',
        type: 'add',
        item: {
          ...item,
          id: 'menu',
          rank: 2,
          sourceKind: 'menu',
          source: 'https://venue.example/menu.pdf',
        },
      },
    ];
    const result = await fetch(base + '/api/queue', {
      method: 'POST',
      headers,
      body: JSON.stringify({ operations }),
    });
    assert.equal(result.status, 200);
    const snapshot = await result.json();
    assert.equal(snapshot.items.length, 3);
    assert.equal(snapshot.items[0].note, item.note);
    assert.equal(snapshot.items[0].source, undefined);
    assert.equal(snapshot.items[1].source, undefined);
    assert.equal(snapshot.items[1].sourceKind, 'imported');
    assert.equal(snapshot.items[2].source, 'https://venue.example/menu.pdf');
    const row = await service.app.db
      .prepare("SELECT value FROM shared_items WHERE id='prior'")
      .first<{ value: string }>();
    assert.equal(JSON.parse(row!.value).source, 'https://old-import.example/bar');
    const reloaded = await (await fetch(base + '/api/queue', { headers })).json(),
      prior = reloaded.items.find((item: { id: string }) => item.id === 'prior');
    assert.equal(prior.source, undefined);
    assert.equal(prior.price, 99);
  } finally {
    await service.close();
    f.cleanup();
  }
});

test('personal check-ins are authenticated, independent of the meeting point, and safe for viewers', async () => {
  const f = fixture(),
    service = await startServer(f.config),
    address = service.server.address();
  assert.ok(address && typeof address === 'object');
  const base = 'http://127.0.0.1:' + address.port;
  try {
    const request = async (
      route: string,
      data: unknown,
      auth: { token?: string; memberToken?: string; adminToken?: string } = {},
      status = 200,
    ) => {
      const r = await fetch(base + route, {
        method: data === undefined ? 'GET' : 'POST',
        headers: {
          'Content-Type': 'application/json',
          ...(auth.token ? { Authorization: 'Bearer ' + auth.token } : {}),
          ...(auth.memberToken ? { 'X-Queue-Member': auth.memberToken } : {}),
          ...(auth.adminToken ? { 'X-Queue-Admin': auth.adminToken } : {}),
        },
        ...(data === undefined ? {} : { body: JSON.stringify(data) }),
      });
      assert.equal(r.status, status);
      return r.json();
    };
    const host = await request('/api/queues', { name: 'Gaute' }, {}, 201),
      friend = {
        token: host.token,
        ...(await request('/api/members', { name: 'Ingrid' }, { token: host.token })),
      };
    const beers = ['bar', 'other'].map((venueId, rank) => ({
      id: venueId,
      venueId,
      venue: venueId === 'bar' ? 'Oslo Bar' : 'Other Bar',
      beer: 'Pils',
      price: 80,
      ml: 500,
      done: false,
      note: '',
      condition: 'Regular',
      sourceKind: 'menu',
      source: 'https://example.org',
      addedAt: new Date().toISOString(),
      rank,
    }));
    await request(
      '/api/queue',
      { operations: beers.map((item) => ({ id: item.id, itemId: item.id, type: 'add', item })) },
      host,
    );
    await request('/api/presence', { venueId: 'bar' }, host);
    let snapshot = await request(
      '/api/presence',
      { venueId: 'other', scope: 'member', memberId: host.memberId },
      friend,
    );
    let person = snapshot.metadata.members.find((m: { id: string }) => m.id === friend.memberId);
    assert.equal(person.checkedInVenueId, 'other');
    assert.equal(person.checkedInVenueName, 'Other Bar');
    assert.ok(Number.isFinite(Date.parse(person.checkedInAt)));
    assert.equal(
      snapshot.metadata.members.find((m: { id: string }) => m.id === host.memberId)
        .checkedInVenueId,
      undefined,
    );
    assert.equal(snapshot.metadata.currentVenueId, 'bar');
    assert.equal(snapshot.metadata.rounds.length, 0);
    const { viewToken } = await request('/api/share', {}, host),
      viewer = { ...host, token: viewToken };
    const view = await request('/api/queue', undefined, viewer);
    assert.equal(
      view.metadata.members.find((m: { id: string }) => m.id === friend.memberId).checkedInVenueId,
      'other',
    );
    assert.equal(JSON.stringify(view).includes(friend.memberToken), false);
    assert.equal(JSON.stringify(view).includes('tokenHash'), false);
    await request('/api/presence', { venueId: 'bar', scope: 'member' }, viewer, 403);
    await request('/api/presence', { venueId: 'bar', scope: 'member' }, { token: host.token }, 403);
    await request('/api/presence', { venueId: 'missing', scope: 'member' }, friend, 400);
    await request('/api/presence', { venueId: 'bar', scope: 'unknown' }, friend, 400);
    snapshot = await request('/api/presence', { venueId: null, scope: 'member' }, friend);
    person = snapshot.metadata.members.find((m: { id: string }) => m.id === friend.memberId);
    assert.equal(person.checkedInVenueId, undefined);
    assert.equal(person.checkedInAt, undefined);
    assert.equal(snapshot.metadata.currentVenueId, 'bar');
    await request('/api/presence', { venueId: 'bar', scope: 'member' }, host);
    snapshot = await request('/api/presence', { venueId: null }, friend);
    assert.equal(snapshot.metadata.currentVenueId, undefined);
    assert.equal(
      snapshot.metadata.members.find((m: { id: string }) => m.id === host.memberId)
        .checkedInVenueId,
      'bar',
    );
  } finally {
    await service.close();
    f.cleanup();
  }
});

test('Hono preserves CORS and method handling while Valibot rejects malformed payloads without mutations', async () => {
  const f = fixture(),
    service = await startServer(f.config);
  const address = service.server.address();
  assert.ok(address && typeof address === 'object');
  const base = 'http://127.0.0.1:' + address.port;
  try {
    const preflight = await fetch(base + '/api/queue', {
      method: 'OPTIONS',
      headers: {
        Origin: 'https://client.example',
        'Access-Control-Request-Method': 'POST',
        'Access-Control-Request-Headers': 'authorization,x-queue-member',
      },
    });
    assert.equal(preflight.status, 204);
    assert.equal(preflight.headers.get('access-control-allow-origin'), '*');
    assert.match(preflight.headers.get('access-control-allow-headers') || '', /X-Queue-Member/i);
    assert.equal((await fetch(base + '/updates', { method: 'OPTIONS' })).status, 204);
    for (const route of ['/health', '/api/catalogue']) {
      const head = await fetch(base + route, { method: 'HEAD' });
      assert.equal(head.status, 200);
      assert.equal(await head.text(), '');
    }
    assert.equal((await fetch(base + '/api/live-sse', { method: 'HEAD' })).status, 405);
    assert.equal((await fetch(base + '/api/catalogue', { method: 'POST' })).status, 405);
    const malformed = await fetch(base + '/api/queues', { method: 'POST', body: '{' });
    assert.equal(malformed.status, 400);
    assert.deepEqual(await malformed.json(), { error: 'Invalid JSON' });
    const host = await (
      await fetch(base + '/api/queues', {
        method: 'POST',
        body: JSON.stringify({ name: ' Host ' }),
      })
    ).json();
    assert.equal(host.snapshot.metadata.members[0].name, 'Host');
    const headers = {
      Authorization: 'Bearer ' + host.token,
      'X-Queue-Member': host.memberToken,
      'X-Queue-Admin': host.adminToken,
      'Content-Type': 'application/json',
    };
    for (const [route, payload] of [
      ['/api/queues', null],
      ['/api/members', []],
      ['/api/members', { name: 123 }],
      ['/api/queue', { operations: {} }],
      [
        '/api/queue',
        { operations: [{ id: 'bad', type: 'patch', itemId: 'beer', patch: { price: 1 } }] },
      ],
      ['/api/ratings', null],
      ['/api/ratings', { action: 'vote', roundId: 'test', score: '5' }],
      ['/api/routes', { action: 'save', id: 'test', name: 'Walk', plan: {} }],
      ['/api/presence', { scope: 'travel', venueId: 'bar', etaMinutes: '15' }],
      ['/api/notifications', { action: 'subscribe', pushToken: false }],
      ['/api/notifications', { action: 'read', revision: -1 }],
      ['/api/payment-rounds', { action: 'unexpected' }],
    ] as const) {
      const response = await fetch(base + route, {
        method: 'POST',
        headers,
        body: JSON.stringify(payload),
      });
      assert.equal(response.status, 400, route + ': ' + JSON.stringify(payload));
      assert.equal(response.headers.get('access-control-allow-origin'), '*');
      assert.equal(response.headers.get('cache-control'), 'no-store');
    }
    assert.equal(
      (await (await fetch(base + '/api/queue', { headers })).json()).revision,
      host.snapshot.revision,
    );
    const point = { id: 'a', name: 'Oslo', latitude: 59.91, longitude: 10.75 };
    const walk = {
      distance: 0,
      duration: 0,
      coordinates: [
        [10.75, 59.91],
        [10.75, 59.91],
      ],
    };
    const plan = {
      start: point,
      end: point,
      stops: [],
      walk,
      direct: walk,
      considered: 0,
      requestedStops: 1,
      maxExtraSeconds: 0,
      padding: 'x'.repeat(70000),
    };
    const saved = await fetch(base + '/api/routes', {
      method: 'POST',
      headers,
      body: JSON.stringify({ action: 'save', id: 'larger-route', name: 'Walk', plan }),
    });
    assert.equal(saved.status, 200, 'Routes retain their larger upload allowance');
    assert.equal((await saved.json()).metadata.routes.length, 1);
    const tooLarge = await fetch(base + '/api/routes', {
      method: 'POST',
      headers,
      body: JSON.stringify({
        action: 'save',
        id: 'oversized',
        name: 'Walk',
        plan: { ...plan, padding: 'x'.repeat(270000) },
      }),
    });
    assert.equal(tooLarge.status, 413);
    assert.equal(
      (await (await fetch(base + '/api/queue', { headers })).json()).metadata.routes.length,
      1,
    );
  } finally {
    await service.close();
    f.cleanup();
  }
});
