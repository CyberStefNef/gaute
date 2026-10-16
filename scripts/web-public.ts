import type { Catalogue, Venue } from '../src/lib/domain';
import { authoritativeOffers, money, perHalf } from '../src/lib/domain';
import {publicOffer} from '../src/lib/public-prices';

const origin = 'https://gaute.beer';
export const escapeHtml = (value: unknown) => String(value ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!);
const safeUrl = (value?: string) => { try { const url = new URL(value || ''); return /^https?:$/.test(url.protocol) && !url.hostname.endsWith('.ts.net') ? escapeHtml(url.href) : ''; } catch { return ''; } };
const json = (value: unknown) => JSON.stringify(value).replace(/</g, '\\u003c');
export const venuePath = (venue: Venue) => '/venue/' + encodeURIComponent(venue.id);
export function venueDescription(venue: Venue) {
  return `${venue.name} in Oslo${venue.address ? ' — ' + venue.address : ''}. View published beer prices, serving sizes and sources, and add a stop to your evening with Gaute.`;
}
function document(template: string, title: string, description: string, route: string, content: string, schema?: unknown, privatePage = false) {
  const url = origin + route;
  let html = template.replace(/<title>[\s\S]*?<\/title>/, () => '<title>' + escapeHtml(title) + '</title>');
  for (const [key, value] of Object.entries({ description, 'og:title': title, 'og:description': description, 'og:url': url, 'twitter:title': title, 'twitter:description': description })) {
    const attr = key.startsWith('og:') ? 'property' : 'name';
    html = html.replace(new RegExp('<meta ' + attr + '="' + key + '" content="[^"]*"\\s*/?>'), () => '<meta ' + attr + '="' + key + '" content="' + escapeHtml(value) + '" />');
  }
  html = html.replace(/<link rel="canonical" href="[^"]*"\s*\/?>/, () => '<link rel="canonical" href="' + escapeHtml(privatePage ? origin + '/' : url) + '" />');
  if (schema) html = html.replace(/<script type="application\/ld\+json">[\s\S]*?<\/script>/, () => '<script type="application/ld+json">' + json(schema) + '</script>');
  if (privatePage) html = html.replace('</head>', '<meta name="robots" content="noindex, nofollow" /></head>');
  const launch = '<div class="app-launch" role="status" aria-label="Loading Gaute"><img src="/brand/icon-192.png" alt="Gaute’s Beer Corner" width="80" height="80" /><div class="app-launch-spinner" aria-hidden="true"></div><div class="app-launch-help"><p>Taking longer than usual to open Gaute.</p><button type="button" id="app-reload">Try again</button><button type="button" id="app-basic">Use basic version</button></div></div>';
  // React replaces this with its matching launch screen. Static content is for
  // non-JavaScript readers and must never flash before the interactive app.
  return html.replace('<div id="root"></div>', () => '<div id="root">' + launch + '<noscript id="app-basic-content"><main style="overflow:auto;max-width:760px;margin:auto;padding:24px;font:16px/1.6 system-ui"><a href="/">Gaute</a>' + content + '</main></noscript></div>');
}
export function publicPages(template: string, catalogue: Catalogue) {
  const pages = new Map<string, string>();
  const links = catalogue.venues.map(v => '<li><a href="' + venuePath(v) + '">' + escapeHtml(v.name) + '</a> — ' + escapeHtml(v.address) + '</li>').join('');
  pages.set('/', document(template, 'Gaute — Oslo Beer Map & Evening Planner', 'Compare Oslo beer prices, find nearby bars and plan an evening with friends.', '/', '<h1>Oslo beer map & evening planner</h1><p>Compare published prices per 0.5 L, check the actual serving size, and plan a night with friends.</p><p><a href="/directory">Browse all ' + catalogue.venues.length + ' venues</a></p><p>The interactive map and shared plans load with JavaScript. Published venue pages can be read without it.</p>'));
  pages.set('/directory', document(template, 'Oslo bar directory — Gaute', 'Browse Oslo bars, published beer prices and venue sources on Gaute.', '/directory', '<h1>Oslo bar directory</h1><ul>' + links + '</ul>'));
  for (const venue of catalogue.venues) {
    const offers = authoritativeOffers(venue).filter(o => o.price > 0 && o.ml > 0);
    const rows = offers.map(o => {
      const published = publicOffer(o),source = safeUrl(published.source);
      const observation=published.sourceKind==='menu'?'Checked '+escapeHtml(o.checkedAt.slice(0,10)):'Imported · not independently checked';
      return '<tr><td>' + escapeHtml(o.beer) + '</td><td>' + money(o.price) + ' kr / ' + o.ml + ' ml</td><td>' + money(perHalf(o)) + ' kr per 0.5 L</td><td>' + escapeHtml(o.condition) + '</td><td>' + observation + (source ? ' · <a rel="noreferrer" href="' + source + '">Source</a>' : '') + '</td></tr>';
    }).join('');
    const content = '<h1>' + escapeHtml(venue.name) + '</h1><p>' + escapeHtml(venue.address) + '</p><h2>Published beer prices</h2>' + (rows ? '<div style="overflow:auto"><table><thead><tr><th>Beer</th><th>Actual serving</th><th>Comparison</th><th>Conditions</th><th>Observation</th></tr></thead><tbody>' + rows + '</tbody></table></div><p>Published observations, subject to the listed conditions. Check the venue’s current menu; these are not a claim that a timed offer applies now.</p>' : '<p>No current beer price is available for this venue.</p>') + (venue.openingHours ? '<h2>Opening hours</h2><p>' + escapeHtml(venue.openingHours.text) + '</p>' : '') + '<p><a href="/directory">All Oslo venues</a></p>';
    pages.set(venuePath(venue), document(template, venue.name + ' — Beer prices in Oslo | Gaute', venueDescription(venue), venuePath(venue), content, { '@context': 'https://schema.org', '@type': 'BarOrPub', name: venue.name, address: venue.address, url: origin + venuePath(venue), ...(venue.latitude != null && venue.longitude != null ? { geo: { '@type': 'GeoCoordinates', latitude: venue.latitude, longitude: venue.longitude } } : {}) }));
  }
  for (const route of ['/join', '/queue-map']) pages.set(route, document(template, 'Shared evening plan — Gaute', 'Open a shared evening plan in Gaute.', route, '<h1>Shared evening plan</h1><p>Enable JavaScript to join or view your group. Group details are not published in this page.</p>', undefined, true));
  return pages;
}

export function serviceWorkerSource(version: string, files: string[]) {
  return `const CACHE = ${JSON.stringify('gaute-shell-' + version)};
const FILES = ${JSON.stringify(files)};
const ASSETS = new Set(FILES.filter(p => p !== '/index.html'));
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
  if (request.method !== 'GET' || url.origin !== self.location.origin) return;
  // APIs, credentials, APK/OTA downloads and map tiles are never cached.
  if (request.mode === 'navigate' && /^\\/(?:|directory|about|route|join|queue-map|venue\\/[^/]+)\\/?$/.test(url.pathname)) {
    event.respondWith((async () => {
      try { return await fetch(request); }
      catch {
        const cached = await (await caches.open(CACHE)).match('/index.html');
        return cached || new Response('Connect once to download Gaute for offline use.', {status:503,headers:{'Content-Type':'text/plain'}});
      }
    })());
  } else if (!url.search && ASSETS.has(url.pathname)) {
    event.respondWith((async () => (await (await caches.open(CACHE)).match(url.pathname)) || fetch(request))());
  }
});
`;
}
