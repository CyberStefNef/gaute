import type { Catalogue, Venue } from '../src/lib/domain';
import { authoritativeOffers, money, perHalf } from '../src/lib/domain';
import { cityForVenue, validateCities, type City } from '../src/lib/cities';
import { conditionLabel } from '../src/lib/copy';
import { APP_PATH_PATTERN } from '../src/lib/navigation';
import { priceLabel, comparisonPriceLabel } from '../src/lib/price-estimates';
import { VENUE_ACCESS_LABELS } from '../src/lib/venue-access';
import { unsizedPricesForDisplay } from '../src/lib/serving-evidence';

const origin = 'https://gaute.beer';
export const escapeHtml = (value: unknown) =>
  String(value ?? '').replace(
    /[&<>"']/g,
    (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!,
  );
const json = (value: unknown) => JSON.stringify(value).replace(/</g, '\\u003c');
export const venuePath = (venue: Venue) => '/venue/' + encodeURIComponent(venue.id);
export function venueDescription(venue: Venue, city: City = cityForVenue(venue)) {
  return `${venue.name} in ${city.name}${venue.address ? ' — ' + venue.address : ''}. View beer prices and serving sizes, and add a stop to your evening with Gaute.`;
}
function document(
  template: string,
  title: string,
  description: string,
  route: string,
  content: string,
  schema?: unknown,
  privatePage = false,
) {
  const url = origin + route;
  let html = template.replace(
    /<title>[\s\S]*?<\/title>/,
    () => '<title>' + escapeHtml(title) + '</title>',
  );
  for (const [key, value] of Object.entries({
    description,
    'og:title': title,
    'og:description': description,
    'og:url': url,
    'twitter:title': title,
    'twitter:description': description,
  })) {
    const attr = key.startsWith('og:') ? 'property' : 'name';
    html = html.replace(
      new RegExp('<meta ' + attr + '="' + key + '" content="[^"]*"\\s*/?>'),
      () => '<meta ' + attr + '="' + key + '" content="' + escapeHtml(value) + '" />',
    );
  }
  html = html.replace(
    /<link rel="canonical" href="[^"]*"\s*\/?>/,
    () => '<link rel="canonical" href="' + escapeHtml(privatePage ? origin + '/' : url) + '" />',
  );
  if (schema)
    html = html.replace(
      /<script type="application\/ld\+json">[\s\S]*?<\/script>/,
      () => '<script type="application/ld+json">' + json(schema) + '</script>',
    );
  if (privatePage)
    html = html.replace('</head>', '<meta name="robots" content="noindex, nofollow" /></head>');
  const launch =
    '<div class="app-launch" role="status" aria-label="Loading Gaute"><img src="/brand/icon-192.png" alt="Gaute" width="80" height="80" /><div class="app-launch-spinner" aria-hidden="true"></div><div class="app-launch-help"><p>Taking longer than usual to open Gaute.</p><button type="button" id="app-reload">Try again</button><button type="button" id="app-basic">Use basic version</button></div></div>';
  // React replaces this with its matching launch screen. Static content is for
  // non-JavaScript readers and must never flash before the interactive app.
  return html.replace(
    '<div id="root"></div>',
    () =>
      '<div id="root">' +
      launch +
      '<noscript id="app-basic-content"><main style="overflow:auto;max-width:760px;margin:auto;padding:24px;font:16px/1.6 system-ui"><a href="/">Gaute</a>' +
      content +
      '</main></noscript></div>',
  );
}
export function publicPages(template: string, catalogue: Catalogue) {
  const pages = new Map<string, string>();
  const cities = Object.fromEntries(
    validateCities(catalogue.cities).map((city) => [city.id, city]),
  );
  pages.set(
    '/',
    document(
      template,
      'Gaute — Beer Map & Evening Planner',
      'Compare beer prices, find nearby bars and plan an evening with friends on one map.',
      '/',
      '<h1>Beer map & evening planner</h1><p>Explore venues on one map, with coverage expanding city by city. Compare prices per 0.5 L in each venue’s own currency, check the actual serving size, and plan a night with friends.</p><p>The interactive map and shared plans load with JavaScript. Venue pages can be read without it.</p>',
    ),
  );
  for (const venue of catalogue.venues) {
    const city = cityForVenue(venue, cities);
    const offers = authoritativeOffers(venue).filter((o) => o.price > 0 && o.ml > 0);
    const rows = offers
      .map((o) => {
        const currency = escapeHtml(o.currency || city.currency);
        const estimate = o.priceEstimate;
        const publishedSize = /\bpublished (?:draught )?serving size\b/i.test(o.condition);
        const estimateNote = estimate
          ? '<br /><small>Estimated price; ' +
            (publishedSize ? 'published' : 'estimated') +
            ' serving size. Range: ≈ ' +
            money(estimate.low) +
            '–' +
            money(estimate.high) +
            ' ' +
            currency +
            (publishedSize ? ' for ' : ' for assumed ') +
            o.ml +
            ' ml. Not a verified venue price.</small>'
          : o.volumeEstimate
            ? '<br /><small>Estimated serving size: ≈ ' +
              o.ml +
              ' ml. ' +
              escapeHtml(o.volumeEstimate.basis) +
              '</small>'
            : '';
        return (
          '<tr><td>' +
          escapeHtml(o.beer) +
          '</td><td>' +
          priceLabel(o, money(o.price)) +
          ' ' +
          currency +
          ' / ' +
          o.ml +
          ' ml' +
          estimateNote +
          '</td><td>' +
          comparisonPriceLabel(o, money(perHalf(o))) +
          ' ' +
          currency +
          ' per 0.5 L</td><td>' +
          escapeHtml(conditionLabel(o.condition)) +
          '</td></tr>'
        );
      })
      .join('');
    const unsized = unsizedPricesForDisplay(venue)
      .map(
        (price) =>
          '<li>' +
          escapeHtml(price.beer) +
          ': ' +
          money(price.price) +
          ' ' +
          escapeHtml(price.currency || city.currency) +
          ' — Serving size not published. ' +
          escapeHtml(price.condition) +
          '</li>',
      )
      .join('');
    const content =
      '<h1>' +
      escapeHtml(venue.name) +
      '</h1><p>' +
      escapeHtml(venue.address) +
      '</p>' +
      (venue.access
        ? '<h2>Venue access</h2><p>' +
          escapeHtml(VENUE_ACCESS_LABELS[venue.access.type]) +
          '</p><p>' +
          escapeHtml(venue.access.notes) +
          '</p>'
        : '') +
      '<h2>Beer prices</h2>' +
      (rows
        ? '<div style="overflow:auto"><table><thead><tr><th>Beer</th><th>Actual serving</th><th>Comparison</th><th>Conditions</th></tr></thead><tbody>' +
          rows +
          '</tbody></table></div>'
        : unsized
          ? ''
          : '<p>No current beer price is available for this venue.</p>') +
      (unsized
        ? '<h3>Prices without a confirmed serving size</h3><ul>' +
          unsized +
          '</ul><p>Not included in price comparisons.</p>'
        : '') +
      (venue.openingHours
        ? '<h2>Opening hours</h2><p>' + escapeHtml(venue.openingHours.text) + '</p>'
        : '') +
      '<p><a href="/">Back to map</a></p>';
    pages.set(
      venuePath(venue),
      document(
        template,
        venue.name + ' — Beer prices in ' + city.name + ' | Gaute',
        venueDescription(venue, city),
        venuePath(venue),
        content,
        {
          '@context': 'https://schema.org',
          '@type': 'BarOrPub',
          name: venue.name,
          address: venue.address,
          url: origin + venuePath(venue),
          ...(venue.latitude != null && venue.longitude != null
            ? {
                geo: {
                  '@type': 'GeoCoordinates',
                  latitude: venue.latitude,
                  longitude: venue.longitude,
                },
              }
            : {}),
        },
      ),
    );
  }
  for (const route of ['/join', '/queue-map', '/notifications', '/group-safety'])
    pages.set(
      route,
      document(
        template,
        'Shared evening plan — Gaute',
        'Open a shared evening plan in Gaute.',
        route,
        '<h1>Shared evening plan</h1><p>Enable JavaScript to join or view your group. Group details are not published in this page.</p>',
        undefined,
        true,
      ),
    );
  pages.set(
    '/account',
    document(
      template,
      'Account — Gaute',
      'Your profile and preferences in Gaute.',
      '/account',
      '<h1>Account</h1><p>Enable JavaScript to manage your profile and preferences on this device.</p>',
      undefined,
      true,
    ),
  );
  return pages;
}

export function unavailableVenuePage(template: string, route: string) {
  return document(
    template,
    'Venue unavailable — Gaute',
    'This venue is no longer in the current Gaute directory.',
    route,
    '<h1>Venue unavailable</h1><p>This venue is no longer in the current directory.</p><p><a href="/">Explore current venues</a></p>',
    undefined,
    true,
  );
}

export function publicSitemap(catalogue: Catalogue) {
  return (
    '<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">' +
    ['/', ...catalogue.venues.map(venuePath)]
      .map((route) => '<url><loc>' + escapeHtml(origin + route) + '</loc></url>')
      .join('') +
    '</urlset>\n'
  );
}

export function serviceWorkerSource(version: string, files: string[]) {
  return `const CACHE = ${JSON.stringify('gaute-shell-' + version)};
const FILES = ${JSON.stringify(files)};
const ASSETS = new Set(FILES.filter(p => p !== '/index.html'));
const APP_PATH = new RegExp(${JSON.stringify(APP_PATH_PATTERN.source)});
self.addEventListener('install', event => {
  event.waitUntil((async () => {
    const cache = await caches.open(CACHE);
    try { await cache.addAll(FILES); }
    catch (error) { await caches.delete(CACHE); throw error; }
  })());
});
// Wait for old tabs to close: never replace a running app's bundle mid-session.
self.addEventListener('activate', event => {
  event.waitUntil((async () => {
    for (const key of await caches.keys()) if (key.startsWith('gaute-shell-') && key !== CACHE) await caches.delete(key);
    await self.clients.claim();
  })());
});
self.addEventListener('fetch', event => {
  const request = event.request, url = new URL(request.url);
  if (request.method !== 'GET') return;
  // Only explicitly downloaded map labels/icons use this separate cache.
  // PMTiles archives live in IndexedDB; private APIs are never intercepted.
  if ((url.origin === self.location.origin || url.origin === 'https://gaute.beer') && url.pathname.startsWith('/maps/releases/') && /\\.(pbf|png|json)$/.test(url.pathname)) {
    event.respondWith((async () => (await (await caches.open('gaute-map-resources')).match(request)) || fetch(request))());
  } else if (url.origin !== self.location.origin) return;
  else if (request.mode === 'navigate' && APP_PATH.test(url.pathname)) {
    event.respondWith((async () => {
      try { return await fetch(request); }
      catch {
        const cached = await (await caches.open(CACHE)).match('/index.html');
        return cached || new Response('Connect once to download Gaute for offline use.', {status:503,headers:{'Content-Type':'text/plain'}});
      }
    })());
  } else if (ASSETS.has(url.pathname + url.search)) {
    event.respondWith((async () => (await (await caches.open(CACHE)).match(url.pathname + url.search)) || fetch(request))());
  }
});
`;
}
