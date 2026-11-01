import assert from 'node:assert/strict';
import { randomBytes, timingSafeEqual } from 'node:crypto';
import { readFileSync, mkdirSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:http';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { OAuth2Client } from 'google-auth-library';
import { googleCalendarProvider, googleCalendarRequest } from '../server/calendar/google.ts';
import { synchronizeCalendarEntry } from '../server/calendar/model.ts';

// Live, opt-in phase 0 proof. Only creates synthetic data in a new dedicated
// calendar. No Gaute login, provider recovery linking, attendees, or messages.
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const clientFile = process.argv[2];
assert.ok(clientFile, 'Usage: npm run test:google-calendar -- /path/to/test-oauth-client.json');
const downloaded = JSON.parse(readFileSync(path.resolve(clientFile), 'utf8'));
const config = downloaded.web || downloaded.installed;
assert.ok(config?.client_id && config?.client_secret, 'Expected a test OAuth client download.');
const origin = 'http://localhost:4792';
const redirectUri = `${origin}/oauth/callback`;
if (downloaded.web)
  assert.ok(
    config.redirect_uris?.includes(redirectUri),
    `Register ${redirectUri} on the test client.`,
  );
const scope = 'https://www.googleapis.com/auth/calendar.app.created';
const oauth = new OAuth2Client({
  clientId: config.client_id,
  clientSecret: config.client_secret,
  redirectUri,
  transporterOptions: { timeout: 20_000 },
});
const api = 'https://www.googleapis.com/calendar/v3';
const state = randomBytes(32).toString('hex');
const verifier = await oauth.generateCodeVerifierAsync();
const report = {
  startedAt: new Date().toISOString(),
  checks: [],
  complete: false,
  cleanup: false,
  revoked: false,
};
let phase = 'awaiting authorization';
let calendarId;
let authorized = false;
let claimed = false;
let job;
let running;
let finish;
let fail;
const completed = new Promise((resolve, reject) => {
  finish = resolve;
  fail = reject;
});
const timeout = setTimeout(() => fail(new Error('Authorization/proof timed out.')), 20 * 60_000);
const equal = (a, b) => {
  if (typeof a !== 'string' || typeof b !== 'string') return false;
  const left = Buffer.from(a),
    right = Buffer.from(b);
  return left.length === right.length && timingSafeEqual(left, right);
};
function passed(check) {
  report.checks.push(check);
  console.log(`PASS: ${check}`);
}
function save() {
  mkdirSync(path.join(root, 'output'), { recursive: true });
  // No credentials or calendar IDs in the shareable evidence.
  writeFileSync(
    path.join(root, 'output/google-calendar-proof.json'),
    JSON.stringify(report, null, 2) + '\n',
    { mode: 0o600 },
  );
}
function failed(error) {
  report.failure = {
    stage: phase,
    httpStatus: error.response?.status || null,
    assertionFailed: error.code === 'ERR_ASSERTION',
  };
  fail(new Error('Provider proof failed; see the redacted evidence.'));
}
async function request(method, route, data, headers) {
  return oauth.request({ url: `${api}${route}`, method, data, headers, retry: false });
}
async function proof() {
  phase = 'refreshing credentials on the server';
  // Refresh is deliberately independent of the closed browser and its cookie.
  const refreshed = await oauth.refreshAccessToken();
  assert.ok(refreshed.credentials.access_token, 'Offline refresh failed.');
  oauth.setCredentials({ ...oauth.credentials, ...refreshed.credentials });
  passed('offline credential refresh without a live browser session');
  phase = 'creating the dedicated calendar';
  const calendar = await request('POST', '/calendars', {
    summary: `Gaute technical validation ${new Date().toISOString()}`,
    timeZone: 'Europe/Oslo',
  });
  calendarId = calendar.data.id;
  assert.ok(calendarId && calendarId !== 'primary');
  // Crash recovery metadata is private and limited to this newly-created calendar.
  writeFileSync(
    path.join(root, 'output/google-calendar-cleanup.json'),
    JSON.stringify({ calendarId, createdByThisProof: true }),
    { mode: 0o600 },
  );
  passed('dedicated calendar created with calendar.app.created only');
  phase = 'creating the date-only event and rejecting duplicate insertion';
  const id = randomBytes(16).toString('hex');
  const adapter = googleCalendarProvider(calendarId, googleCalendarRequest(oauth));
  const entry = {
    uid: id,
    revision: 1,
    projection: {
      title: 'Gaute synthetic test — Time to be decided',
      url: 'https://gaute.beer/event/technical-validation',
      when: { kind: 'date', date: '2026-11-06', timeZone: 'Europe/Oslo' },
    },
  };
  await synchronizeCalendarEntry(adapter, id, entry, async () => true);
  const inserted = await adapter.read(id);
  assert.deepEqual(inserted.entry, entry);
  await assert.rejects(adapter.write(entry, null), (error) => error.kind === 'retry');
  await synchronizeCalendarEntry(adapter, id, entry, async () => true);
  const repeated = await adapter.read(id);
  assert.equal(
    repeated.version,
    inserted.version,
    'Reconciliation must not rewrite an applied event.',
  );
  const raw = await request('GET', `/calendars/${encodeURIComponent(calendarId)}/events/${id}`);
  assert.equal(raw.data.start.date, '2026-11-06');
  assert.equal(raw.data.end.date, '2026-11-07');
  passed('application Google adapter: date-only exclusive end date and idempotent reconciliation');
  phase = 'updating the event schedule';
  const updated = {
    ...entry,
    revision: 2,
    projection: {
      ...entry.projection,
      title: 'Gaute synthetic test — Updated',
      when: {
        kind: 'time',
        start: Date.parse('2026-11-06T19:00:00+01:00'),
        end: Date.parse('2026-11-06T20:00:00+01:00'),
        timeZone: 'Europe/Oslo',
      },
    },
  };
  await synchronizeCalendarEntry(adapter, id, updated, async () => true);
  assert.deepEqual((await adapter.read(id)).entry, updated);
  passed(
    'application Google adapter: conditional schedule update retains provider ID and revision',
  );
  phase = 'cancelling the managed event';
  await synchronizeCalendarEntry(adapter, id, null, async () => true);
  const cancelled = await adapter.read(id);
  assert.ok(cancelled === null || cancelled.deleted);
  passed('cancellation removes the managed event while the browser is unnecessary');
  report.complete = true;
  phase = 'passed';
  finish();
}
const server = createServer(async (req, res) => {
  res.setHeader('cache-control', 'no-store');
  res.setHeader('referrer-policy', 'no-referrer');
  res.setHeader(
    'content-security-policy',
    "default-src 'none'; form-action 'self' https://accounts.google.com; base-uri 'none'; frame-ancestors 'none'",
  );
  if (![new URL(origin).host, '127.0.0.1:4792'].includes(req.headers.host)) {
    res.writeHead(403).end();
    return;
  }
  const url = new URL(req.url, origin);
  try {
    if (url.pathname === '/' && req.method === 'GET') {
      // A no-referrer form POST has Origin: null in Chromium. Preserve the
      // same-origin CSRF check without sharing referrers with Google.
      res.setHeader('referrer-policy', 'same-origin');
      res.setHeader('content-type', 'text/html; charset=utf-8');
      res.end(
        `<!doctype html><title>Gaute calendar validation</title><h1>Local Google calendar proof</h1><p>Status: ${phase}.</p><p>This test creates, updates and removes synthetic entries in one temporary Gaute calendar. Calendar authorization is separate from Gaute identity recovery.</p><form action="/connect" method="post"><button>Connect calendar</button></form>`,
      );
    } else if (url.pathname === '/connect' && req.method === 'POST' && !claimed) {
      if (req.headers.origin !== origin) {
        res.writeHead(403).end();
        return;
      }
      res.setHeader(
        'set-cookie',
        `gaute_calendar_proof=${state}; HttpOnly; SameSite=Lax; Path=/; Max-Age=1200`,
      );
      res.writeHead(303, {
        location: oauth.generateAuthUrl({
          access_type: 'offline',
          prompt: 'consent',
          scope: [scope],
          state,
          code_challenge: verifier.codeChallenge,
          code_challenge_method: 'S256',
        }),
      });
      res.end();
    } else if (url.pathname === '/oauth/callback' && req.method === 'GET') {
      const cookie = req.headers.cookie
        ?.split('; ')
        .find((value) => value.startsWith('gaute_calendar_proof='))
        ?.slice('gaute_calendar_proof='.length);
      if (claimed || !equal(url.searchParams.get('state'), state) || !equal(cookie, state)) {
        res.writeHead(403).end('Invalid or consumed authorization.');
        return;
      }
      claimed = true;
      if (url.searchParams.has('error')) throw new Error('Provider authorization was not granted.');
      const code = url.searchParams.get('code');
      assert.ok(code, 'Authorization code missing.');
      const { tokens } = await oauth.getToken({
        code,
        codeVerifier: verifier.codeVerifier,
        redirect_uri: redirectUri,
      });
      oauth.setCredentials(tokens);
      authorized = true;
      phase = 'verifying provider scopes and offline credentials';
      assert.ok(tokens.refresh_token, 'No offline refresh credential; reconnect is required.');
      const info = await oauth.getTokenInfo(tokens.access_token);
      assert.deepEqual(info.scopes, [scope], 'Unexpected provider permissions.');
      passed('real provider consent grants only calendar.app.created, with offline access');
      phase = 'authorized; waiting for server job';
      res.writeHead(303, { location: '/authorized' }).end();
      job = setTimeout(() => {
        running = proof();
        void running.catch(failed);
      }, 30_000);
      console.log(
        'AUTHORIZED: close the calendar proof tab now; server work starts in 30 seconds.',
      );
    } else if (url.pathname === '/authorized' && req.method === 'GET' && authorized) {
      res.setHeader('content-type', 'text/html; charset=utf-8');
      res.end(
        '<!doctype html><title>Calendar authorized</title><p>Authorized. You can close this tab. The server will run the calendar proof and clean up its temporary calendar.</p>',
      );
    } else {
      res.writeHead(404).end();
    }
  } catch (error) {
    res.writeHead(400).end('Authorization or validation failed. No credentials are shown.');
    failed(error);
  }
});
for (const signal of ['SIGINT', 'SIGTERM'])
  process.once(signal, () => fail(new Error('Proof interrupted.')));
try {
  await new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(4792, '127.0.0.1', resolve);
  });
  console.log(`Open ${origin} and choose Connect calendar. Test-only OAuth client; no deployment.`);
  await completed;
} catch {
  report.error = 'Proof incomplete; authorization, API access, or a provider assertion failed.';
  process.exitCode = 1;
  console.error(report.error);
} finally {
  clearTimeout(timeout);
  clearTimeout(job);
  if (running) await running.catch(() => {});
  if (calendarId) {
    try {
      await request('DELETE', `/calendars/${encodeURIComponent(calendarId)}`);
      report.cleanup = true;
      passed('only the calendar created by this proof was removed');
    } catch {
      console.error(
        'Calendar cleanup failed; private recovery metadata is in output/google-calendar-cleanup.json.',
      );
      process.exitCode = 1;
    }
  }
  if (authorized) {
    try {
      await oauth.revokeCredentials();
      report.revoked = true;
      passed('test authorization revoked');
    } catch {
      console.error(
        'Provider revocation failed; revoke the test app in Google account permissions.',
      );
      process.exitCode = 1;
    }
  }
  save();
  await new Promise((resolve) => server.close(resolve));
}
