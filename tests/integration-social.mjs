import assert from 'node:assert/strict';
import { ConvexClient, ConvexHttpClient } from 'convex/browser';
import { makeFunctionReference } from 'convex/server';

// Real anonymous guests against the isolated self-hosted deployment. Groups
// are reached only through the authenticated groupPrivacy API.
export const cloudUrl = process.env.CONVEX_INTEGRATION_URL || 'http://127.0.0.1:3210';
export const siteUrl = process.env.CONVEX_INTEGRATION_SITE_URL || 'http://127.0.0.1:3211';
const ref = (name) => makeFunctionReference(name);
const timeZone = 'Europe/Oslo';
/** Concurrency retries across all guests, reported with the load measurement. */
export let conflicts = 0;

export async function guest(saved) {
  const cookies = new Map(saved ?? []);
  const origin = new URL(siteUrl).origin;
  async function request(endpoint, body) {
    const response = await fetch(`${siteUrl}/api/auth${endpoint}`, {
      method: body === undefined ? 'GET' : 'POST',
      headers: {
        origin,
        'content-type': 'application/json',
        cookie: [...cookies].map(([key, value]) => `${key}=${value}`).join('; '),
      },
      body: body === undefined ? undefined : JSON.stringify(body),
      redirect: 'manual',
      signal: AbortSignal.timeout(20000),
    });
    for (const header of response.headers.getSetCookie()) {
      const first = header.split(';')[0],
        split = first.indexOf('=');
      const key = first.slice(0, split),
        value = first.slice(split + 1);
      if (value) cookies.set(key, value);
      else cookies.delete(key);
    }
    return { status: response.status, value: await response.json() };
  }
  if (!saved) assert.equal((await request('/sign-in/anonymous', {})).status, 200);
  async function token() {
    const result = await request('/convex/token');
    assert.equal(result.status, 200, 'Guest token request failed');
    return result.value.token;
  }
  const client = new ConvexHttpClient(cloudUrl, { logger: false });
  client.setAuth(await token());
  const personId = await client.mutation(ref('people:ensure'), {});
  const snapshot = (credentials) => client.query(ref('groupPrivacy:snapshot'), credentials);
  async function send(method, credentials = {}, input) {
    if (method === 'prepareCreate') return client.mutation(ref('groupPrivacy:prepareCreate'), {});
    if (method === 'create') return client.mutation(ref('groupPrivacy:create'), input ?? {});
    if (method === 'prepareJoin')
      return client.mutation(ref('groupPrivacy:prepareJoin'), credentials);
    const { privacyRevision } = await client.query(ref('social:ghost'), {});
    // Like the app's offline queue, retry a write that lost a concurrency race.
    for (let attempt = 0; ; attempt++)
      try {
        return await client.mutation(ref('groupPrivacy:perform'), {
          ...credentials,
          method,
          ...(input === undefined ? {} : { input }),
          privacyRevision,
          timeZone,
        });
      } catch (error) {
        // Domain failures are ConvexErrors with data. Anything else is transient
        // (a lost concurrency race, possibly redacted to "Server Error").
        if (attempt >= 4 || (error && typeof error === 'object' && 'data' in error)) throw error;
        conflicts++;
        await new Promise((resolve) => setTimeout(resolve, 50 * 2 ** attempt * Math.random()));
      }
  }
  // Name the failing group method: a deployment may redact unexpected errors.
  async function call(method, credentials, input) {
    try {
      return await send(method, credentials, input);
    } catch (error) {
      if (error instanceof Error && !('data' in error))
        error.message = `${method}: ${error.message}`;
      throw error;
    }
  }
  /** Perform a change, then read the resulting snapshot like the app does. */
  async function act(method, credentials, input) {
    await call(method, credentials, input);
    return snapshot(credentials);
  }
  function live() {
    const transport = new ConvexClient(cloudUrl);
    transport.setAuth(token);
    return transport;
  }
  return { client, personId, call, act, snapshot, live, saved: () => [...cookies] };
}
export const credentials = (group) => ({
  token: group.token,
  memberToken: group.memberToken,
  ...(group.adminToken ? { adminToken: group.adminToken } : {}),
});
