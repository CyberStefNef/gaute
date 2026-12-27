import test from 'node:test';
import assert from 'node:assert/strict';
import { convexTest } from 'convex-test';
import schema from '../convex/schema';

const secret = 'synthetic-proxy-secret';

test('only the proxy may report a visitor address to the authentication routes', async (t) => {
  const saved = { ...process.env };
  t.after(() => {
    process.env = saved;
  });
  delete process.env.GAUTE_RESTORE_MODE;
  // Without this secret authentication stops at its configuration check, which
  // proves that a request passed the proxy check without a running auth component.
  delete process.env.BETTER_AUTH_SECRET;
  process.env.GAUTE_PUBLIC_SITE_URL = 'https://gaute.beer/convex-http';
  const backend = convexTest({
    schema,
    modules: {
      '../convex/_generated/server.js': () => import('../convex/_generated/server.js'),
      '../convex/http.ts': () => import('../convex/http'),
    },
  });
  const session = (headers: Record<string, string> = {}) =>
    backend.fetch('/api/auth/get-session', { headers });
  const configuration = /Social authentication is not configured/;

  process.env.GAUTE_PROXY_SECRET = secret;
  assert.equal((await session()).status, 403);
  assert.equal(
    (await session({ 'x-gaute-proxy': 'guess', 'x-gaute-client-ip': '192.0.2.1' })).status,
    403,
  );
  await assert.rejects(() => session({ 'x-gaute-proxy': secret }), configuration);
  await assert.rejects(() => backend.fetch('/api/auth/convex/jwks'), configuration);

  // Self-hosted and test backends have no such proxy.
  delete process.env.GAUTE_PROXY_SECRET;
  await assert.rejects(() => session(), configuration);
});
