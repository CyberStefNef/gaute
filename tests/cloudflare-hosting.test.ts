import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { registerHooks } from 'node:module';
import { DatabaseSync } from 'node:sqlite';
import { convexTest } from 'convex-test';
import { makeFunctionReference } from 'convex/server';
import schema from '../convex/schema';
import type { Catalogue } from '../src/lib/domain';
import { venueIndexWithRedirects } from '../src/lib/venue-id';
import { hostedCatalogue } from '../server/hosted/catalogue';
import { mapFile } from '../server/cloudflare/files';
import { venueIndexChanges } from '../server/cloudflare/venue-index';
import { syntheticCatalogue } from './fixtures/catalogue';

const files = new Map<string, string>();
const uploaded = new Date('2026-12-01T00:00:00Z');
const etag = (text: string) => `"${createHash('md5').update(text).digest('hex')}"`;
/** Behaves like R2 for the conditions and byte ranges this server uses. */
const bucket = {
  async head(key: string) {
    const text = files.get(key);
    return text === undefined ? null : { size: text.length, httpEtag: etag(text), uploaded };
  },
  async get(key: string, options: { range?: Headers; onlyIf?: Headers } = {}) {
    const text = files.get(key);
    if (text === undefined) return null;
    const meta = { size: text.length, httpEtag: etag(text), uploaded, text: async () => text };
    const match = options.onlyIf?.get('If-Match');
    if ((match && match !== etag(text)) || options.onlyIf?.get('If-None-Match') === etag(text))
      return meta;
    const range = /^bytes=(\d*)-(\d*)$/.exec(options.range?.get('Range') ?? '');
    if (!range) return { ...meta, body: new Response(text).body! };
    if (!range[1])
      return {
        ...meta,
        range: { suffix: Number(range[2]) },
        body: new Response(text.slice(-Number(range[2]))).body!,
      };
    const offset = Number(range[1]);
    if (offset >= text.length) throw Error('The requested range is not satisfiable');
    const length = Math.min(range[2] ? Number(range[2]) + 1 : Infinity, text.length) - offset;
    return {
      ...meta,
      range: { offset, length },
      body: new Response(text.slice(offset, offset + length)).body!,
    };
  },
  async put(key: string, text: string) {
    files.set(key, text);
  },
};
const web: Record<string, string> = {
  '/.app-template.html': '<html><head><title>Gaute</title></head><body>app</body></html>',
  '/index.html': '<html><head><title>Gaute</title></head><body>app</body></html>',
  '/.well-known/assetlinks.json': '[]',
  '/.secret': 'hidden',
  '/robots.txt': 'User-agent: *',
};
const objects = new Map<
  string,
  { fetch(request: Request): Promise<Response>; backup(): Promise<void> }
>();
const backups = new Map<string, string>();
const env = {
  FILES: bucket,
  BACKUPS: { ...bucket, put: async (key: string, text: string) => backups.set(key, text) },
  ASSETS: {
    async fetch(request: Request) {
      const text = web[new URL(request.url).pathname];
      return new Response(text ?? 'missing', { status: text === undefined ? 404 : 200 });
    },
  },
  CATALOGUE: { getByName: (name: string) => objects.get(name)! },
  CONVEX_URL: 'https://example.convex.cloud',
  CONVEX_SITE_URL: 'https://example.convex.site',
  GAUTE_PROXY_SECRET: 'synthetic-proxy-secret',
  CONVEX_DEPLOY_KEY: 'synthetic-deploy-key',
};
Object.assign(globalThis, { gauteWorkerEnv: env });
registerHooks({
  resolve: (specifier, context, next) =>
    specifier === 'cloudflare:workers'
      ? next(new URL('./fixtures/cloudflare-workers.ts', import.meta.url).href, context)
      : next(specifier, context),
});
const worker = import('../server/cloudflare/worker').then((module) => module.default);

function publish(data: Catalogue) {
  const text = JSON.stringify(data);
  const hash = createHash('sha256').update(text).digest('hex');
  files.set(`catalogue/${hash}.json`, text);
  files.set('catalogue/current.json', JSON.stringify({ hash }));
  const asset = (name: string) => ({
    path: 'releases/t/' + name,
    bytes: 1,
    sha256: 'a'.repeat(64),
  });
  files.set(
    'maps/manifest.json',
    JSON.stringify({
      version: 't',
      createdAt: '2026-12-01T00:00:00Z',
      resources: asset('resources.zip'),
      overview: asset('overview.pmtiles'),
      cities: Object.fromEntries(
        data.cities!.map((city) => [city.id, asset(city.id + '.pmtiles')]),
      ),
      cityBounds: Object.fromEntries(data.cities!.map((city) => [city.id, city.bounds])),
    }),
  );
  return hash;
}
async function catalogueService() {
  const { CatalogueService } = await import('../server/cloudflare/catalogue-service');
  const db = new DatabaseSync(':memory:');
  const service = new CatalogueService(
    {
      storage: {
        sql: {
          exec(sql, ...values) {
            if (!values.length && !/^\s*(select|with|pragma)/i.test(sql)) db.exec(sql);
            const rows =
              values.length || /^\s*(select|with|pragma)/i.test(sql)
                ? (db.prepare(sql).all(...values) as Record<string, unknown>[])
                : [];
            return { toArray: () => rows };
          },
        },
        transactionSync(action) {
          db.exec('BEGIN');
          try {
            const result = action();
            db.exec('COMMIT');
            return result;
          } catch (error) {
            db.exec('ROLLBACK');
            throw error;
          }
        },
      },
    },
    env,
  );
  objects.set('catalogue', service as never);
  return service;
}
const visit = async (path: string, init?: RequestInit) =>
  (await worker).fetch(new Request('https://gaute.beer' + path, init));
const catalogue = () => hostedCatalogue(structuredClone(syntheticCatalogue));

test('maps are served whole, in byte ranges and conditionally from the bucket', async () => {
  files.set('maps/releases/t/city.pmtiles', '0123456789');
  const read = (headers: HeadersInit = {}, method = 'GET', path = 'releases/t/city.pmtiles') =>
    mapFile(new Request('https://gaute.beer/maps/' + path, { method, headers }), env, path);

  const whole = await read();
  assert.equal(whole.status, 200);
  assert.equal(whole.headers.get('Content-Length'), '10');
  assert.match(whole.headers.get('Cache-Control')!, /immutable/);
  assert.equal(await whole.text(), '0123456789');
  const tag = whole.headers.get('ETag')!;

  for (const [range, content, text] of [
    ['bytes=2-4', 'bytes 2-4/10', '234'],
    ['bytes=7-', 'bytes 7-9/10', '789'],
    ['bytes=8-99', 'bytes 8-9/10', '89'],
    ['bytes=-3', 'bytes 7-9/10', '789'],
  ]) {
    const part = await read({ Range: range, 'If-Match': tag });
    assert.equal(part.status, 206, range);
    assert.equal(part.headers.get('Content-Range'), content);
    assert.equal(await part.text(), text);
  }
  const outside = await read({ Range: 'bytes=50-60' });
  assert.equal(outside.status, 416);
  assert.equal(outside.headers.get('Content-Range'), 'bytes */10');
  assert.equal(outside.headers.get('Cache-Control'), 'no-store');

  assert.equal((await read({ 'If-None-Match': tag })).status, 304);
  assert.equal((await read({ 'If-Match': '"replaced"' })).status, 412);
  const head = await read({}, 'HEAD');
  assert.equal(head.headers.get('Content-Length'), '10');
  assert.equal(await head.text(), '');
  assert.equal((await read({}, 'OPTIONS')).headers.get('Access-Control-Allow-Origin'), '*');
  assert.equal((await read({}, 'POST')).status, 405);
  assert.equal((await read({}, 'GET', 'releases/t/none.pmtiles')).status, 404);
  assert.equal((await read({}, 'GET', '%E0%A4%A')).status, 404);
});

test('the Worker serves the app, hides private files and answers catalogue pages from one object', async () => {
  await catalogueService();
  const data = catalogue();
  const hash = publish(data);
  const redirect = await (
    await worker
  ).fetch(new Request('https://www.gaute.beer/venue/a?from=share'));
  assert.equal(redirect.status, 301);
  assert.equal(redirect.headers.get('Location'), 'https://gaute.beer/venue/a?from=share');

  const secure = await (await worker).fetch(new Request('http://gaute.beer/friends?a=1'));
  assert.equal(secure.status, 301);
  assert.equal(secure.headers.get('Location'), 'https://gaute.beer/friends?a=1');

  assert.match(await (await visit('/friends')).text(), /app/);
  assert.equal((await visit('/.secret')).status, 404);
  assert.equal((await visit('/.app-template.html')).status, 404);
  assert.equal(await (await visit('/.well-known/assetlinks.json')).text(), '[]');

  const first = await visit('/api/catalogue?full=1&cities=oslo');
  assert.equal(first.status, 200);
  const again = await visit('/api/catalogue?full=1&cities=oslo', {
    headers: { 'If-None-Match': first.headers.get('ETag')! },
  });
  assert.equal(again.status, 304);
  assert.match(hash, /^[0-9a-f]{64}$/);
  const venue = data.venues[0]!;
  assert.match(await (await visit('/venue/' + venue.id)).text(), /Beer prices/);
  assert.match(await (await visit('/sitemap.xml')).text(), new RegExp(venue.id));
  assert.equal((await visit('/venue/none')).status, 404);
});

test('backend requests carry the visitor address and a secret that visitors cannot supply', async (t) => {
  const sent: Request[] = [];
  t.mock.method(globalThis, 'fetch', async (request: Request) => {
    sent.push(request);
    return new Response('ok');
  });
  await visit('/convex-http/api/auth/get-session?x=1', {
    headers: {
      'CF-Connecting-IP': '192.0.2.7',
      'X-Gaute-Proxy': 'guess',
      'X-Gaute-Client-IP': '203.0.113.9',
    },
  });
  await visit('/api/1.38.0/sync');
  await visit('/version');
  assert.deepEqual(
    sent.map((request) => request.url),
    [
      'https://example.convex.site/api/auth/get-session?x=1',
      'https://example.convex.cloud/api/1.38.0/sync',
      'https://example.convex.cloud/version',
    ],
  );
  assert.equal(sent[0]!.headers.get('X-Gaute-Proxy'), 'synthetic-proxy-secret');
  assert.equal(sent[0]!.headers.get('X-Gaute-Client-IP'), '192.0.2.7');
  assert.equal(sent[1]!.headers.get('X-Gaute-Client-IP'), '');
});

test('a publication changes the venue index first and restores it when the pointer cannot move', async (t) => {
  const service = (await catalogueService()) as unknown as {
    activate(next: Catalogue): Promise<void>;
  };
  const active = catalogue();
  const before = publish(active);
  const next = structuredClone(active);
  next.venues[0]!.name = 'Renamed example pub';
  const calls: any[] = [];
  let status = 'success';
  t.mock.method(globalThis, 'fetch', async (url: string, init: RequestInit) => {
    calls.push({ url, init, body: JSON.parse(init.body as string) });
    return Response.json({ status });
  });

  status = 'error';
  await assert.rejects(() => service.activate(next), /venue index could not be updated/);
  assert.equal(JSON.parse(files.get('catalogue/current.json')!).hash, before);

  status = 'success';
  calls.length = 0;
  const put = t.mock.method(bucket, 'put', async (key: string, text: string) => {
    if (key === 'catalogue/current.json') throw Error('storage outage');
    files.set(key, text);
  });
  await assert.rejects(() => service.activate(next), /storage outage/);
  put.mock.restore();
  assert.deepEqual(
    calls.map((call) => call.body.args.set.map((row: { name: string }) => row.name)),
    [['Renamed example pub'], [active.venues[0]!.name]],
  );

  calls.length = 0;
  await service.activate(next);
  assert.equal(calls.length, 1);
  assert.equal(calls[0].url, 'https://example.convex.cloud/api/mutation');
  assert.equal(calls[0].init.headers.Authorization, 'Convex synthetic-deploy-key');
  assert.equal(calls[0].body.path, 'venueIndex:apply');
  const { hash } = JSON.parse(files.get('catalogue/current.json')!);
  assert.notEqual(hash, before);
  assert.equal(
    JSON.parse(files.get(`catalogue/${hash}.json`)!).venues[0].name,
    next.venues[0]!.name,
  );
  assert.match(await (await visit('/venue/' + next.venues[0]!.id)).text(), /Renamed example pub/);
});

test('applying venue index changes leaves the same rows as replacing the whole index', async () => {
  const t = convexTest({
    schema,
    modules: {
      '../convex/_generated/server.js': () => import('../convex/_generated/server.js'),
      '../convex/venueIndex.ts': () => import('../convex/venueIndex'),
    },
  });
  const apply = makeFunctionReference<'mutation'>('venueIndex:apply') as any;
  const rows = async () =>
    (await t.run((ctx) => ctx.db.query('venues').collect()))
      .map(({ _id, _creationTime, ...row }) => row)
      .sort((a, b) => a.key.localeCompare(b.key));
  const before = venueIndexWithRedirects(catalogue().venues.slice(0, 4));
  await t.mutation(apply, venueIndexChanges([], before));
  assert.equal((await rows()).length, 4);

  const after = [{ ...before[0]!, name: 'Moved example pub' }, ...before.slice(2)];
  const changes = venueIndexChanges(before, after);
  assert.deepEqual(
    changes.set.map((row) => row.key),
    [before[0]!.key],
  );
  assert.deepEqual(changes.remove, [before[1]!.key]);
  await t.mutation(apply, changes);
  assert.deepEqual(
    await rows(),
    JSON.parse(JSON.stringify(after)).sort((a: any, b: any) => a.key.localeCompare(b.key)),
  );
  assert.deepEqual(venueIndexChanges(after, after), { set: [], remove: [] });
});

test('the scheduled copy holds every price suggestion and contribution record', async () => {
  const service = (await catalogueService()) as unknown as { database(): any };
  const { PriceProposals } = await import('../server/hosted/price-proposals');
  const database = service.database();
  new PriceProposals(database);
  database
    .prepare(
      "INSERT INTO price_proposals VALUES ('p1','v1','','500',90,'NOK','',1,1,'pending',NULL)",
    )
    .all();
  database.exec('CREATE TABLE _cf_KV (key TEXT)');
  await (await worker).scheduled();
  const [[key, text]] = [...backups];
  assert.match(key!, /^service\/\d{4}-\d{2}-\d{2}\.json$/);
  const tables = JSON.parse(text!);
  assert.deepEqual(Object.keys(tables), ['price_check_ins', 'price_proposals']);
  assert.equal(tables.price_proposals[0].id, 'p1');
});
