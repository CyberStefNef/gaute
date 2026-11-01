import { httpActionGeneric, httpRouter, type GenericActionCtx } from 'convex/server';
import { createAuth } from './auth';
import type { DataModel } from './functions';

const http = httpRouter();
// Caddy strips /convex-http before forwarding HTTP actions. Better Auth's
// handler matches the public baseURL path, so restore that prefix explicitly.
// Test this routing adapter through a real proxy, not a mocked handler.
const handler = httpActionGeneric((ctx, request) => {
  const publicUrl = new URL(request.url);
  publicUrl.pathname = `/convex-http${publicUrl.pathname}`;
  return createAuth(ctx as unknown as GenericActionCtx<DataModel>).handler(
    new Request(publicUrl, request),
  );
});
http.route({ pathPrefix: '/api/auth/', method: 'GET', handler });
http.route({ pathPrefix: '/api/auth/', method: 'POST', handler });
export default http;
