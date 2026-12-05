import { createServer, request as httpRequest } from 'node:http';
import { createHash } from 'node:crypto';
import { Hono, type Context } from 'hono';
import { getRequestListener } from '@hono/node-server';
import { cors } from 'hono/cors';
import { bodyLimit } from 'hono/body-limit';
import { PriceProposals } from './price-proposals';
import { CatalogueContributions, ContributionError } from './catalogue-contributions';
import { contributionAPI } from './contribution-api';
import type { Position } from '../../src/lib/location-accuracy';
import type { PriceProposalInput } from '../../src/lib/price-proposals';
import { readFileSync, statSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { cheapest, type Catalogue } from '../../src/lib/domain';
import { offerTermsText } from '../../src/lib/offer-terms';
import { isAppPath } from '../../src/lib/navigation';
import { hostedCatalogue } from './catalogue';
import { fetchPublicRecord, recordPage } from './record-page';
import { isCurrency } from '../../src/lib/cities';
import {
  publicPages,
  publicSitemap,
  unavailableVenuePage,
  venuePath,
} from '../../scripts/web-public';
import {
  containedFile,
  expoUpdate,
  publishedAndroidRelease,
  readPlayRelease,
  security,
  staticFile,
} from './files';

const project = fileURLToPath(new URL('../../', import.meta.url));
export type HostedConfig = {
  host: string;
  port: number;
  dataDir: string;
  webDir: string;
  catalogueFile: string;
  androidReleaseFile: string;
  updatesDir: string;
  contributionPublisherSocket?: string;
  /** Convex's HTTP endpoint, reached privately for shared record pages. */
  convexUrl?: string;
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
      path.join(dataDir, 'catalogue.json'),
      'GAUTE_CATALOGUE_FILE',
    ),
    androidReleaseFile: absolute(
      env.GAUTE_PLAY_RELEASE_FILE,
      path.join(dataDir, 'play-release.json'),
      'GAUTE_PLAY_RELEASE_FILE',
    ),
    updatesDir: absolute(env.GAUTE_UPDATES_DIR, path.join(dataDir, 'updates'), 'GAUTE_UPDATES_DIR'),
    convexUrl: env.GAUTE_CONVEX_URL || 'http://127.0.0.1:3210',
    ...(env.GAUTE_CONTRIBUTIONS_SOCKET
      ? {
          contributionPublisherSocket: absolute(
            env.GAUTE_CONTRIBUTIONS_SOCKET,
            '',
            'GAUTE_CONTRIBUTIONS_SOCKET',
          ),
        }
      : {}),
  };
}
/**
 * Encoded catalogue packets, least recently used first out, bounded so
 * arbitrary city combinations cannot grow memory without limit. Bodies are kept
 * as UTF-8 bytes: their size is exact (a JavaScript string of non-Latin-1 text
 * can take twice its length in memory) and they live outside the JS heap.
 */
export class PacketCache {
  private packets = new Map<string, Uint8Array>();
  /** Bytes held: bodies plus their keys (two bytes per key character). */
  bytes = 0;
  private encoder = new TextEncoder();
  constructor(
    private readonly maxBytes = 96 * 1024 * 1024,
    private readonly maxEntries = 256,
  ) {}
  get size() {
    return this.packets.size;
  }
  get(key: string, build: () => string): Uint8Array {
    const hit = this.packets.get(key);
    if (hit !== undefined) {
      // Most recently used last; the entry and its size are unchanged.
      this.packets.delete(key);
      this.packets.set(key, hit);
      return hit;
    }
    const body = this.encoder.encode(build());
    if (this.cost(key, body) > this.maxBytes) return body;
    this.packets.set(key, body);
    this.bytes += this.cost(key, body);
    for (const [oldest, value] of this.packets) {
      if (this.bytes <= this.maxBytes && this.packets.size <= this.maxEntries) break;
      this.packets.delete(oldest);
      this.bytes -= this.cost(oldest, value);
    }
    return body;
  }
  private cost(key: string, body: Uint8Array) {
    return body.byteLength + key.length * 2;
  }
}

type HostedDependencies = { githubFetch?: typeof fetch };
export function createHostedApp(
  config: HostedConfig = hostedConfig(),
  dependencies: HostedDependencies = {},
) {
  type LoadedCatalogue = {
    stamp: string;
    text: string;
    data: Catalogue;
    hash: string;
    /** Encoded full packets per scope, valid for this publication only. */
    packets: PacketCache;
  };
  let catalogue: LoadedCatalogue | undefined;
  function loadCatalogue() {
    const stat = statSync(config.catalogueFile, { bigint: true }),
      stamp = [stat.dev, stat.ino, stat.mtimeNs, stat.size].join(':');
    if (catalogue?.stamp !== stamp) {
      const data = hostedCatalogue(JSON.parse(readFileSync(config.catalogueFile, 'utf8'))),
        text = JSON.stringify(data);
      catalogue = {
        stamp,
        text,
        data,
        hash: createHash('sha256').update(text).digest('hex'),
        // City-scoped refreshes are the common request; keep their encoded bodies.
        packets: new PacketCache(),
      };
    }
    return catalogue!;
  }
  loadCatalogue();
  let proposals: PriceProposals | undefined;
  const proposalStore = () => (proposals ??= new PriceProposals(config.dataDir));
  let contributions: CatalogueContributions | undefined;
  const contributionStore = () => (contributions ??= new CatalogueContributions(config.dataDir));
  let template: string | undefined;
  function appTemplate() {
    if (template === undefined) {
      try {
        template = readFileSync(path.join(config.webDir, '.app-template.html'), 'utf8');
      } catch {
        template = readFileSync(path.join(config.webDir, 'index.html'), 'utf8');
      }
    }
    return template;
  }
  const app = new Hono();
  app.use('*', async (c, next) => {
    for (const [name, value] of Object.entries(security)) c.header(name, value);
    await next();
  });
  app.onError((error) => {
    console.error(
      'Hosted request failed',
      error instanceof Error ? error.message : 'Unknown error',
    );
    return Response.json({ error: 'Service unavailable. Please retry.' }, { status: 503 });
  });
  const corsOptions = {
    origin: '*',
    allowMethods: ['GET', 'POST', 'OPTIONS'],
    allowHeaders: ['Content-Type', 'If-None-Match', 'Authorization', 'Idempotency-Key'],
    exposeHeaders: ['ETag'],
  };
  const api = new Hono();
  api.use('*', cors(corsOptions), async (c, next) => {
    c.header('Cache-Control', 'no-store');
    await next();
  });
  api.route(
    '/catalogue/contributions',
    contributionAPI({
      store: contributionStore,
      githubFetch: dependencies.githubFetch,
      catalogue: () => loadCatalogue().data,
      ...(config.contributionPublisherSocket
        ? {
            publish: async (id: string, actorId: string) => {
              await new Promise<void>((resolve, reject) => {
                const request = httpRequest(
                  {
                    socketPath: config.contributionPublisherSocket,
                    path: '/publish',
                    method: 'POST',
                    headers: { 'Content-Type': 'application/json' },
                  },
                  (response) => {
                    response.resume();
                    response.on('end', () =>
                      response.statusCode === 200
                        ? resolve()
                        : reject(
                            new ContributionError(
                              'Publication did not complete. Check the submission status before retrying.',
                              response.statusCode === 409 ? 409 : 503,
                            ),
                          ),
                    );
                  },
                );
                request.on('error', () =>
                  reject(
                    new ContributionError(
                      'Catalogue publisher unavailable. Retry the same submission later.',
                      503,
                    ),
                  ),
                );
                request.end(JSON.stringify({ id, actorId }));
              });
              return contributionStore().get(contributionStore().authenticateActor(actorId), id);
            },
          }
        : {}),
    }),
  );
  api.get('/catalogue', (c) => {
    const seed = loadCatalogue();
    const requested = c.req.query('cities');
    const cities = requested?.split(',');
    if (
      requested !== undefined &&
      requested !== 'all' &&
      !cities!.every((id) => seed.data.cities!.some((city) => city.id === id))
    )
      return c.json({ error: 'Unknown city' }, 400);
    // Absent capability means the original clients, which reject the entire
    // packet when any city or price uses a currency they do not understand.
    const capability = c.req.query('supportedCurrencies');
    const currencies = capability === undefined ? ['NOK', 'SEK', 'DKK'] : capability.split(',');
    if (!currencies.length || !currencies.every(isCurrency))
      return c.json({ error: 'Invalid supportedCurrencies' }, 400);
    const metadata = seed.data.cities!.filter((city) => currencies.includes(city.currency));
    if (!metadata.length) return c.json({ error: 'No supported cities' }, 400);
    const allowedCities = new Set(metadata.map((city) => city.id));
    if (
      requested !== undefined &&
      requested !== 'all' &&
      !cities!.every((id) => allowedCities.has(id))
    )
      return c.json({ error: 'City requires an unsupported currency' }, 400);
    const scope =
      requested === undefined || requested === 'all' ? 'all' : [...new Set(cities)].sort();
    const currencyScope = [...new Set(currencies)].sort();
    const full = c.req.query('full') === '1';
    if (full) {
      // Bind validators to both filters; a legacy validator cannot hide EUR
      // discovery after a client upgrade, even when the underlying file is unchanged.
      // Answer unchanged refreshes before filtering or encoding any venues.
      const etag =
        '"' +
        createHash('sha256')
          .update(JSON.stringify([seed.hash, currencyScope, scope]))
          .digest('hex') +
        '"';
      c.header('ETag', etag);
      if (
        c.req
          .header('If-None-Match')
          ?.split(',')
          .some((tag) => {
            const value = tag.trim().replace(/^W\//, '');
            return value === '*' || value === etag;
          })
      )
        return c.body(null, 304);
    }
    const select = () => {
      const venues = seed.data.venues
        .filter(
          (venue) =>
            allowedCities.has(venue.city!) &&
            (requested === undefined || requested === 'all' || cities!.includes(venue.city!)),
        )
        .map((venue) => ({
          ...venue,
          offers: venue.offers.filter((offer) => currencies.includes(offer.currency!)),
          ...(venue.unsizedPrices
            ? {
                unsizedPrices: venue.unsizedPrices.filter((price) =>
                  currencies.includes(price.currency!),
                ),
              }
            : {}),
        }));
      return { ...seed.data, cities: metadata, venues };
    };
    if (full) {
      const body = seed.packets.get(JSON.stringify([currencyScope, scope]), () =>
        JSON.stringify(select()),
      );
      return c.body(body as Uint8Array<ArrayBuffer>, 200, {
        'Content-Type': 'application/json; charset=utf-8',
      });
    }
    const data = select();
    return c.json({
      ...data,
      venues: data.venues.map((venue) => {
        const offer = cheapest(venue, new Date());
        return {
          ...venue,
          offers: offer ? [{ ...offer, displayCondition: offerTermsText(offer.condition) }] : [],
        };
      }),
    });
  });
  api.use(
    '/price-proposals/*',
    bodyLimit({ maxSize: 4096, onError: (c) => c.json({ error: 'Request too large' }, 413) }),
  );
  api.post('/price-proposals/:venueId/:action', async (c) => {
    const action = c.req.param('action');
    if (action !== 'check-in' && action !== 'submit') return c.json({ error: 'Not found' }, 404);
    let body;
    try {
      body = await c.req.json();
    } catch {
      return c.json({ error: 'Invalid request' }, 400);
    }
    if (!body || typeof body !== 'object' || Array.isArray(body))
      return c.json({ error: 'Invalid request' }, 400);
    const catalogue = loadCatalogue().data;
    const store = proposalStore();
    try {
      return c.json(
        action === 'check-in'
          ? store.checkIn(catalogue, c.req.param('venueId'), body.position as Position)
          : store.propose(
              catalogue,
              c.req.param('venueId'),
              body.token,
              body.proposal as PriceProposalInput,
            ),
      );
    } catch (error) {
      // Only authored validation errors are safe to show to contributors.
      const message = error instanceof Error ? error.message : '';
      const allowed = [
        'This place is currently unavailable.',
        'This bar has no verified map location yet.',
        'Use a fresh, precise location to check in. Try again outdoors.',
        'Move closer to the bar to propose a price.',
        'Too many check-ins for this bar. Try again later.',
        'Enter a serving size (100–3000 ml) and a valid price.',
        'Choose a listed beer or skip the beer name.',
        'Choose a price condition from the available options.',
        'This beer is no longer available. Choose another beer or skip it.',
        'Check in at the bar again to propose a price.',
      ];
      if (!allowed.includes(message)) throw error;
      return c.json({ error: message }, message.startsWith('Too many') ? 429 : 400);
    }
  });
  api.all('/catalogue', (c) => c.json({ error: 'GET required' }, 405));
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
  app.get('/android-release', () => publishedAndroidRelease(config.androidReleaseFile));
  app.get('/sitemap.xml', (c) => {
    c.header('Cache-Control', 'no-store');
    return c.body(publicSitemap(loadCatalogue().data), 200, {
      'Content-Type': 'application/xml; charset=utf-8',
    });
  });
  const venuePage = (c: Context, id: string) => {
    const packet = loadCatalogue().data;
    const venue =
      packet.venues.find((venue) => venue.id === id) ||
      (id.endsWith('.html')
        ? packet.venues.find((venue) => venue.id === id.slice(0, -5))
        : undefined);
    c.header('Cache-Control', 'no-store');
    if (!venue) return c.html(unavailableVenuePage(appTemplate(), '/venue/' + id), 404);
    return c.html(
      publicPages(appTemplate(), { ...packet, venues: [venue] }).get(venuePath(venue))!,
    );
  };
  app.get('/r/:token', async (c) => {
    const token = c.req.param('token');
    c.header('Cache-Control', 'no-store');
    c.header('X-Robots-Tag', 'noindex, nofollow');
    try {
      const record = await fetchPublicRecord(config.convexUrl ?? 'http://127.0.0.1:3210', token);
      const cities = loadCatalogue().data.cities ?? [];
      const cityName = (id: string) => cities.find((city) => city.id === id)?.localName;
      return c.html(recordPage(record, token, cityName), record ? 200 : 404);
    } catch {
      return c.text('Shared records are temporarily unavailable.', 503);
    }
  });
  app.get('/venue/:id', (c) => venuePage(c, c.req.param('id')));
  app.get('/venue/:id/', (c) => venuePage(c, c.req.param('id')));
  app.get('/updates', (c) => {
    if (
      c.req.header('expo-platform') === 'android' &&
      c.req.header('expo-runtime-version') !==
        readPlayRelease(config.androidReleaseFile).runtimeVersion
    )
      return c.text('Unsupported Android runtime', 406);
    return expoUpdate(c.req.raw, config.updatesDir);
  });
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
    let decoded: string;
    try {
      decoded = decodeURIComponent(pathname);
    } catch {
      return c.text('Not found', 404);
    }
    // Static file lookup normalizes separators and decodes URL escapes. Route
    // those equivalent venue URLs through live data before any old HTML file.
    const venue = /^\/+venue\/+([^/]+)\/*$/.exec(decoded);
    if (venue) return venuePage(c, venue[1]);
    const file = containedFile(
      config.webDir,
      pathname === '/apple-app-site-association'
        ? '/.well-known/apple-app-site-association'
        : pathname,
    );
    if (file) return staticFile(c.req.raw, file, /\/(?:_expo\/static|assets)\//.test(pathname));
    if (isAppPath(pathname)) {
      const page = containedFile(config.webDir, pathname.replace(/\/$/, '') + '.html');
      if (page) return staticFile(c.req.raw, page);
    }
    if (isAppPath(pathname)) {
      const index = containedFile(config.webDir, '/index.html');
      if (index) return staticFile(c.req.raw, index);
    }
    return c.text('Not found', 404);
  });
  return {
    config,
    fetch: app.fetch,
    close: () => {
      proposals?.close();
      contributions?.close();
    },
  };
}
export async function startServer(
  config: HostedConfig = hostedConfig(),
  dependencies: HostedDependencies = {},
) {
  const app = createHostedApp(config, dependencies),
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
  const close = async () => {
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
