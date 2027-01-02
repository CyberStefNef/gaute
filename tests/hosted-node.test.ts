import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  mkdtempSync,
  mkdirSync,
  writeFileSync,
  rmSync,
  symlinkSync,
  renameSync,
  readFileSync,
  statSync,
  utimesSync,
} from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { startServer, createHostedApp, hostedConfig, type HostedConfig } from '../server/hosted';
import { PacketCache } from '../server/hosted/packet-cache';
import { APP_PATHS } from '../src/lib/navigation';
import { BOOTSTRAP_CITIES } from '../src/lib/cities';
import { clientCatalogue } from '../src/lib/client-catalogue';

const PLAY_RUNTIME = '0ac4c5310e30e8ff161253299ab56c63f72c8b1e';
const playRecord = {
  packageName: 'dev.stef.gaute',
  track: 'alpha',
  runtimeVersion: PLAY_RUNTIME,
  buildFingerprint: '80c36f6e4ba8009c610a7c345960b9320d5a4615',
  versionCode: 1051,
  sourceCommit: '2559314a1a221308c761b263b2ed6f99087696e8',
  bundleSha256: 'a'.repeat(64),
  releaseLifecycleState: 'RELEASE_LIFECYCLE_STATE_PUBLISHED',
  verifiedAt: '2026-10-22T09:00:00.000Z',
};

function fixture() {
  const root = mkdtempSync(path.join(os.tmpdir(), 'gaute-hosted-')),
    webDir = path.join(root, 'web'),
    updatesDir = path.join(root, 'updates'),
    catalogueFile = path.join(root, 'catalogue.json'),
    androidReleaseFile = path.join(root, 'play-release.json');
  mkdirSync(webDir);
  mkdirSync(path.join(webDir, '.well-known'));
  writeFileSync(path.join(webDir, '.well-known/assetlinks.json'), '[]');
  writeFileSync(
    path.join(webDir, '.well-known/apple-app-site-association'),
    '{"applinks":{"details":[]}}',
  );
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
  writeFileSync(androidReleaseFile, JSON.stringify(playRecord));
  const manifest = JSON.stringify({
    id: 'update',
    runtimeVersion: PLAY_RUNTIME,
    metadata: { platform: 'android' },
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
    androidReleaseFile,
  };
  return {
    root,
    config,
    seed,
    manifest,
    cleanup: () => rmSync(root, { recursive: true, force: true }),
  };
}

test('catalogue exposes every city by default and supports explicit coverage filters', async () => {
  const f = fixture();
  const seed = JSON.parse(f.seed);
  for (const city of ['lund', 'malmo']) {
    seed.venues.push({
      ...seed.venues[0],
      id: city + '-pub',
      city,
      name: city,
      offers: [{ ...seed.venues[0].offers[0], currency: 'SEK' }],
    });
  }
  writeFileSync(f.config.catalogueFile, JSON.stringify(seed));
  const app = createHostedApp(f.config);
  const get = (query: string) => app.fetch(new Request('https://gaute.test/api/catalogue' + query));
  try {
    for (const projection of ['?full=1', '?full=0']) {
      const defaultCoverage = await (await get(projection)).json();
      assert.deepEqual(
        defaultCoverage.venues.map((venue: { id: string }) => venue.id),
        ['bar', 'lund-pub', 'malmo-pub'],
      );
      const current = await (await get(projection + '&cities=oslo,lund,malmo')).json();
      assert.equal(current.venues.length, 3);
      assert.equal(current.venues[1].city, 'lund');
      assert.equal(current.venues[1].offers[0].currency, 'SEK');
    }
    const all = await (await get('?full=1&cities=all')).json();
    assert.equal(all.venues.length, seed.venues.length);
    assert.deepEqual(
      all.cities.map((city: { id: string }) => city.id),
      Object.keys(BOOTSTRAP_CITIES),
    );
    assert.equal((await get('?full=1&cities=unknown')).status, 400);
    assert.equal((await get('?full=1&cities=')).status, 400);
    const subset = await (await get('?full=1&cities=lund')).json();
    assert.deepEqual(
      subset.venues.map((venue: { city: string }) => venue.city),
      ['lund'],
    );
  } finally {
    app.close();
    f.cleanup();
  }
});

test('the packet cache bounds what it holds by encoded bytes, not by string length', () => {
  // Non-Latin-1 text: three UTF-8 bytes per character, and a two-byte JS string.
  const text = (n: number) => JSON.stringify({ name: 'Ølhall 東京'.repeat(n) });
  const encoded = (n: number) => new TextEncoder().encode(text(n)).byteLength;
  const one = encoded(100) + 'a'.length * 2;
  const cache = new PacketCache(one * 2, 10);
  let builds = 0;
  const get = (key: string) =>
    cache.get(key, () => {
      builds++;
      return text(100);
    });
  const body = get('a');
  assert.equal(new TextDecoder().decode(body), text(100), 'the cached body is exact UTF-8');
  assert.equal(cache.bytes, one, 'held bytes equal the encoded size');
  get('b');
  assert.equal(cache.bytes, one * 2);
  assert.equal(get('a'), body, 'a hit returns the same bytes without building again');
  assert.equal(builds, 2);
  get('c');
  assert.equal(cache.size, 2, 'the least recently used packet (b) is evicted');
  assert.equal(cache.bytes, one * 2, 'eviction subtracts exactly what was added');
  get('b');
  assert.equal(builds, 4);
  // A body larger than the whole bound is served but never retained.
  const small = new PacketCache(10, 10);
  assert.ok(small.get('x', () => text(100)).byteLength > 10);
  assert.equal(small.size, 0);
  assert.equal(small.bytes, 0);
  // Many tiny packets (arbitrary city combinations) are bounded by count too.
  const many = new PacketCache(1024 * 1024, 3);
  for (const key of ['a', 'b', 'c', 'd', 'e']) many.get(key, () => '{}');
  assert.equal(many.size, 3);
  assert.equal(many.bytes, 3 * (2 + 2));
});

test('a running server and existing client discover a new city from atomic data publication', async () => {
  const f = fixture();
  const app = createHostedApp(f.config);
  const get = (cities: string) =>
    app.fetch(new Request('https://gaute.test/api/catalogue?full=1&cities=' + cities));
  const futureCity = {
    ...BOOTSTRAP_CITIES.lund,
    id: 'helsingborg',
    name: 'Helsingborg',
    localName: 'Helsingborg',
    center: { latitude: 56.0465, longitude: 12.6945 },
    bounds: [12.62, 56.0, 12.85, 56.15],
  };
  try {
    const installed = clientCatalogue(await (await get('all')).json());
    assert.equal(installed.venues.length, 1);
    assert.equal((await get('helsingborg')).status, 400);
    const packet = JSON.parse(f.seed);
    packet.venues[0].city = 'oslo';
    packet.cities = [...Object.values(BOOTSTRAP_CITIES), futureCity];
    packet.venues.push({
      ...packet.venues[0],
      id: 'helsingborg-pub',
      name: 'New city pub',
      city: 'helsingborg',
      latitude: futureCity.center.latitude,
      longitude: futureCity.center.longitude,
      // Missing currency comes from this packet; explicit currencies survive.
      offers: [
        { ...packet.venues[0].offers[0] },
        { ...packet.venues[0].offers[0], id: 'foreign-currency', currency: 'DKK' },
      ],
    });
    const previous = statSync(f.config.catalogueFile);
    const pending = f.config.catalogueFile + '.pending';
    writeFileSync(pending, JSON.stringify(packet));
    utimesSync(pending, previous.atime, previous.mtime);
    renameSync(pending, f.config.catalogueFile);
    const refreshed = clientCatalogue(await (await get('all')).json());
    assert.equal(refreshed.venues.length, 2);
    assert.equal(refreshed.cities!.find((city) => city.id === 'helsingborg')?.name, 'Helsingborg');
    assert.equal(refreshed.venues[1].city, 'helsingborg');
    assert.equal(refreshed.venues[1].offers[0].currency, 'SEK');
    assert.equal(refreshed.venues[1].offers[1].currency, 'DKK');
    const subset = await (await get('helsingborg')).json();
    assert.deepEqual(
      subset.venues.map((venue: { id: string }) => venue.id),
      ['helsingborg-pub'],
    );
    assert.equal((await get('not-published')).status, 400);
    const defaultCoverage = await app.fetch(new Request('https://gaute.test/api/catalogue?full=1'));
    assert.equal((await defaultCoverage.json()).venues.length, 2);
  } finally {
    f.cleanup();
  }
});

test('unknown city references cannot silently project into Oslo', () => {
  const f = fixture();
  const packet = JSON.parse(f.seed);
  packet.venues[0].city = 'not-published';
  writeFileSync(f.config.catalogueFile, JSON.stringify(packet));
  try {
    assert.throws(() => createHostedApp(f.config), /Unknown catalogue city/);
    packet.venues[0].city = 'oslo';
    packet.venues[0].offers[0].currency = 'USD';
    writeFileSync(f.config.catalogueFile, JSON.stringify(packet));
    assert.throws(() => createHostedApp(f.config), /Invalid catalogue venue/);
    packet.venues[0].offers[0].currency = null;
    writeFileSync(f.config.catalogueFile, JSON.stringify(packet));
    assert.throws(() => createHostedApp(f.config), /Invalid catalogue venue/);
  } finally {
    f.cleanup();
  }
});

test('live data publication refreshes venue HTML, direct links and the sitemap without a web build', async () => {
  const f = fixture();
  writeFileSync(
    path.join(f.config.webDir, '.app-template.html'),
    readFileSync('public/index.html', 'utf8'),
  );
  mkdirSync(path.join(f.config.webDir, 'venue'));
  writeFileSync(path.join(f.config.webDir, 'venue/bar.html'), '<html>Obsolete static price</html>');
  writeFileSync(path.join(f.config.webDir, 'sitemap.xml'), '<obsolete-static-sitemap />');
  const app = createHostedApp(f.config);
  const get = (route: string) => app.fetch(new Request('https://gaute.test' + route));
  const replace = (packet: unknown) => {
    const pending = f.config.catalogueFile + '.pending';
    writeFileSync(pending, JSON.stringify(packet));
    renameSync(pending, f.config.catalogueFile);
  };
  try {
    const initial = await get('/venue/bar');
    assert.equal(initial.headers.get('cache-control'), 'no-store');
    assert.match(await initial.text(), /80 NOK \/ 500 ml/);
    const packet = JSON.parse(f.seed);
    packet.cities = [
      ...Object.values(BOOTSTRAP_CITIES),
      {
        ...BOOTSTRAP_CITIES.lund,
        id: 'helsingborg',
        name: 'Helsingborg',
      },
    ];
    packet.venues[0].city = 'oslo';
    packet.venues[0].name = 'Corrected bar name';
    packet.venues[0].offers[0].price = 95;
    packet.venues.push({
      ...packet.venues[0],
      city: 'helsingborg',
      id: 'helsingborg-pub',
      name: 'Future city pub',
      offers: [{ ...packet.venues[0].offers[0], price: 42 }],
    });
    replace(packet);
    const added = await get('/venue/helsingborg-pub');
    assert.equal(added.status, 200);
    const addedHtml = await added.text();
    assert.match(addedHtml, /Future city pub — Beer prices in Helsingborg/);
    assert.match(addedHtml, /42 SEK \/ 500 ml/);
    assert.match(addedHtml, /canonical" href="https:\/\/gaute.beer\/venue\/helsingborg-pub/);
    assert.match(addedHtml, /"@type":"BarOrPub","name":"Future city pub"/);
    for (const route of [
      '/venue/bar',
      '/venue/bar/',
      '/venue/bar.html',
      '/venue/bar.html/',
      '/venue//bar.html',
      '/venue%2Fbar.html',
      '//venue/bar.html',
    ]) {
      const corrected = await (await get(route)).text();
      assert.match(corrected, /Corrected bar name/);
      assert.match(corrected, /95 NOK \/ 500 ml/);
      assert.doesNotMatch(corrected, /Obsolete static price|80 NOK/);
    }
    let sitemap = await (await get('/sitemap.xml')).text();
    assert.match(sitemap, /helsingborg-pub/);
    assert.match(sitemap, /\/venue\/bar<\/loc>/);
    assert.doesNotMatch(sitemap, /obsolete-static-sitemap/);
    packet.venues.shift();
    replace(packet);
    for (const route of [
      '/venue/bar',
      '/venue/bar/',
      '/venue/bar.html',
      '/venue/bar.html/',
      '/venue//bar.html',
      '/venue%2Fbar.html',
      '//venue/bar.html',
    ]) {
      const removed = await get(route);
      assert.equal(removed.status, 404);
      const html = await removed.text();
      assert.match(html, /Venue unavailable/);
      assert.match(html, /noindex, nofollow/);
      assert.doesNotMatch(html, /Corrected bar name|95 NOK|Obsolete static price/);
    }
    sitemap = await (await get('/sitemap.xml')).text();
    assert.match(sitemap, /helsingborg-pub/);
    assert.doesNotMatch(sitemap, /\/venue\/bar<\/loc>/);
    assert.equal((await get('/.app-template.html')).status, 404);
  } finally {
    f.cleanup();
  }
});

test('Android release metadata follows the verified Play testing record without any APK', async () => {
  const f = fixture();
  const app = createHostedApp(f.config);
  const get = () => app.fetch(new Request('https://gaute.test/android-release'));
  const record = playRecord;
  try {
    rmSync(f.config.androidReleaseFile);
    assert.equal((await get()).status, 503);
    writeFileSync(f.config.androidReleaseFile, JSON.stringify(record));
    const response = await get();
    assert.equal(response.status, 200);
    assert.equal(response.headers.get('cache-control'), 'no-store');
    assert.deepEqual(await response.json(), {
      runtimeVersion: record.runtimeVersion,
      versionCode: 1051,
    });
    writeFileSync(
      f.config.androidReleaseFile,
      JSON.stringify({ ...record, runtimeVersion: 'b'.repeat(40), versionCode: 1070 }),
    );
    assert.deepEqual(await (await get()).json(), {
      runtimeVersion: 'b'.repeat(40),
      versionCode: 1070,
    });
    for (const invalid of [
      null,
      {},
      { ...record, packageName: 'another.package' },
      { ...record, track: 'internal' },
      { ...record, track: 'production' },
      { ...record, runtimeVersion: 'invalid-native' },
      { ...record, buildFingerprint: '' },
      { ...record, releaseLifecycleState: 'RELEASE_LIFECYCLE_STATE_IN_REVIEW' },
      { ...record, sourceCommit: '' },
      { ...record, bundleSha256: '' },
      { ...record, versionCode: 0 },
      { ...record, versionCode: '1051' },
    ]) {
      writeFileSync(f.config.androidReleaseFile, JSON.stringify(invalid));
      const unavailable = await get();
      assert.equal(unavailable.status, 503);
      assert.equal(unavailable.headers.get('cache-control'), 'no-store');
    }
    writeFileSync(f.config.androidReleaseFile, 'malformed JSON');
    assert.equal((await get()).status, 503);
    rmSync(f.config.androidReleaseFile);
    assert.equal((await get()).status, 503);
  } finally {
    f.cleanup();
  }
});
test('HTTP static boundaries, complete catalogue and current Play OTA retain protocols', async () => {
  const f = fixture(),
    service = await startServer(f.config),
    address = service.server.address();
  assert.ok(address && typeof address === 'object');
  const base = 'http://127.0.0.1:' + address.port;
  try {
    assert.deepEqual(await (await fetch(base + '/health')).json(), { ok: true });
    const full = await (await fetch(base + '/api/catalogue?full=1')).json();
    assert.equal(full.venues[0].offers.length, 2, 'Full export retains every reviewed offer');
    assert.equal(full.venues[0].city, 'oslo');
    assert.equal(full.venues[0].offers[0].currency, 'NOK');
    assert.equal(full.cities.length, 6);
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
      ...APP_PATHS,
    ]) {
      const page = await fetch(base + route);
      assert.equal(await page.text(), '<html>Gaute app</html>');
      // Sandboxed game frames cannot navigate away with what they know.
      assert.equal(page.headers.get('content-security-policy'), "frame-src 'none'");
    }
    const assetlinks = await fetch(base + '/.well-known/assetlinks.json');
    assert.equal(assetlinks.status, 200);
    assert.match(assetlinks.headers.get('content-type') || '', /^application\/json/);
    assert.deepEqual(await assetlinks.json(), []);
    const appleAssociation = await fetch(base + '/.well-known/apple-app-site-association');
    assert.equal(appleAssociation.status, 200);
    assert.match(appleAssociation.headers.get('content-type') || '', /^application\/json/);
    assert.deepEqual(await appleAssociation.json(), { applinks: { details: [] } });
    const appleRoot = await fetch(base + '/apple-app-site-association', { redirect: 'manual' });
    assert.equal(appleRoot.status, 200);
    assert.match(appleRoot.headers.get('content-type') || '', /^application\/json/);
    assert.deepEqual(await appleRoot.json(), { applinks: { details: [] } });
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
    for (const method of ['GET', 'HEAD']) {
      const removed = await fetch(base + '/apk', {
        method,
        redirect: 'manual',
        headers: { Range: 'bytes=2-5' },
      });
      assert.equal(removed.status, 404);
      assert.equal(removed.headers.get('location'), null);
      assert.equal(removed.headers.get('content-disposition'), null);
      assert.notEqual(
        removed.headers.get('content-type'),
        'application/vnd.android.package-archive',
      );
      if (method === 'HEAD') assert.equal(await removed.text(), '');
    }
    const update = await fetch(base + '/updates', {
      headers: { 'expo-platform': 'android', 'expo-runtime-version': PLAY_RUNTIME },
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
      406,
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
test('configuration rejects relative persistent paths', () => {
  assert.throws(() => hostedConfig({ GAUTE_DATA_DIR: 'relative' }), /absolute path/);
  assert.throws(() => hostedConfig({ GAUTE_PORT: 'bad' }), /valid port/);
  assert.throws(() => hostedConfig({ GAUTE_PLAY_RELEASE_FILE: 'relative' }), /absolute path/);
  assert.equal(
    hostedConfig({ GAUTE_DATA_DIR: '/tmp/gaute-data' }).androidReleaseFile,
    '/tmp/gaute-data/play-release.json',
  );
  assert.equal(
    hostedConfig({ GAUTE_PLAY_RELEASE_FILE: '/tmp/verified-play.json' }).androidReleaseFile,
    '/tmp/verified-play.json',
  );
  assert.equal('apkFile' in hostedConfig({}), false);
  assert.equal(hostedConfig({}).port, 4790);
  assert.equal(hostedConfig({}).host, '127.0.0.1');
});
test('OTA selection isolates platforms and runtimes even when fingerprints coincide', async () => {
  const f = fixture();
  const service = await startServer(f.config);
  const base = 'http://127.0.0.1:' + (service.server.address() as any).port;
  const headers = (platform: string, runtime = PLAY_RUNTIME) => ({
    'expo-platform': platform,
    'expo-runtime-version': runtime,
  });
  try {
    assert.equal((await fetch(base + '/updates', { headers: headers('ios') })).status, 204);
    const iosManifest = JSON.stringify({
      id: 'ios-update',
      runtimeVersion: PLAY_RUNTIME,
      metadata: { platform: 'ios' },
      launchAsset: { url: 'https://gaute.beer/assets/ios.hbc' },
    });
    mkdirSync(path.join(f.config.updatesDir, 'ios/runtimes'), { recursive: true });
    const iosPayload = JSON.stringify({ manifest: iosManifest, signature: 'c2lnbmVk' });
    writeFileSync(path.join(f.config.updatesDir, 'ios/current.json'), iosPayload);
    writeFileSync(
      path.join(f.config.updatesDir, 'ios/runtimes/' + PLAY_RUNTIME + '.json'),
      iosPayload,
    );
    assert.equal(
      await (await fetch(base + '/updates', { headers: headers('ios') })).text(),
      iosManifest,
    );
    assert.equal(
      await (await fetch(base + '/updates', { headers: headers('android') })).text(),
      f.manifest,
    );
    assert.equal(
      (await fetch(base + '/updates', { headers: headers('ios', 'incompatible') })).status,
      204,
    );
    writeFileSync(
      path.join(f.config.updatesDir, 'ios/runtimes/' + PLAY_RUNTIME + '.json'),
      JSON.stringify({ manifest: f.manifest, signature: 'c2lnbmVk' }),
    );
    assert.equal(
      (await fetch(base + '/updates', { headers: headers('ios') })).status,
      204,
      'A misplaced Android payload must never reach iOS',
    );
    assert.equal((await fetch(base + '/updates', { headers: headers('web') })).status, 406);
    assert.equal(
      (await fetch(base + '/updates', { headers: headers('ios', '../private') })).status,
      406,
    );
  } finally {
    await service.close();
    f.cleanup();
  }
});

test('Android OTA serves only the current published Play runtime with explicit platform metadata', async () => {
  const f = fixture();
  const app = createHostedApp(f.config);
  const retiredRuntime = '80c36f6e4ba8009c610a7c345960b9320d5a4615';
  const runtimeFile = path.join(f.config.updatesDir, 'runtimes', PLAY_RUNTIME + '.json');
  const manifest = JSON.parse(f.manifest);
  const payload = (value: unknown) =>
    JSON.stringify({ manifest: JSON.stringify(value), signature: 'c2lnbmVk' });
  const get = (platform: string, runtime = PLAY_RUNTIME) =>
    app.fetch(
      new Request('https://gaute.test/updates', {
        headers: { 'expo-platform': platform, 'expo-runtime-version': runtime },
      }),
    );
  try {
    assert.equal((await get('android')).status, 200);
    writeFileSync(
      path.join(f.config.updatesDir, 'runtimes', retiredRuntime + '.json'),
      payload({ ...manifest, runtimeVersion: retiredRuntime }),
    );
    for (const runtime of [retiredRuntime, 'unknown-runtime', 'gaute-native-5'])
      assert.equal((await get('android', runtime)).status, 406);
    for (const metadata of [{ channel: 'production' }, { platform: 'ios' }, { platform: null }]) {
      writeFileSync(runtimeFile, payload({ ...manifest, metadata }));
      assert.equal((await get('android')).status, 204);
    }
    writeFileSync(runtimeFile, payload(manifest));
    assert.equal((await get('android')).status, 200);
    mkdirSync(path.join(f.config.updatesDir, 'ios/runtimes'), { recursive: true });
    writeFileSync(
      path.join(f.config.updatesDir, 'ios/runtimes', PLAY_RUNTIME + '.json'),
      payload({ ...manifest, metadata: { platform: 'ios' } }),
    );
    rmSync(f.config.androidReleaseFile);
    assert.equal((await get('android')).status, 503);
    assert.equal(
      (await get('ios')).status,
      200,
      'iOS availability is independent of Play metadata',
    );
  } finally {
    app.close();
    f.cleanup();
  }
});

test('full catalogue refreshes support conditional requests and invalidate after publication', async (t) => {
  const f = fixture();
  t.after(f.cleanup);
  const seed = JSON.parse(f.seed);
  seed.venues.push({ ...seed.venues[0], id: 'lund-pub', city: 'lund' });
  writeFileSync(f.config.catalogueFile, JSON.stringify(seed));
  const app = createHostedApp(f.config);
  const get = (query = '?full=1&cities=all', etag?: string) =>
    app.fetch(
      new Request('https://gaute.test/api/catalogue' + query, {
        headers: etag ? { 'If-None-Match': etag } : {},
      }),
    );
  const first = await get();
  const etag = first.headers.get('ETag')!;
  assert.match(etag, /^"[a-f0-9]{64}"$/);
  assert.match(first.headers.get('Access-Control-Expose-Headers')!, /ETag/i);
  for (const validator of [etag, 'W/' + etag, '"other", W/' + etag, '*']) {
    const unchanged = await get(undefined, validator);
    assert.equal(unchanged.status, 304);
    assert.equal(unchanged.headers.get('ETag'), etag);
    assert.equal(await unchanged.text(), '');
  }
  const refreshed = await get(undefined, '"different"');
  assert.equal(refreshed.status, 200);
  assert.match(refreshed.headers.get('Content-Type')!, /application\/json/);
  // Encoded scope packets are reused, and identical to a fresh encoding.
  assert.equal(await refreshed.text(), await (await get()).text());
  const subset = await get('?full=1&cities=oslo', etag);
  assert.equal(subset.status, 200, 'All-city validators cannot validate a subset');
  const subsetTag = subset.headers.get('ETag')!;
  assert.notEqual(subsetTag, etag);
  assert.equal((await get('?full=1&cities=oslo,oslo', subsetTag)).status, 304);
  const osloOnly = await (await get('?full=1&cities=oslo')).json();
  assert.ok(osloOnly.venues.length > 0);
  assert.ok(osloOnly.venues.every((venue: { city: string }) => venue.city === 'oslo'));
  assert.ok(
    osloOnly.cities.some((city: { id: string }) => city.id === 'lund'),
    'all city metadata',
  );
  assert.equal((await get('?full=1&cities=unknown', '*')).status, 400);
  const projection = await get('?full=0&cities=all', etag);
  assert.equal(projection.status, 200);
  assert.equal(projection.headers.get('ETag'), null);
  // Same-sized atomic publications are detected even when mtime is preserved.
  const before = statSync(f.config.catalogueFile);
  const replacement = f.config.catalogueFile + '.next';
  seed.venues[0].name = 'Oslo Pub';
  writeFileSync(replacement, JSON.stringify(seed));
  utimesSync(replacement, before.atime, before.mtime);
  renameSync(replacement, f.config.catalogueFile);
  const changed = await get(undefined, etag);
  assert.equal(changed.status, 200);
  assert.notEqual(changed.headers.get('ETag'), etag);
  assert.equal((await changed.json()).venues[0].name, 'Oslo Pub');
  const cors = await app.fetch(
    new Request('https://gaute.test/api/catalogue?full=1', {
      method: 'OPTIONS',
      headers: {
        Origin: 'https://gaute.test',
        'Access-Control-Request-Method': 'GET',
        'Access-Control-Request-Headers': 'if-none-match',
      },
    }),
  );
  assert.equal(cors.status, 204);
  assert.match(cors.headers.get('Access-Control-Allow-Headers')!, /If-None-Match/i);
});

test('currency capabilities protect legacy packets, explicit filters and validators while public pages retain EUR', async (t) => {
  const f = fixture();
  t.after(f.cleanup);
  const seed = JSON.parse(f.seed);
  writeFileSync(
    path.join(f.config.webDir, '.app-template.html'),
    readFileSync('public/index.html', 'utf8'),
  );
  const germanCities = ['hamburg', 'berlin'].map((id, index) => ({
    id,
    name: id,
    localName: id,
    country: 'Germany',
    countryCode: 'DE',
    currency: 'EUR',
    timeZone: 'Europe/Berlin',
    center: { latitude: 53 - index, longitude: 10 + index * 3 },
    bounds: [9 + index * 3, 52 - index, 11 + index * 3, 54 - index],
  }));
  seed.cities = [...Object.values(BOOTSTRAP_CITIES), ...germanCities];
  seed.venues[0].city = 'oslo';
  seed.venues[0].offers.push({ ...seed.venues[0].offers[0], id: 'eur-in-oslo', currency: 'EUR' });
  seed.venues[0].unsizedPrices = [
    { ...seed.venues[0].offers[0], id: 'unsized-eur', ml: undefined, currency: 'EUR' },
  ];
  seed.venues.push(
    ...germanCities.map((city) => ({
      ...seed.venues[0],
      id: city.id + '-pub',
      city: city.id,
      name: city.id + ' pub',
      ...city.center,
      unsizedPrices: [],
      offers: [{ ...seed.venues[0].offers[0], currency: 'EUR', price: 4.5, ml: 500 }],
    })),
  );
  writeFileSync(f.config.catalogueFile, JSON.stringify(seed));
  const app = createHostedApp(f.config);
  t.after(() => app.close());
  const get = (query: string, etag?: string) =>
    app.fetch(
      new Request('https://gaute.test/api/catalogue' + query, {
        headers: etag ? { 'If-None-Match': etag } : {},
      }),
    );
  const capability = '&supportedCurrencies=NOK,SEK,DKK,EUR';
  for (const full of ['0', '1']) {
    for (const cities of ['', '&cities=all', '&cities=oslo']) {
      const response = await get('?full=' + full + cities);
      assert.equal(response.status, 200);
      const legacy = await response.json();
      assert.deepEqual(
        legacy.cities.map((city: { id: string }) => city.id),
        Object.keys(BOOTSTRAP_CITIES),
      );
      assert.equal(legacy.venues.length, 1);
      assert.ok(
        legacy.venues[0].offers.every((offer: { currency: string }) => offer.currency !== 'EUR'),
      );
      assert.deepEqual(legacy.venues[0].unsizedPrices, []);
      clientCatalogue(legacy);
    }
    const updated = clientCatalogue(
      await (await get('?full=' + full + '&cities=all' + capability)).json(),
    );
    assert.equal(updated.cities!.length, 8);
    assert.equal(updated.venues.length, 3);
    assert.equal(updated.venues[2].offers[0].currency, 'EUR');
    assert.equal((await get('?full=' + full + '&cities=berlin')).status, 400);
    const subset = clientCatalogue(
      await (await get('?full=' + full + '&cities=berlin' + capability)).json(),
    );
    assert.deepEqual(
      subset.venues.map((venue) => venue.city),
      ['berlin'],
    );
    assert.equal(
      subset.cities!.length,
      8,
      'Metadata retains complete compatible coverage for maps',
    );
  }
  const euros = clientCatalogue(await (await get('?full=1&supportedCurrencies=EUR')).json());
  assert.deepEqual(
    euros.cities!.map((city) => city.id),
    ['hamburg', 'berlin'],
  );
  assert.equal(euros.venues.length, 2);
  const legacy = await get('?full=1');
  const updated = await get('?full=1' + capability, legacy.headers.get('ETag')!);
  assert.equal(updated.status, 200);
  assert.notEqual(updated.headers.get('ETag'), legacy.headers.get('ETag'));
  assert.equal(
    (await get('?full=1&supportedCurrencies=EUR,DKK,SEK,NOK,EUR', updated.headers.get('ETag')!))
      .status,
    304,
  );
  for (const query of [
    '&supportedCurrencies=',
    '&supportedCurrencies=USD',
    '&cities=unknown' + capability,
  ])
    assert.equal((await get('?full=1' + query)).status, 400);
  const html = await (await app.fetch(new Request('https://gaute.test/venue/berlin-pub'))).text();
  assert.match(html, /4,5 EUR \/ 500 ml/);
  const sitemap = await (await app.fetch(new Request('https://gaute.test/sitemap.xml'))).text();
  assert.match(sitemap, /venue\/berlin-pub/);
});

test('GBP cities reach only clients that advertise GBP', async (t) => {
  const f = fixture();
  t.after(f.cleanup);
  const seed = JSON.parse(f.seed);
  const ukCity = {
    id: 'test-uk-city',
    name: 'Test UK City',
    localName: 'Test UK City',
    country: 'United Kingdom',
    countryCode: 'GB',
    currency: 'GBP',
    timeZone: 'Europe/London',
    center: { latitude: 51.5, longitude: -0.1 },
    bounds: [-0.2, 51.4, 0, 51.6],
  };
  seed.cities = [...Object.values(BOOTSTRAP_CITIES), ukCity];
  seed.venues[0].city = 'oslo';
  seed.venues.push({
    ...seed.venues[0],
    id: 'test-uk-pub',
    city: ukCity.id,
    name: 'Test UK pub',
    ...ukCity.center,
    unsizedPrices: [],
    offers: [{ ...seed.venues[0].offers[0], currency: 'GBP', price: 6.5, ml: 568 }],
  });
  writeFileSync(f.config.catalogueFile, JSON.stringify(seed));
  const app = createHostedApp(f.config);
  t.after(() => app.close());
  const get = (query: string) =>
    app.fetch(new Request('https://gaute.test/api/catalogue?full=1&cities=all' + query));
  for (const query of ['', '&supportedCurrencies=NOK,SEK,DKK,EUR']) {
    const older = clientCatalogue(await (await get(query)).json());
    assert.ok(older.cities!.every((city) => city.currency !== 'GBP'));
    assert.deepEqual(
      older.venues.map((venue) => venue.id),
      [seed.venues[0].id],
    );
  }
  const current = clientCatalogue(
    await (await get('&supportedCurrencies=NOK,SEK,DKK,EUR,GBP')).json(),
  );
  assert.ok(current.cities!.some((city) => city.id === ukCity.id));
  assert.equal(
    current.venues.find((venue) => venue.id === 'test-uk-pub')?.offers[0].currency,
    'GBP',
  );
});

test('price proposal API checks location, bounds requests and keeps proposals out of public prices', async () => {
  const f = fixture();
  const app = createHostedApp(f.config);
  const post = (action: string, body: unknown) =>
    app.fetch(
      new Request('http://localhost/api/price-proposals/bar/' + action, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
      }),
    );
  try {
    assert.equal((await post('check-in', {})).status, 400);
    assert.equal(
      (
        await post('check-in', {
          position: { latitude: 0, longitude: 0, accuracy: 5, timestamp: Date.now() },
        })
      ).status,
      400,
    );
    const response = await post('check-in', {
      position: { latitude: 59.91, longitude: 10.75, accuracy: 5, timestamp: Date.now() },
    });
    assert.equal(response.status, 200);
    assert.equal(response.headers.get('cache-control'), 'no-store');
    const { token } = await response.json();
    const body = {
      token,
      proposal: { ml: 400, price: 80 },
    };
    for (const fields of [
      { beer: 'Unlisted beer' },
      { condition: 'Free-form text' },
      { beerTypeId: 'invented-id' },
    ]) {
      assert.equal(
        (await post('submit', { token, proposal: { ...body.proposal, ...fields } })).status,
        400,
      );
    }
    const first = await post('submit', body);
    assert.equal(first.status, 200);
    assert.deepEqual(await (await post('submit', body)).json(), await first.json());
    assert.equal((await post('submit', { ...body, token: 'wrong' })).status, 400);
    assert.equal((await post('submit', { junk: 'x'.repeat(5000) })).status, 413);
    const publicResponse = await app.fetch(new Request('http://localhost/api/catalogue?full=1'));
    const published = await publicResponse.json();
    const seed = JSON.parse(f.seed);
    assert.deepEqual(
      published.venues[0].offers.map(
        ({ beer, ml, price }: { beer: string; ml: number; price: number }) => ({ beer, ml, price }),
      ),
      seed.venues[0].offers.map(
        ({ beer, ml, price }: { beer: string; ml: number; price: number }) => ({ beer, ml, price }),
      ),
    );
    assert.equal(
      (
        await app.fetch(
          new Request('http://localhost/api/price-proposals/bar/check-in', {
            method: 'OPTIONS',
            headers: { Origin: 'https://example.com', 'Access-Control-Request-Method': 'POST' },
          }),
        )
      ).headers
        .get('access-control-allow-methods')
        ?.includes('POST'),
      true,
    );
  } finally {
    app.close();
    rmSync(f.root, { recursive: true, force: true });
  }
});
