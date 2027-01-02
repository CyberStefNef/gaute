import { env } from 'cloudflare:workers';
import { createApp } from '../hosted/app';
import { assetFiles, bucketFiles, mapFile } from './files';

export { CatalogueService } from './catalogue-service';

const elsewhere = (): never => {
  throw Error('The catalogue service answers this request');
};
const app = createApp({
  ...assetFiles(env),
  ...bucketFiles(env),
  catalogue: elsewhere,
  proposals: elsewhere,
  contributions: elsewhere,
});

/** Requests that need the catalogue. Everything else stays free of that object. */
function needsCatalogue(pathname: string) {
  let name;
  try {
    name = decodeURIComponent(pathname);
  } catch {
    return false;
  }
  return (
    /^\/api\/(?:catalogue|price-proposals)(?:\/|$)/.test(name) ||
    /^\/+venue\//.test(name) ||
    name === '/sitemap.xml'
  );
}
/** Passes a request, or a WebSocket connection, on to the Convex deployment. */
function backend(request: Request, target: string) {
  const headers = new Headers(request.headers);
  headers.set('X-Gaute-Proxy', env.GAUTE_PROXY_SECRET);
  headers.set('X-Gaute-Client-IP', request.headers.get('CF-Connecting-IP') ?? '');
  return fetch(new Request(target, new Request(request, { headers, redirect: 'manual' })));
}
export default {
  fetch(request: Request): Response | Promise<Response> {
    const { protocol, hostname, pathname, search } = new URL(request.url);
    if (hostname.startsWith('www.') || protocol === 'http:')
      return Response.redirect(
        `https://${hostname.replace(/^www\./, '')}${pathname}${search}`,
        301,
      );
    if (pathname.startsWith('/maps/')) return mapFile(request, env, pathname.slice(6));
    if (needsCatalogue(pathname)) return env.CATALOGUE.getByName('catalogue').fetch(request);
    if (pathname.startsWith('/convex-http/'))
      return backend(request, env.CONVEX_SITE_URL + pathname.slice(12) + search);
    if (pathname.startsWith('/api/') || pathname === '/version' || pathname === '/instance_name')
      return backend(request, env.CONVEX_URL + pathname + search);
    return app.fetch(request);
  },
  async scheduled() {
    await env.CATALOGUE.getByName('catalogue').backup();
  },
};
