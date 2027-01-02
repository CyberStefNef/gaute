import { createHash } from 'node:crypto';
import { Hono, type Context } from 'hono';
import { cors } from 'hono/cors';
import { bodyLimit } from 'hono/body-limit';
import type { PriceProposals } from './price-proposals';
import type { CatalogueContributions } from './catalogue-contributions';
import { contributionAPI } from './contribution-api';
import type { PacketCache } from './packet-cache';
import type { Position } from '../../src/lib/location-accuracy';
import type { PriceProposalInput } from '../../src/lib/price-proposals';
import { cheapest, type Catalogue } from '../../src/lib/domain';
import { offerTermsText } from '../../src/lib/offer-terms';
import { isAppPath } from '../../src/lib/navigation';
import { isCurrency } from '../../src/lib/cities';
import { playRelease } from '../../src/lib/native-release';
import {
  publicPages,
  publicSitemap,
  unavailableVenuePage,
  venuePath,
} from '../../scripts/web-public';
import { expoUpdate, publishedAndroidRelease, security } from './responses';

export type LoadedCatalogue = {
  data: Catalogue;
  hash: string;
  /** Encoded full packets per scope, valid for this publication only. */
  packets: PacketCache;
};
type Awaitable<T> = T | Promise<T>;
/** What a host provides: Node with files (index.ts) or Cloudflare (../cloudflare). */
export type HostedPlatform = {
  catalogue: () => Awaitable<LoadedCatalogue>;
  proposals: () => PriceProposals;
  contributions: () => CatalogueContributions;
  /** Makes an approved submission live and returns its receipt. */
  publish?: (id: string, actorId: string) => Promise<unknown>;
  githubFetch?: typeof fetch;
  /** The untouched Expo shell that venue pages are rendered into. */
  template: () => Awaitable<string>;
  playRelease: () => Awaitable<string | undefined>;
  updateFile: (name: string) => Awaitable<string | undefined>;
  updateAsset: (request: Request, name: string) => Awaitable<Response | undefined>;
  webFile: (
    request: Request,
    pathname: string,
    immutable?: boolean,
  ) => Awaitable<Response | undefined>;
};
export function createApp(platform: HostedPlatform) {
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
      store: platform.contributions,
      proposals: platform.proposals,
      githubFetch: platform.githubFetch,
      catalogue: async () => (await platform.catalogue()).data,
      ...(platform.publish ? { publish: platform.publish } : {}),
    }),
  );
  api.get('/catalogue', async (c) => {
    const seed = await platform.catalogue();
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
    const catalogue = (await platform.catalogue()).data;
    const store = platform.proposals();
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
  app.get('/android-release', async () => publishedAndroidRelease(await platform.playRelease()));
  app.get('/sitemap.xml', async (c) => {
    c.header('Cache-Control', 'no-store');
    return c.body(publicSitemap((await platform.catalogue()).data), 200, {
      'Content-Type': 'application/xml; charset=utf-8',
    });
  });
  const venuePage = async (c: Context, id: string) => {
    const [{ data: packet }, template] = await Promise.all([
      platform.catalogue(),
      platform.template(),
    ]);
    const venue =
      packet.venues.find((venue) => venue.id === id) ||
      (id.endsWith('.html')
        ? packet.venues.find((venue) => venue.id === id.slice(0, -5))
        : undefined);
    c.header('Cache-Control', 'no-store');
    if (!venue) return c.html(unavailableVenuePage(template, '/venue/' + id), 404);
    return c.html(publicPages(template, { ...packet, venues: [venue] }).get(venuePath(venue))!);
  };
  app.get('/venue/:id', (c) => venuePage(c, c.req.param('id')));
  app.get('/venue/:id/', (c) => venuePage(c, c.req.param('id')));
  app.get('/updates', async (c) => {
    if (
      c.req.header('expo-platform') === 'android' &&
      c.req.header('expo-runtime-version') !==
        playRelease(JSON.parse((await platform.playRelease()) ?? '')).runtimeVersion
    )
      return c.text('Unsupported Android runtime', 406);
    return expoUpdate(c.req.raw, platform.updateFile);
  });
  app.get('/assets/:name', async (c, next) => {
    const name = c.req.param('name');
    if (/^[-A-Za-z0-9_]{43}\.[a-zA-Z0-9]+$/.test(name)) {
      const file = await platform.updateAsset(c.req.raw, name);
      if (file) return file;
    }
    await next();
  });
  app.get('*', async (c) => {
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
    const file = await platform.webFile(
      c.req.raw,
      pathname === '/apple-app-site-association'
        ? '/.well-known/apple-app-site-association'
        : pathname,
      /\/(?:_expo\/static|assets)\//.test(pathname),
    );
    if (file) return file;
    if (isAppPath(pathname)) {
      const page =
        (await platform.webFile(c.req.raw, pathname.replace(/\/$/, '') + '.html')) ??
        (await platform.webFile(c.req.raw, '/index.html'));
      if (page) return page;
    }
    return c.text('Not found', 404);
  });
  return app;
}
