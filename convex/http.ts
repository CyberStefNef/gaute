import { httpAction, type ActionCtx } from './_generated/server';
import { httpRouter, makeFunctionReference } from 'convex/server';
import { createAuth } from './auth';

const http = httpRouter();
const authHandler = httpAction(async (ctx: ActionCtx, request: Request) => {
  if (process.env.GAUTE_SOCIAL_ENABLED !== '1' || process.env.GAUTE_RESTORE_MODE === '1')
    return new Response('Social features are unavailable.', {
      status: 503,
      headers: { 'cache-control': 'no-store' },
    });
  const publicUrl = new URL(request.url);
  // The hosting proxy strips /convex-http; Better Auth matches its public path.
  publicUrl.pathname = `/convex-http${publicUrl.pathname}`;
  return createAuth(ctx).handler(new Request(publicUrl, request));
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
