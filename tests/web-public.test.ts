import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, mkdtempSync, mkdirSync, writeFileSync, rmSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { createRequire } from 'node:module';
import os from 'node:os';
import path from 'node:path';
import vm from 'node:vm';
import { publicPages, serviceWorkerSource } from '../scripts/web-public';
import { APP_PATHS } from '../src/lib/navigation';

test('browser startup shows the app launch screen while static content stays in noscript', () => {
  const pages = publicPages(readFileSync('public/index.html', 'utf8'), {
    fetchedAt: '2026-10-16',
    source: 'test',
    venues: [],
  });
  for (const html of pages.values()) {
    assert.match(html, /class="app-launch" role="status" aria-label="Loading Gaute"/);
    assert.match(html, /<noscript id="app-basic-content"><main[\s\S]*?<\/main><\/noscript>/);
    assert.ok(!html.includes('#FFF5D6'));
  }
});

test('public venue HTML escapes catalogue content and separates private plans', () => {
  const pages = publicPages(readFileSync('public/index.html', 'utf8'), {
    fetchedAt: '2026-10-16',
    source: 'test',
    venues: [
      {
        id: 'bar',
        name: 'A </script><script>alert(1)</script> & Bar',
        address: 'Oslo',
        latitude: null,
        longitude: null,
        offers: [
          {
            id: 'guide',
            beer: 'Old guide',
            price: 1,
            ml: 500,
            checkedAt: '2026-10-16',
            condition: 'Regular',
            source: 'https://example.org',
            sourceKind: 'guide',
          },
          {
            id: 'menu',
            beer: 'Pils',
            price: 80,
            ml: 400,
            checkedAt: '2026-10-16',
            condition: 'Regular',
            source: 'javascript:alert(1)',
            sourceKind: 'menu',
          },
        ],
      },
    ],
  });
  const html = pages.get('/venue/bar')!;
  assert.ok(html.includes('https://gaute.beer/venue/bar'));
  assert.ok(html.includes('80 NOK / 400 ml'));
  assert.ok(html.includes('100 NOK per 0.5 L'));
  assert.ok(!html.includes('Old guide'));
  assert.ok(!html.includes('href="javascript:'));
  assert.ok(!html.includes('<script>alert(1)'));
  const schema = html.match(/<script type="application\/ld\+json">([\s\S]*?)<\/script>/)![1];
  assert.equal(JSON.parse(schema)['@type'], 'BarOrPub');
  assert.equal(pages.has('/directory'), false);
  assert.doesNotMatch(html, /href="\/directory"/);
  assert.ok(pages.get('/join')!.includes('noindex, nofollow'));
  assert.ok(pages.get('/account')!.includes('noindex, nofollow'));
  assert.match(pages.get('/account')!, /<title>Account — Gaute<\/title>/);
});

test('offline worker falls back for navigation and never intercepts private APIs', async () => {
  const handlers: Record<string, (event: any) => void> = {};
  const deleted: string[] = [];
  const shell = new Response('cached app shell');
  const context = {
    self: {
      location: { origin: 'https://gaute.beer' },
      clients: { claim: async () => {} },
      addEventListener: (name: string, fn: (event: any) => void) => {
        handlers[name] = fn;
      },
    },
    caches: {
      open: async () => ({ match: async () => shell.clone(), addAll: async () => {} }),
      keys: async () => ['gaute-shell-old', 'other-app'],
      delete: async (key: string) => {
        deleted.push(key);
      },
    },
    fetch: async () => {
      throw new TypeError('offline');
    },
    URL,
    Response,
    Set,
  };
  vm.runInNewContext(serviceWorkerSource('new', ['/index.html', '/pwa.js']), context);
  let result: Promise<Response> | undefined;
  for (const route of ['/', '/venue/bar', ...APP_PATHS]) {
    result = undefined;
    handlers.fetch({
      request: { url: 'https://gaute.beer' + route, method: 'GET', mode: 'navigate' },
      respondWith: (p: Promise<Response>) => {
        result = p;
      },
    });
    assert.equal(await (await result!).text(), 'cached app shell', route);
  }
  for (const url of [
    '/api/queue?token=private',
    '/api/catalogue',
    '/api/catalogue?full=1&cities=all',
    '/maps/manifest.json',
    '/sitemap.xml',
    '/updates',
    '/assets/update.hbc',
    'https://tile.openstreetmap.org/1.png',
  ]) {
    let intercepted = false;
    handlers.fetch({
      request: { url: new URL(url, 'https://gaute.beer').href, method: 'GET', mode: 'cors' },
      respondWith: () => {
        intercepted = true;
      },
    });
    assert.equal(intercepted, false, url);
  }
  let activation: Promise<void> | undefined;
  handlers.activate({
    waitUntil: (p: Promise<void>) => {
      activation = p;
    },
  });
  await activation;
  assert.deepEqual(deleted, ['gaute-shell-old']);
});

test('static venue pages omit source links, observation dates and verification labels', () => {
  const pages = publicPages(readFileSync('public/index.html', 'utf8'), {
    fetchedAt: '2026-10-16',
    source: 'Imported observations',
    venues: [
      {
        id: 'imported',
        name: 'Imported Bar',
        address: 'Oslo',
        latitude: null,
        longitude: null,
        offers: [
          {
            id: 'price',
            beer: 'Pils',
            price: 99,
            ml: 500,
            checkedAt: '2026-10-16',
            condition: 'Regular',
            sourceKind: 'imported',
            source: 'https://old-import.example/bar',
          },
        ],
      },
    ],
  });
  const html = pages.get('/venue/imported')!;
  assert.ok(html.includes('99 NOK / 500 ml'));
  assert.ok(!html.includes('Imported · not independently checked'));
  assert.ok(!html.includes('<th>Observation</th>'));
  assert.ok(!html.includes('https://old-import.example'));
  assert.ok(!html.includes('Checked 2026-10-16'));
});

test('static observed and inferred prices have distinct labels while preserving estimate ranges and access conditions', () => {
  const pages = publicPages(readFileSync('public/index.html', 'utf8'), {
    fetchedAt: '2026-10-19',
    source: 'Catalogue',
    venues: [
      {
        id: 'estimate-static',
        name: 'Static Bar',
        address: 'Oslo',
        latitude: null,
        longitude: null,
        offers: [
          {
            id: 'observed',
            beer: 'Observed Pils',
            price: 80,
            ml: 400,
            checkedAt: '2026-10-19',
            condition: 'Regular',
            sourceKind: 'menu',
            source: 'https://venue.example/menu',
          },
          {
            id: 'inferred',
            beer: 'Estimated Pils',
            price: 120,
            ml: 330,
            checkedAt: '2026-10-19',
            condition:
              'Estimated price and serving size; student membership and admission required',
            sourceKind: 'imported',
            priceEstimate: {
              low: 100,
              high: 145,
              basis: 'Comparable public menus; venue amount unknown',
              confidence: 'low',
              sources: ['https://comparison.example/menu'],
            },
          },
          {
            id: 'inferred-amount-published-size',
            beer: 'Published-size Pils',
            price: 125,
            ml: 400,
            checkedAt: '2026-10-19',
            condition: 'Estimated price; published serving size; ordinary service',
            sourceKind: 'imported',
            priceEstimate: {
              low: 110,
              high: 150,
              basis: 'Venue publishes quantity; amount uses comparable menus',
              confidence: 'medium',
              sources: ['https://comparison.example/menu'],
            },
          },
        ],
      },
    ],
  });
  const html = pages.get('/venue/estimate-static')!;
  const observed = html.match(/<tr><td>Observed Pils[\s\S]*?<\/tr>/)![0];
  const estimated = html.match(/<tr><td>Estimated Pils[\s\S]*?<\/tr>/)![0];
  assert.match(observed, /80 NOK \/ 400 ml/);
  assert.match(observed, /100 NOK per 0\.5 L/);
  assert.doesNotMatch(observed, /≈|Estimated price|estimated serving size/);
  assert.match(estimated, /≈ 120 NOK \/ 330 ml/);
  assert.match(estimated, /≈ 181,8 NOK per 0\.5 L/);
  assert.match(estimated, /Estimated price; estimated serving size/);
  assert.match(estimated, /Range: ≈ 100–145 NOK for assumed 330 ml/);
  assert.match(estimated, /Not a verified venue price/);
  // Public pages show the normalised restriction, never the research note itself.
  assert.match(estimated, /Membership price/);
  assert.doesNotMatch(estimated, /admission required/);
  const publishedSize = html.match(/<tr><td>Published-size Pils[\s\S]*?<\/tr>/)![0];
  assert.match(publishedSize, /Estimated price; published serving size/);
  assert.match(publishedSize, /Range: ≈ 110–150 NOK for 400 ml/);
  assert.doesNotMatch(publishedSize, /estimated serving size|for assumed/);
  assert.doesNotMatch(
    html,
    /https:\/\/(?:venue|comparison)\.example|Checked 2026-10-19|<th>Observation<\/th>/,
  );
});

test('public venue pages preserve Swedish and Danish currencies and identify the correct city', () => {
  const pages = publicPages(readFileSync('public/index.html', 'utf8'), {
    fetchedAt: '2026-10-17',
    source: 'Operator menus',
    venues: [
      {
        id: 'gothenburg-test',
        city: 'gothenburg',
        name: 'Göteborg Test Bar',
        address: 'Testgatan 1, Göteborg',
        latitude: 57.7,
        longitude: 11.96,
        offers: [
          {
            id: 'swedish-menu',
            beer: 'Pilsner',
            price: 56,
            ml: 400,
            currency: 'SEK',
            checkedAt: '2026-10-17',
            condition: 'Regular price',
            sourceKind: 'menu',
            source: 'https://example.org/se-menu',
          },
        ],
      },
      // A venue without explicit city/offer-currency fields still has its city-prefixed identity.
      {
        id: 'copenhagen-test',
        name: 'København Test Bar',
        address: 'Testgade 1, København',
        latitude: 55.68,
        longitude: 12.56,
        offers: [
          {
            id: 'danish-menu',
            beer: 'Pilsner',
            price: 48,
            ml: 400,
            checkedAt: '2026-10-17',
            condition: 'Regular price',
            sourceKind: 'menu',
            source: 'https://example.org/dk-menu',
          },
        ],
      },
    ],
  });
  const swedish = pages.get('/venue/gothenburg-test')!;
  const danish = pages.get('/venue/copenhagen-test')!;
  assert.match(swedish, /Beer prices in Gothenburg/);
  assert.match(swedish, /56 SEK \/ 400 ml/);
  assert.match(swedish, /70 SEK per 0\.5 L/);
  assert.match(danish, /Beer prices in Copenhagen/);
  assert.match(danish, /48 DKK \/ 400 ml/);
  assert.match(danish, /60 DKK per 0\.5 L/);
  for (const html of [swedish, danish]) {
    assert.doesNotMatch(html, /Oslo| NOK | kr \/|All Oslo venues/);
    assert.doesNotMatch(
      html,
      /Checked 2026-10-17|href="https:\/\/example.org\/(se|dk)-menu"|>Source</,
    );
    assert.match(html, /href="\/">Back to map/);
    const schema = JSON.parse(
      html.match(/<script type="application\/ld\+json">([\s\S]*?)<\/script>/)![1],
    );
    assert.equal(schema['@type'], 'BarOrPub');
    assert.ok(schema.address.endsWith('Göteborg') || schema.address.endsWith('København'));
  }
  assert.equal(pages.has('/directory'), false);
});

test('homepage and install metadata describe one expanding map without an Oslo-only claim', () => {
  const template = readFileSync('public/index.html', 'utf8');
  const manifest = JSON.parse(readFileSync('public/manifest.webmanifest', 'utf8'));
  const pages = publicPages(template, { fetchedAt: '2026-10-17', source: 'test', venues: [] });
  for (const html of [template, pages.get('/')!]) {
    assert.doesNotMatch(html, /Oslo/);
    assert.match(html, /Beer Map|Bar directory/);
  }
  assert.doesNotMatch(JSON.stringify(manifest), /Oslo/);
  assert.equal(manifest.start_url, '/');
  assert.deepEqual(
    manifest.shortcuts.map((shortcut: { url: string }) => shortcut.url),
    ['/explore', '/tonight', '/route'],
  );
});

test('the prepared shell serves the exact versioned map worker with no HTTP cache or network', async (t) => {
  const require = createRequire(import.meta.url);
  const version = require('maplibre-gl/package.json').version;
  const worker = `/maplibre-worker.mjs?v=${version}`;
  const directory = mkdtempSync(path.join(os.tmpdir(), 'gaute-worker-cache-'));
  t.after(() => rmSync(directory, { recursive: true, force: true }));
  const web = path.join(directory, 'web');
  for (const folder of ['src/data', 'web/_expo', 'web/assets', 'web/brand'])
    mkdirSync(path.join(directory, folder), { recursive: true });
  writeFileSync(
    path.join(directory, 'src/data/catalogue.json'),
    JSON.stringify({ fetchedAt: '2026-10-29T12:00:00Z', source: 'Fixture', venues: [] }),
  );
  for (const file of [
    'manifest.webmanifest',
    'favicon.ico',
    'pwa.js',
    'appearance.js',
    'brand/favicon.svg',
    'assets/example.js',
  ])
    writeFileSync(path.join(web, file), 'fixture asset');
  writeFileSync(path.join(web, 'index.html'), readFileSync('public/index.html'));
  const bytes = 'compatible worker ' + version;
  writeFileSync(path.join(web, 'maplibre-worker.mjs'), bytes);
  execFileSync(
    process.execPath,
    ['--import', require.resolve('tsx'), path.resolve('scripts/prepare-web.ts')],
    {
      cwd: directory,
      env: { ...process.env, GAUTE_WEB_OUTPUT: web },
      stdio: 'pipe',
    },
  );
  const handlers: Record<string, (event: any) => void> = {};
  const caches = new Map<string, Map<string, Response>>();
  // This is the service-worker Cache API only. There is no browser HTTP cache.
  vm.runInNewContext(readFileSync(path.join(web, 'sw.js'), 'utf8'), {
    self: {
      location: { origin: 'https://gaute.beer' },
      addEventListener: (name: string, handler: (event: any) => void) => {
        handlers[name] = handler;
      },
    },
    caches: {
      open: async (name: string) => {
        const entries = caches.get(name) ?? new Map<string, Response>();
        caches.set(name, entries);
        return {
          addAll: async (files: string[]) => {
            for (const file of files)
              entries.set(file, new Response(readFileSync(path.join(web, file.split('?', 1)[0]))));
          },
          match: async (key: string) => entries.get(key)?.clone(),
        };
      },
      delete: async (name: string) => caches.delete(name),
    },
    fetch: async () => {
      throw new TypeError('offline');
    },
    URL,
    Response,
    Set,
  });
  let installation!: Promise<void>;
  handlers.install({
    waitUntil: (pending: Promise<void>) => {
      installation = pending;
    },
  });
  await installation;
  const request = (url: string, method = 'GET') => {
    let response: Promise<Response> | undefined;
    handlers.fetch({
      request: { url: 'https://gaute.beer' + url, method, mode: 'cors' },
      respondWith: (pending: Promise<Response>) => {
        response = pending;
      },
    });
    return response;
  };
  assert.equal(await (await request(worker)!).text(), bytes);
  for (const url of [
    '/maplibre-worker.mjs',
    '/maplibre-worker.mjs?v=other-version',
    worker + '&extra=1',
    '/assets/example.js?token=private',
  ])
    assert.equal(request(url), undefined, url);
  assert.equal(request(worker, 'POST'), undefined);
});
