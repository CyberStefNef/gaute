import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';
import { publicPages, serviceWorkerSource } from '../scripts/web-public';

test('browser startup shows the app launch screen while static content stays in noscript', () => {
  const pages = publicPages(readFileSync('public/index.html', 'utf8'), { fetchedAt:'2026-10-16', source:'test', venues:[] });
  for (const html of pages.values()) {
    assert.match(html, /class="app-launch" role="status" aria-label="Loading Gaute"/);
    assert.match(html, /<noscript id="app-basic-content"><main[\s\S]*?<\/main><\/noscript>/);
    assert.ok(!html.includes('#FFF5D6'));
  }
});

test('public venue HTML escapes catalogue content and separates private plans', () => {
  const pages = publicPages(readFileSync('public/index.html', 'utf8'), {
    fetchedAt: '2026-10-16', source: 'test', venues: [{
      id: 'bar', name: 'A </script><script>alert(1)</script> & Bar', address: 'Oslo',
      latitude: null, longitude: null, offers: [
        { id: 'guide', beer: 'Old guide', price: 1, ml: 500, checkedAt: '2026-10-16', condition: 'Regular', source: 'https://example.org', sourceKind: 'guide' },
        { id: 'menu', beer: 'Pils', price: 80, ml: 400, checkedAt: '2026-10-16', condition: 'Regular', source: 'javascript:alert(1)', sourceKind: 'menu' },
      ],
    }],
  });
  const html = pages.get('/venue/bar')!;
  assert.ok(html.includes('https://gaute.beer/venue/bar'));
  assert.ok(html.includes('80 kr / 400 ml'));
  assert.ok(html.includes('100 kr per 0.5 L'));
  assert.ok(!html.includes('Old guide'));
  assert.ok(!html.includes('href="javascript:'));
  assert.ok(!html.includes('<script>alert(1)'));
  const schema = html.match(/<script type="application\/ld\+json">([\s\S]*?)<\/script>/)![1];
  assert.equal(JSON.parse(schema)['@type'], 'BarOrPub');
  assert.ok(pages.get('/directory')!.includes('href="/venue/bar"'));
  assert.ok(pages.get('/join')!.includes('noindex, nofollow'));
});

test('offline worker falls back for navigation and never intercepts private APIs', async () => {
  const handlers: Record<string, (event: any) => void> = {};
  const deleted: string[] = [];
  const shell = new Response('cached app shell');
  const context = {
    self: { location: { origin: 'https://gaute.beer' }, clients: { claim: async () => {} }, addEventListener: (name: string, fn: (event: any) => void) => { handlers[name] = fn; } },
    caches: { open: async () => ({ match: async () => shell.clone(), addAll: async () => {} }), keys: async () => ['gaute-shell-old', 'other-app'], delete: async (key: string) => { deleted.push(key); } },
    fetch: async () => { throw new TypeError('offline'); }, URL, Response, Set,
  };
  vm.runInNewContext(serviceWorkerSource('new', ['/index.html', '/pwa.js']), context);
  let result: Promise<Response> | undefined;
  handlers.fetch({ request: { url: 'https://gaute.beer/venue/bar', method: 'GET', mode: 'navigate' }, respondWith: (p: Promise<Response>) => { result = p; } });
  assert.equal(await (await result!).text(), 'cached app shell');
  for (const url of ['/api/queue?token=private', '/api/catalogue', '/apk', '/updates', '/assets/update.hbc', 'https://tile.openstreetmap.org/1.png']) {
    let intercepted = false;
    handlers.fetch({ request: { url: new URL(url, 'https://gaute.beer').href, method: 'GET', mode: 'cors' }, respondWith: () => { intercepted = true; } });
    assert.equal(intercepted, false, url);
  }
  let activation: Promise<void> | undefined;
  handlers.activate({ waitUntil: (p: Promise<void>) => { activation = p; } });
  await activation;
  assert.deepEqual(deleted, ['gaute-shell-old']);
});

test('static imported observations have no borrowed source link or verification claim',()=>{
 const pages=publicPages(readFileSync('public/index.html','utf8'),{fetchedAt:'2026-10-16',source:'Imported observations',venues:[{id:'imported',name:'Imported Bar',address:'Oslo',latitude:null,longitude:null,offers:[{id:'price',beer:'Pils',price:99,ml:500,checkedAt:'2026-10-16',condition:'Regular',sourceKind:'imported',source:'https://old-import.example/bar'}]}]});
 const html=pages.get('/venue/imported')!;assert.ok(html.includes('99 kr / 500 ml'));assert.ok(html.includes('Imported · not independently checked'));assert.ok(!html.includes('https://old-import.example'));assert.ok(!html.includes('Checked 2026-10-16'));
});
