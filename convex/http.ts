import { httpAction, type ActionCtx } from './_generated/server';
import { httpRouter, makeFunctionReference } from 'convex/server';
import { createAuth, publicSite } from './auth';

const http = httpRouter();
const authHandler = httpAction(async (ctx: ActionCtx, request: Request) => {
  if (process.env.GAUTE_RESTORE_MODE === '1')
    return new Response('Private data restoration is in progress.', {
      status: 503,
      headers: { 'cache-control': 'no-store' },
    });
  const publicUrl = new URL(request.url);
  // A hosting proxy may strip the site path (/convex-http in production);
  // Better Auth matches the public path it was configured with.
  const sitePath = new URL(publicSite()!).pathname.replace(/\/$/, '');
  publicUrl.pathname = `${sitePath}${publicUrl.pathname}`;
  const headers = new Headers(request.headers);
  const secret = process.env.GAUTE_PROXY_SECRET;
  if (secret) {
    // The visitor address behind sign-in limits comes from Gaute's own proxy. A
    // direct caller could invent one, so only the public keys are open to it.
    if (headers.get('x-gaute-proxy') === secret)
      headers.set('x-forwarded-for', headers.get('x-gaute-client-ip') ?? '');
    else if (!publicUrl.pathname.endsWith('/api/auth/convex/jwks'))
      return new Response('Use https://gaute.beer.', { status: 403 });
    headers.delete('x-gaute-proxy');
  }
  const response = await createAuth(ctx).handler(
    new Request(new Request(publicUrl, request), { headers }),
  );
  // Public signing keys: let the backend cache them instead of fetching them
  // through this action for every authenticated request.
  if (request.method === 'GET' && publicUrl.pathname.endsWith('/api/auth/convex/jwks'))
    response.headers.set('cache-control', 'public, max-age=300');
  if (request.method === 'GET' && publicUrl.pathname.endsWith('/api/auth/convex/token'))
    response.headers.set('cache-control', 'no-store');
  return response;
});
http.route({ pathPrefix: '/api/auth/', method: 'GET', handler: authHandler });
http.route({ pathPrefix: '/api/auth/', method: 'POST', handler: authHandler });
http.route({
  path: '/api/calendar/google/callback',
  method: 'GET',
  handler: httpAction(async (ctx, request) => {
    const url = new URL(request.url),
      headers = {
        'cache-control': 'no-store',
        'referrer-policy': 'no-referrer',
        'content-security-policy': "default-src 'none'",
      };
    try {
      const result = await ctx.runAction(makeFunctionReference<'action'>('calendarAuth:finish'), {
        state: url.searchParams.get('state') || '',
        ...(url.searchParams.get('code') ? { code: url.searchParams.get('code') } : {}),
        cancelled: url.searchParams.has('error'),
      });
      if (!result)
        return new Response('Calendar authorization is unavailable.', { status: 400, headers });
      const base =
        result.returnTo === 'web' ? process.env.GAUTE_SOCIAL_WEB_ORIGIN : `${result.returnTo}:///`;
      if (!base) return new Response('Return to Gaute to check calendar status.', { headers });
      const target =
        result.returnTo === 'web' ? new URL('/calendar', base).href : `${base}calendar`;
      return new Response(null, { status: 303, headers: { ...headers, location: target } });
    } catch {
      return new Response(
        'Calendar authorization could not be completed. Return to Gaute to reconnect.',
        { status: 400, headers },
      );
    }
  }),
});
export default http;
