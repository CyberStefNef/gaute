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
import { APP_PATHS } from '../src/lib/navigation';
import { BOOTSTRAP_CITIES } from '../src/lib/cities';
import { clientCatalogue } from '../src/lib/client-catalogue';

function fixture() {
  const root = mkdtempSync(path.join(os.tmpdir(), 'gaute-hosted-')),
    webDir = path.join(root, 'web'),
    updatesDir = path.join(root, 'updates'),
    catalogueFile = path.join(root, 'catalogue.json'),
    apkFile = path.join(root, 'gaute-1.1.2.apk');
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
  writeFileSync(apkFile, Buffer.from('0123456789'));
  const manifest = JSON.stringify({
    id: 'update',
    runtimeVersion: '1.1.2',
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

test('catalogue coverage protects older apps from unknown cities and wrong currencies', async () => {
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
      const legacy = await (await get(projection)).json();
      assert.deepEqual(
        legacy.venues.map((venue: { id: string }) => venue.id),
        ['bar'],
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
    municipalityCode: '1283',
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
    const legacy = await app.fetch(new Request('https://gaute.test/api/catalogue?full=1'));
    assert.equal((await legacy.json()).venues.length, 1);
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
        municipalityCode: '1283',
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

test('Android release metadata describes the actual downloadable APK and follows activation', async () => {
  const f = fixture();
  const app = createHostedApp(f.config);
  const get = () => app.fetch(new Request('https://gaute.test/android-release'));
  const record = path.join(f.root, 'native-release.json');
  try {
    assert.equal((await get()).status, 503);
    writeFileSync(
      record,
      JSON.stringify({
        runtimeVersion: 'published-native',
        versionCode: 1063,
        sourceCommit: 'private-metadata',
      }),
    );
    const response = await get();
    assert.equal(response.headers.get('cache-control'), 'no-store');
    assert.deepEqual(await response.json(), {
      runtimeVersion: 'published-native',
      versionCode: 1063,
    });
    writeFileSync(record, JSON.stringify({ runtimeVersion: 'next-native', versionCode: 1070 }));
    assert.deepEqual(await (await get()).json(), {
      runtimeVersion: 'next-native',
      versionCode: 1070,
    });
    rmSync(f.config.apkFile);
    assert.equal((await get()).status, 503, 'A record alone must not advertise an unavailable APK');
  } finally {
    f.cleanup();
  }
});
test('HTTP static boundaries, complete catalogue, ranges and OTA retain protocols', async () => {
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
    ])
      assert.equal(await (await fetch(base + route)).text(), '<html>Gaute app</html>');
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
test('configuration rejects relative persistent paths', () => {
  assert.throws(() => hostedConfig({ GAUTE_DATA_DIR: 'relative' }), /absolute path/);
  assert.throws(() => hostedConfig({ GAUTE_PORT: 'bad' }), /valid port/);
  assert.equal(hostedConfig({}).port, 4790);
  assert.equal(hostedConfig({}).host, '127.0.0.1');
});
test('OTA selection isolates platforms and runtimes even when fingerprints coincide', async () => {
  const f = fixture();
  const service = await startServer(f.config);
  const base = 'http://127.0.0.1:' + (service.server.address() as any).port;
  const headers = (platform: string, runtime = '1.1.2') => ({
    'expo-platform': platform,
    'expo-runtime-version': runtime,
  });
  try {
    assert.equal((await fetch(base + '/updates', { headers: headers('ios') })).status, 204);
    const iosManifest = JSON.stringify({
      id: 'ios-update',
      runtimeVersion: '1.1.2',
      metadata: { platform: 'ios' },
      launchAsset: { url: 'https://gaute.beer/assets/ios.hbc' },
    });
    mkdirSync(path.join(f.config.updatesDir, 'ios/runtimes'), { recursive: true });
    const iosPayload = JSON.stringify({ manifest: iosManifest, signature: 'c2lnbmVk' });
    writeFileSync(path.join(f.config.updatesDir, 'ios/current.json'), iosPayload);
    writeFileSync(path.join(f.config.updatesDir, 'ios/runtimes/1.1.2.json'), iosPayload);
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
      path.join(f.config.updatesDir, 'ios/runtimes/1.1.2.json'),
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

test('legacy signed Android runtime manifests remain available without weakening platform isolation', async () => {
  const f = fixture();
  const app = createHostedApp(f.config);
  const runtime = 'gaute-native-5';
  const runtimeFile = path.join(f.config.updatesDir, 'runtimes', runtime + '.json');
  const legacy = {
    id: 'legacy-android-update',
    runtimeVersion: runtime,
    metadata: { channel: 'production' },
    launchAsset: { url: 'https://gaute.beer/assets/legacy.hbc' },
  };
  const text = JSON.stringify(legacy);
  const payload = (manifest: unknown) =>
    JSON.stringify({ manifest: JSON.stringify(manifest), signature: 'c2lnbmVk' });
  const get = (platform: string, requestedRuntime = runtime) =>
    app.fetch(
      new Request('https://gaute.test/updates', {
        headers: { 'expo-platform': platform, 'expo-runtime-version': requestedRuntime },
      }),
    );
  try {
    writeFileSync(runtimeFile, payload(legacy));
    const response = await get('android');
    assert.equal(response.status, 200);
    assert.equal(await response.text(), text, 'Signed manifest bytes must remain unchanged');
    assert.match(response.headers.get('expo-signature') || '', /c2lnbmVk/);
    assert.equal((await get('android', 'unrelated-runtime')).status, 204);
    assert.equal((await get('ios')).status, 204);
    mkdirSync(path.join(f.config.updatesDir, 'ios/runtimes'), { recursive: true });
    writeFileSync(
      path.join(f.config.updatesDir, 'ios/runtimes', runtime + '.json'),
      payload(legacy),
    );
    assert.equal((await get('ios')).status, 204, 'iOS still requires explicit platform metadata');
    for (const platform of ['ios', null]) {
      writeFileSync(runtimeFile, payload({ ...legacy, metadata: { platform } }));
      assert.equal(
        (await get('android')).status,
        204,
        'Explicit incompatible metadata must reject',
      );
    }
    rmSync(runtimeFile);
    writeFileSync(path.join(f.config.updatesDir, 'current.json'), payload(legacy));
    assert.equal(
      (await get('android')).status,
      204,
      'Do not infer a legacy platform from the fallback',
    );
  } finally {
    f.cleanup();
  }
});
