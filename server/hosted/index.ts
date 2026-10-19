import { deliverPush } from '../queue/push';
import { Expo } from 'expo-server-sdk';
import { Agent } from 'undici';
import http, { type IncomingMessage, type ServerResponse } from 'node:http';
import { mkdirSync, readFileSync, statSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { once } from 'node:events';
import { SharedQueue, bearer, identities, body, handle, json, noContent } from '../queue/queue';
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
  async function fetch(request: Request): Promise<Response> {
    return handle(async () => {
      const url = new URL(request.url),
        pathname = url.pathname,
        method = request.method;
      if (method === 'OPTIONS' && (pathname.startsWith('/api/') || pathname === '/updates'))
        return noContent();
      if (pathname === '/health')
        return method === 'GET' || method === 'HEAD'
          ? json({ ok: true })
          : json({ error: 'Method not allowed' }, 405);
      if (pathname === '/api/live-sse') return queueStream(request, db);
      if (pathname === '/api/catalogue') {
        if (method !== 'GET' && method !== 'HEAD') return json({ error: 'GET required' }, 405);
        const seed = loadCatalogue();
        const value =
          url.searchParams.get('full') === '1'
            ? seed.text
            : JSON.stringify({
                ...seed.data,
                venues: seed.data.venues.map((v) => {
                  const offer = cheapest(v, new Date());
                  return {
                    ...v,
                    offers: offer
                      ? [{ ...offer, displayCondition: conditionLabel(offer.condition) }]
                      : [],
                  };
                }),
              });
        return new Response(method === 'HEAD' ? null : value, {
          headers: {
            'Content-Type': 'application/json; charset=utf-8',
            'Access-Control-Allow-Origin': '*',
            'Cache-Control': 'no-store',
            'X-Content-Type-Options': 'nosniff',
          },
        });
      }
      if (pathname.startsWith('/api/')) {
        if (pathname === '/api/queues' && method === 'POST') {
          const input = request.body ? await body(request) : {};
          return json(await queue.create(input?.name), 201);
        }
        if (pathname === '/api/queue' && method === 'GET')
          return json(await queue.get(bearer(request), identities(request)));
        if (method !== 'POST') return json({ error: 'Method not allowed' }, 405);
        const token = bearer(request),
          auth = identities(request);
        if (pathname === '/api/queue') {
          const input = await body(request);
          return json(await queue.apply(token, input?.operations, auth));
        }
        if (pathname === '/api/members')
          return json(await queue.member(token, await body(request), auth));
        if (pathname === '/api/payment-rounds')
          return json(await queue.paymentRounds(token, await body(request), auth));
        if (pathname === '/api/ratings')
          return json(await queue.ratings(token, await body(request), auth));
        if (pathname === '/api/routes')
          return json(await queue.routes(token, await body(request, 262144), auth));
        if (pathname === '/api/notifications')
          return json(await queue.notifications(token, await body(request), auth));
        if (pathname === '/api/come-here') return json(await queue.comeHere(token, auth));
        if (pathname === '/api/presence')
          return json(await queue.presence(token, await body(request), auth));
        if (pathname === '/api/share') {
          if (request.body) await body(request);
          return json(await queue.viewShare(token, auth));
        }
        return json({ error: 'Not found' }, 404);
      }
      if (method !== 'GET' && method !== 'HEAD')
        return new Response('Method not allowed', { status: 405, headers: { Allow: 'GET, HEAD' } });
      if (pathname === '/apk') return apkDownload(request, config.apkFile);
      if (pathname === '/updates') return expoUpdate(request, config.updatesDir);
      if (pathname.startsWith('/assets/')) {
        const name = pathname.slice('/assets/'.length);
        if (/^[-A-Za-z0-9_]{43}\.[a-zA-Z0-9]+$/.test(name)) {
          const file = containedFile(path.join(config.updatesDir, 'assets'), '/' + name);
          if (file) return staticFile(request, file, true);
        }
        // The web export also has /assets; continue with its bounded static lookup.
      }
      const file = containedFile(config.webDir, pathname);
      if (file) return staticFile(request, file, /\/(?:_expo\/static|assets)\//.test(pathname));
      if (
        pathname === '/account' ||
        pathname === '/notifications' ||
        pathname === '/directory' ||
        pathname === '/join' ||
        pathname === '/queue-map' ||
        /^\/venue\/[^/]+\/?$/.test(pathname)
      ) {
        const page = containedFile(config.webDir, pathname.replace(/\/$/, '') + '.html');
        if (page) return staticFile(request, page);
      }
      if (
        /^\/(?:account|notifications|join|route|queue-map|about|directory)?\/?$/.test(pathname) ||
        /^\/venue\/[^/]+\/?$/.test(pathname)
      ) {
        const index = containedFile(config.webDir, '/index.html');
        if (index) return staticFile(request, index);
      }
      return new Response('Not found', {
        status: 404,
        headers: { 'X-Content-Type-Options': 'nosniff' },
      });
    });
  }
  return { config, db, fetch, close: () => db.close() };
}
export type HostedApp = ReturnType<typeof createHostedApp>;
async function sendResponse(response: Response, res: ServerResponse) {
  res.writeHead(response.status, Object.fromEntries(response.headers));
  if (!response.body) {
    res.end();
    return;
  }
  const reader = response.body.getReader();
  const disconnected = new AbortController();
  const cancel = () => {
    disconnected.abort();
    void reader.cancel().catch(() => {});
  };
  res.once('close', cancel);
  try {
    res.flushHeaders();
    for (;;) {
      const { value, done } = await reader.read();
      if (done || res.destroyed) break;
      if (!res.write(value)) await once(res, 'drain', { signal: disconnected.signal });
    }
    if (!res.destroyed) res.end();
  } catch {
    if (!res.destroyed) res.destroy();
  } finally {
    res.off('close', cancel);
    await reader.cancel().catch(() => {});
    reader.releaseLock();
  }
}
// Cancellation must drain an oversized upload, not destroy the TCP socket before
// the shared bounded body reader can return its HTTP 413 response.
function incomingBody(req: IncomingMessage) {
  let finished = false,
    detach = () => {};
  return new ReadableStream<Uint8Array>({
    start(controller) {
      const clear = () => {
        req.off('data', data);
        req.off('end', end);
        req.off('error', error);
      };
      const data = (chunk: Buffer) => {
        if (finished) return;
        controller.enqueue(chunk);
        if ((controller.desiredSize || 0) <= 0) req.pause();
      };
      const end = () => {
        if (finished) return;
        finished = true;
        clear();
        controller.close();
      };
      const error = () => {
        if (finished) return;
        finished = true;
        clear();
        controller.error(Error('Request interrupted'));
      };
      req.on('data', data);
      req.once('end', end);
      req.once('error', error);
      req.pause();
      // Detach the stream consumers on cancel; remaining upload bytes are discarded.
      detach = clear;
    },
    pull() {
      if (!finished) req.resume();
    },
    cancel() {
      if (finished) return;
      finished = true;
      detach();
      req.resume();
    },
  });
}
export function nodeHandler(app: HostedApp) {
  return async (req: IncomingMessage, res: ServerResponse) => {
    try {
      const controller = new AbortController();
      req.once('aborted', () => controller.abort());
      const headers = new Headers();
      for (const [name, value] of Object.entries(req.headers))
        if (value !== undefined) headers.set(name, Array.isArray(value) ? value.join(',') : value);
      const method = req.method || 'GET',
        request = new Request(new URL(req.url || '/', 'http://localhost'), {
          method,
          headers,
          signal: controller.signal,
          ...(method === 'GET' || method === 'HEAD'
            ? {}
            : { body: incomingBody(req), duplex: 'half' }),
        } as RequestInit);
      const response = await app.fetch(request);
      if (request.body && !request.body.locked) await request.body.cancel().catch(() => {});
      await sendResponse(response, res);
    } catch {
      if (!res.headersSent) res.writeHead(500, { 'Content-Type': 'application/json' });
      if (!res.destroyed) res.end('{"error":"Service unavailable"}');
    }
  };
}
export async function startServer(config: HostedConfig = hostedConfig()) {
  const app = createHostedApp(config),
    server = http.createServer(nodeHandler(app));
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
