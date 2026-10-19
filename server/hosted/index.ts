import { deliverPush } from '../queue/push';
import { Expo } from 'expo-server-sdk';
import { Agent } from 'undici';
import { createServer } from 'node:http';
import { Hono, type Context } from 'hono';
import { getRequestListener } from '@hono/node-server';
import { cors } from 'hono/cors';
import { bodyLimit } from 'hono/body-limit';
import { mkdirSync, readFileSync, statSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { SharedQueue, bearer, identities, type QueueHeaders } from '../queue/queue';
import { QueueError } from '../queue/error';
import { parseInput, changesSchema, memberSchema } from '../queue/schemas';
import { queueStream } from '../queue/queue-stream';
import { cheapest, type Catalogue } from '../../src/lib/domain';
import { conditionLabel } from '../../src/lib/copy';
import { SQLiteDatabase } from './sqlite';
import { apkDownload, containedFile, expoUpdate, staticFile } from './files';

const project = fileURLToPath(new URL('../../', import.meta.url));
export type HostedConfig = {
  host: string;
  port: number;
  dataDir: string;
  webDir: string;
  catalogueFile: string;
  apkFile: string;
  updatesDir: string;
};
function absolute(value: string | undefined, fallback: string, name: string) {
  const result = value || fallback;
  if (!path.isAbsolute(result)) throw Error(name + ' must be an absolute path');
  return path.normalize(result);
}
export function hostedConfig(env: Record<string, string | undefined> = process.env): HostedConfig {
  const port = Number(env.GAUTE_PORT || 4790);
  if (!Number.isInteger(port) || port < 0 || port > 65535)
    throw Error('GAUTE_PORT must be a valid port');
  const dataDir = absolute(env.GAUTE_DATA_DIR, path.join(project, 'var/hosted'), 'GAUTE_DATA_DIR');
  return {
    host: env.GAUTE_HOST || '127.0.0.1',
    port,
    dataDir,
    webDir: absolute(env.GAUTE_WEB_DIR, path.join(project, 'web-build'), 'GAUTE_WEB_DIR'),
    catalogueFile: absolute(
      env.GAUTE_CATALOGUE_FILE,
      path.join(project, 'src/data/catalogue.json'),
      'GAUTE_CATALOGUE_FILE',
    ),
    apkFile: absolute(
      env.GAUTE_APK_FILE,
      path.join(project, 'artifacts', 'gaute.apk'),
      'GAUTE_APK_FILE',
    ),
    updatesDir: absolute(env.GAUTE_UPDATES_DIR, path.join(dataDir, 'updates'), 'GAUTE_UPDATES_DIR'),
  };
}
export function createHostedApp(config: HostedConfig = hostedConfig()) {
  mkdirSync(config.dataDir, { recursive: true, mode: 0o700 });
  const db = new SQLiteDatabase(path.join(config.dataDir, 'queues.sqlite')),
    queue = new SharedQueue(db, (id) => loadCatalogue().data.venues.find((v) => v.id === id));
  let catalogue: { stamp: string; text: string; data: Catalogue } | undefined;
  function loadCatalogue() {
    const stat = statSync(config.catalogueFile),
      stamp = stat.mtimeMs + ':' + stat.size;
    if (catalogue?.stamp !== stamp) {
      const text = readFileSync(config.catalogueFile, 'utf8'),
        data = JSON.parse(text) as Catalogue;
      if (!Array.isArray(data.venues)) throw Error('Invalid catalogue');
      catalogue = { stamp, text, data };
    }
    return catalogue!;
  }
  try {
    loadCatalogue();
  } catch (error) {
    db.close();
    throw error;
  }
  const app = new Hono();
  app.use('*', async (c, next) => {
    c.header('X-Content-Type-Options', 'nosniff');
    c.header('Referrer-Policy', 'no-referrer');
    await next();
  });
  app.onError((error) => {
    if (error instanceof QueueError)
      return Response.json({ error: error.message }, { status: error.status });
    console.error('Queue request failed', error instanceof Error ? error.message : 'Unknown error');
    return Response.json({ error: 'Queue service unavailable. Please retry.' }, { status: 503 });
  });
  const corsOptions = {
    origin: '*',
    allowMethods: ['GET', 'POST', 'OPTIONS'],
    allowHeaders: ['Authorization', 'Content-Type', 'X-Queue-Member', 'X-Queue-Admin'],
  };
  const api = new Hono<{ Variables: { token: string; auth: QueueHeaders } }>();
  api.use('*', cors(corsOptions), async (c, next) => {
    c.header('Cache-Control', 'no-store');
    await next();
  });
  const limited = (maxSize: number) =>
    bodyLimit({ maxSize, onError: (c) => c.json({ error: 'Request too large' }, 413) });
  const normalLimit = limited(65536),
    routeLimit = limited(262144);
  api.get('/catalogue', (c) => {
    const seed = loadCatalogue();
    if (c.req.query('full') === '1')
      return c.body(seed.text, 200, {
        'Content-Type': 'application/json; charset=utf-8',
      });
    return c.json({
      ...seed.data,
      venues: seed.data.venues.map((venue) => {
        const offer = cheapest(venue, new Date());
        return {
          ...venue,
          offers: offer ? [{ ...offer, displayCondition: conditionLabel(offer.condition) }] : [],
        };
      }),
    });
  });
  api.all('/catalogue', (c) => c.json({ error: 'GET required' }, 405));
  api.post('/queues', normalLimit, async (c) => {
    const input = parseInput(memberSchema, c.req.raw.body ? await readJson(c) : {});
    return c.json(await queue.create(input.name), 201);
  });
  api.get('/live-sse', (c) =>
    c.req.method === 'HEAD' ? c.json({ error: 'GET required' }, 405) : queueStream(c.req.raw, db),
  );
  api.all('/live-sse', (c) => c.json({ error: 'GET required' }, 405));
  api.use('*', async (c, next) => {
    if (c.req.method !== 'POST' && !(c.req.path === '/api/queue' && c.req.method === 'GET'))
      return c.json({ error: 'Method not allowed' }, 405);
    c.set('token', bearer(c.req.raw));
    c.set('auth', identities(c.req.raw));
    await next();
  });
  api.use('*', (c, next) =>
    c.req.method === 'POST'
      ? (c.req.path === '/api/routes' ? routeLimit : normalLimit)(c, next)
      : next(),
  );
  api.get('/queue', async (c) => c.json(await queue.get(c.get('token'), c.get('auth'))));
  api.post('/queue', async (c) => {
    const input = parseInput(changesSchema, await readJson(c));
    return c.json(await queue.apply(c.get('token'), input.operations, c.get('auth')));
  });
  api.post('/members', async (c) =>
    c.json(await queue.member(c.get('token'), await readJson(c), c.get('auth'))),
  );
  api.post('/payment-rounds', async (c) =>
    c.json(await queue.paymentRounds(c.get('token'), await readJson(c), c.get('auth'))),
  );
  api.post('/ratings', async (c) =>
    c.json(await queue.ratings(c.get('token'), await readJson(c), c.get('auth'))),
  );
  api.post('/routes', async (c) =>
    c.json(await queue.routes(c.get('token'), await readJson(c), c.get('auth'))),
  );
  api.post('/notifications', async (c) =>
    c.json(await queue.notifications(c.get('token'), await readJson(c), c.get('auth'))),
  );
  api.post('/come-here', async (c) => c.json(await queue.comeHere(c.get('token'), c.get('auth'))));
  api.post('/presence', async (c) =>
    c.json(await queue.presence(c.get('token'), await readJson(c), c.get('auth'))),
  );
  api.post('/share', async (c) => {
    if (c.req.raw.body) await readJson(c);
    return c.json(await queue.viewShare(c.get('token'), c.get('auth')));
  });
  api.all('*', (c) => c.json({ error: 'Not found' }, 404));
  app.route('/api', api);
  app.get('/health', (c) => {
    c.header('Cache-Control', 'no-store');
    return c.json({ ok: true });
  });
  app.all('/health', (c) => c.json({ error: 'Method not allowed' }, 405));
  app.use('/updates', cors(corsOptions));
  app.use('*', async (c, next) =>
    c.req.method === 'GET' || c.req.method === 'HEAD'
      ? next()
      : c.text('Method not allowed', 405, { Allow: 'GET, HEAD' }),
  );
  app.get('/apk', (c) => apkDownload(c.req.raw, config.apkFile));
  app.get('/updates', (c) => expoUpdate(c.req.raw, config.updatesDir));
  app.get('/assets/:name', async (c, next) => {
    const name = c.req.param('name');
    if (/^[-A-Za-z0-9_]{43}\.[a-zA-Z0-9]+$/.test(name)) {
      const file = containedFile(path.join(config.updatesDir, 'assets'), '/' + name);
      if (file) return staticFile(c.req.raw, file, true);
    }
    await next();
  });
  app.get('*', (c) => {
    const pathname = new URL(c.req.url).pathname;
    const file = containedFile(config.webDir, pathname);
    if (file) return staticFile(c.req.raw, file, /\/(?:_expo\/static|assets)\//.test(pathname));
    if (
      ['/account', '/notifications', '/directory', '/join', '/queue-map'].includes(pathname) ||
      /^\/venue\/[^/]+\/?$/.test(pathname)
    ) {
      const page = containedFile(config.webDir, pathname.replace(/\/$/, '') + '.html');
      if (page) return staticFile(c.req.raw, page);
    }
    if (
      /^\/(?:account|notifications|join|route|queue-map|about|directory)?\/?$/.test(pathname) ||
      /^\/venue\/[^/]+\/?$/.test(pathname)
    ) {
      const index = containedFile(config.webDir, '/index.html');
      if (index) return staticFile(c.req.raw, index);
    }
    return c.text('Not found', 404);
  });
  return { config, db, fetch: app.fetch, close: () => db.close() };
}
async function readJson(c: Context): Promise<unknown> {
  if (!c.req.raw.body) throw new QueueError(400, 'Request body required');
  try {
    return await c.req.json<unknown>();
  } catch {
    throw new QueueError(400, 'Invalid JSON');
  }
}
export async function startServer(config: HostedConfig = hostedConfig()) {
  const app = createHostedApp(config),
    server = createServer(getRequestListener(app.fetch, { overrideGlobalObjects: false }));
  server.requestTimeout = 30000;
  server.headersTimeout = 15000;
  server.keepAliveTimeout = 5000;
  try {
    await new Promise<void>((resolve, reject) => {
      server.once('error', reject);
      server.listen(config.port, config.host, () => {
        server.off('error', reject);
        resolve();
      });
    });
  } catch (error) {
    app.close();
    throw error;
  }
  const pushAgent = new Agent({ connectTimeout: 10000, headersTimeout: 10000, bodyTimeout: 10000 });
  const expo = new Expo({
    httpAgent: pushAgent,
    accessToken: process.env.EXPO_ACCESS_TOKEN,
    maxConcurrentRequests: 1,
  });
  let pushRunning: Promise<void> | undefined;
  const deliver = () => {
    if (pushRunning) return;
    pushRunning = deliverPush(app.db, expo)
      .catch(() => console.error('Push worker unavailable'))
      .finally(() => {
        pushRunning = undefined;
      });
  };
  const pushTimer = setInterval(deliver, 5000);
  pushTimer.unref();
  deliver();
  const close = async () => {
    clearInterval(pushTimer);
    await pushRunning;
    await pushAgent.close();
    server.closeAllConnections();
    await new Promise<void>((resolve, reject) =>
      server.close((error) => (error ? reject(error) : resolve())),
    );
    app.close();
  };
  return { app, server, close };
}
if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  void startServer()
    .then(({ server, close }) => {
      const address = server.address();
      console.log(
        'Gaute service listening on ' +
          (typeof address === 'object' && address ? address.port : 'configured port'),
      );
      let stopping = false;
      for (const signal of ['SIGTERM', 'SIGINT'] as const)
        process.once(signal, () => {
          if (stopping) return;
          stopping = true;
          void close().catch(() => {
            process.exitCode = 1;
          });
        });
    })
    .catch(() => {
      console.error('Gaute service failed to start; check deployment configuration.');
      process.exitCode = 1;
    });
}
