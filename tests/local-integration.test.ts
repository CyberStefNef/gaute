import test from 'node:test';
import assert from 'node:assert/strict';
import { integrationTarget } from '../scripts/local-integration.mjs';
test('integration bootstrap creates its own backend unless a complete isolated target is supplied', () => {
  assert.equal(integrationTarget({}), null);
  const env = integrationTarget({
    CONVEX_SELF_HOSTED_URL: 'http://127.0.0.1:4567',
    CONVEX_SELF_HOSTED_ADMIN_KEY: 'synthetic-local-key',
    CONVEX_DEPLOYMENT: 'production',
    CONVEX_DEPLOY_KEY: 'do-not-use',
  });
  assert.equal(env.CONVEX_INTEGRATION_URL, 'http://127.0.0.1:4567');
  assert.equal(env.CONVEX_DEPLOYMENT, '');
  assert.equal(env.CONVEX_DEPLOY_KEY, '');
});
test('integration bootstrap rejects production, mismatched targets and credential-bearing URLs before any request', () => {
  for (const target of [
    'https://gaute.beer',
    'http://public.invalid:3210',
    'http://user:pass@127.0.0.1:3210',
    'http://127.0.0.1:3210/api',
    'http://127.0.0.1:3210/?x=1',
  ])
    assert.throws(() =>
      integrationTarget({
        CONVEX_SELF_HOSTED_URL: target,
        CONVEX_SELF_HOSTED_ADMIN_KEY: 'synthetic-key',
      }),
    );
  assert.throws(() => integrationTarget({ CONVEX_SELF_HOSTED_URL: 'http://localhost:3210' }));
  assert.throws(() =>
    integrationTarget({
      CONVEX_SELF_HOSTED_URL: 'http://localhost:3210',
      CONVEX_SELF_HOSTED_ADMIN_KEY: 'synthetic-key',
      CONVEX_INTEGRATION_URL: 'http://localhost:9999',
    }),
  );
  assert.throws(() =>
    integrationTarget({
      CONVEX_SELF_HOSTED_URL: 'http://localhost:3210',
      CONVEX_SELF_HOSTED_ADMIN_KEY: 'synthetic-key',
      CONVEX_INTEGRATION_SITE_URL: 'https://gaute.beer',
    }),
  );
});
