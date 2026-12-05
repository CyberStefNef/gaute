import assert from 'node:assert/strict';
import { execFile, spawnSync } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { cpSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { createConnection } from 'node:net';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import { gzipSync } from 'node:zlib';
import { ConvexHttpClient } from 'convex/browser';
import { makeFunctionReference } from 'convex/server';
import { calendarSyncProvider } from './calendar-sync-proof.mjs';
import { provePrivacyRestore } from './privacy-restore-proof.mjs';
import { proveSocialApplication } from './social-application-proof.mjs';

// This command has NO remote target argument. It starts and destroys its own
// pinned local backend and never reads application .env files or deploy keys.
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
assert.ok(
  process.argv
    .slice(2)
    .every((arg) =>
      [
        '--browser',
        '--native',
        '--application',
        '--regression',
        '--calendar',
        '--restore',
        '--serve',
      ].includes(arg),
    ),
  'Unknown proof option.',
);
assert.ok(
  ['--browser', '--native', '--application', '--regression'].filter((arg) =>
    process.argv.includes(arg),
  ).length <= 1,
  'Run browser, native and regression proofs separately.',
);
const image = readFileSync(path.join(root, 'scripts/deploy/convex.compose.yml'), 'utf8').match(
  /image: (ghcr\.io\/convex\/convex-backend@sha256:[a-f0-9]{64})/,
)?.[1];
assert.ok(image, 'Missing pinned backend image.');
const name = `gaute-social-proof-${process.pid}-${randomBytes(4).toString('hex')}`;
mkdirSync(path.join(root, 'output'), { recursive: true });
const working = mkdtempSync(path.join(root, 'output/social-auth-'));
const env = Object.fromEntries(
  Object.entries(process.env).filter(
    ([key]) =>
      !/^(CONVEX_|EXPO_PUBLIC_|BETTER_AUTH_|PROOF_|CALENDAR_PROOF_|GAUTE_CALENDAR_|GAUTE_GOOGLE_CALENDAR_)/.test(
        key,
      ),
  ),
);
env.CI = '1';
env.DO_NOT_TRACK = '1';
const secrets = [];
const abort = new AbortController();
const interrupt = () => abort.abort();
process.once('SIGINT', interrupt);
process.once('SIGTERM', interrupt);
function command(binary, args, options = {}) {
  const result = spawnSync(binary, args, {
    cwd: working,
    env,
    encoding: 'utf8',
    timeout: 180_000,
    maxBuffer: 8 * 1024 * 1024,
    ...options,
  });
  if (result.error || result.status !== 0) {
    let message = `${binary} failed: ${result.error?.message || result.stderr || result.stdout}`;
    for (const secret of secrets) message = message.replaceAll(secret, '[redacted]');
    throw new Error(message);
  }
  return result.stdout.trim();
}
const execute = promisify(execFile);
async function cli(args, cwd = working) {
  try {
    const result = await execute(
      process.execPath,
      [path.join(root, 'node_modules/convex/bin/main.js'), ...args],
      {
        cwd,
        env,
        timeout: 180_000,
        maxBuffer: 8 * 1024 * 1024,
        signal: abort.signal,
      },
    );
    return result.stdout.trim();
  } catch (error) {
    let message = String(error.stderr || error.message);
    for (const secret of secrets) message = message.replaceAll(secret, '[redacted]');
    throw new Error(`Local Convex CLI failed: ${message}`);
  }
}
let backendPort;
let sitePort;
let started = false;
let failed = false;
let calendarProvider;
const applicationPreview = process.argv.includes('--application');
// --serve starts the application backend for review sessions without rerunning
// the proof suites; `npm run test:social-auth` and CI keep proving them.
const serveOnly = applicationPreview && process.argv.includes('--serve');
assert.ok(!process.argv.includes('--serve') || serveOnly, 'Use --serve with --application.');
const tunnels = new Set();
const handleRequest = async (request, response) => {
  try {
    const url = new URL(request.url, 'http://local');
    const site = url.pathname.startsWith('/convex-http/');
    const frontend =
      applicationPreview &&
      !site &&
      (url.pathname === '/api/catalogue' ||
        url.pathname.startsWith('/api/price-proposals/') ||
        (!url.pathname.startsWith('/api/') &&
          !['/version', '/instance_name'].includes(url.pathname)));
    if (site) url.pathname = url.pathname.slice('/convex-http'.length);
    if (!frontend && !site && !url.pathname.startsWith('/api/') && url.pathname !== '/version') {
      response.writeHead(200, { 'content-type': 'text/html', 'cache-control': 'no-store' });
      response.end(readFileSync(path.join(working, 'browser.html'), 'utf8'));
      return;
    }
    const chunks = [];
    for await (const chunk of request) chunks.push(chunk);
    const headers = new Headers();
    for (const [key, value] of Object.entries(request.headers))
      if (value && !['host', 'connection', 'content-length'].includes(key))
        headers.set(key, String(value));
    const upstream = await fetch(
      `http://127.0.0.1:${frontend ? 4791 : site ? sitePort : backendPort}${url.pathname}${url.search}`,
      {
        method: request.method,
        headers,
        body: chunks.length ? Buffer.concat(chunks) : undefined,
        redirect: 'manual',
      },
    );
    let body = Buffer.from(await upstream.arrayBuffer());
    upstream.headers.forEach((value, key) => {
      if (!['set-cookie', 'content-encoding', 'content-length', 'transfer-encoding'].includes(key))
        response.setHeader(key, value);
    });
    response.setHeader('set-cookie', upstream.headers.getSetCookie());
    // Production compresses at Caddy (`encode zstd gzip`). Without it the device
    // downloads the ten-megabyte catalogue raw and the review app times out.
    if (
      frontend &&
      body.length > 1024 &&
      /\bgzip\b/.test(String(request.headers['accept-encoding'] ?? '')) &&
      /json|javascript|text|svg/.test(upstream.headers.get('content-type') ?? '')
    ) {
      body = gzipSync(body);
      response.setHeader('content-encoding', 'gzip');
      response.setHeader('vary', 'accept-encoding');
    }
    response.writeHead(upstream.status);
    response.end(body);
  } catch {
    if (response.destroyed || response.writableEnded) return;
    if (!response.headersSent) response.writeHead(502);
    response.end();
  }
};
const proxy = createServer(handleRequest),
  browserProxy = createServer(handleRequest);
// The actual application uses reactive subscriptions, and the supported import
// CLI watches its progress over WebSockets. Forward only this local backend.
const upgrade = (request, socket, head) => {
  if (!backendPort || !request.url?.startsWith('/api/')) {
    socket.destroy();
    return;
  }
  const upstream = createConnection({ host: '127.0.0.1', port: backendPort });
  for (const stream of [socket, upstream]) {
    tunnels.add(stream);
    stream.once('close', () => tunnels.delete(stream));
  }
  upstream.once('connect', () => {
    const headers = [];
    for (let index = 0; index < request.rawHeaders.length; index += 2)
      if (request.rawHeaders[index].toLowerCase() !== 'host')
        headers.push(`${request.rawHeaders[index]}: ${request.rawHeaders[index + 1]}`);
    upstream.write(
      `${request.method} ${request.url} HTTP/1.1\r\nHost: 127.0.0.1:${backendPort}\r\n${headers.join('\r\n')}\r\n\r\n`,
    );
    if (head.length) upstream.write(head);
    socket.pipe(upstream);
    upstream.pipe(socket);
  });
  socket.once('error', () => upstream.destroy());
  upstream.once('error', () => socket.destroy());
  socket.once('close', () => upstream.destroy());
  upstream.once('close', () => socket.destroy());
};
proxy.on('upgrade', upgrade);
browserProxy.on('upgrade', upgrade);

try {
  cpSync(path.join(root, 'validation/social-auth'), working, { recursive: true });
  writeFileSync(
    path.join(working, 'package.json'),
    JSON.stringify({
      name: 'gaute-disposable-auth-proof',
      private: true,
      type: 'module',
      dependencies: {
        convex: '1.47.0',
        '@convex-dev/better-auth': '0.12.5',
        'better-auth': '1.6.33',
        '@better-auth/expo': '1.6.33',
      },
    }),
  );
  const gateway = command('docker', [
    'network',
    'inspect',
    'bridge',
    '--format',
    '{{(index .IPAM.Config 0).Gateway}}',
  ]);
  // Bind only the local Docker bridge so the backend can resolve its own JWKS.
  await new Promise((resolve, reject) => {
    proxy.once('error', reject);
    proxy.listen(0, gateway, resolve);
  });
  const origin = `http://${gateway}:${proxy.address().port}`;
  if (applicationPreview)
    await new Promise((resolve, reject) => {
      browserProxy.once('error', reject);
      browserProxy.listen(proxy.address().port, '127.0.0.1', resolve);
    });
  const webOrigin = applicationPreview ? `http://localhost:${proxy.address().port}` : origin;
  const instanceSecret = randomBytes(32).toString('hex');
  secrets.push(instanceSecret);
  command('docker', [
    'run',
    '--detach',
    '--rm',
    '--name',
    name,
    '--publish',
    '127.0.0.1::3210',
    '--publish',
    '127.0.0.1::3211',
    '--env',
    `INSTANCE_NAME=${name}`,
    '--env',
    `INSTANCE_SECRET=${instanceSecret}`,
    '--env',
    'DISABLE_BEACON=true',
    '--env',
    'REDACT_LOGS_TO_CLIENT=true',
    '--env',
    'APPLICATION_MAX_CONCURRENT_MUTATIONS=8',
    '--env',
    'APPLICATION_MAX_CONCURRENT_QUERIES=8',
    '--env',
    'APPLICATION_MAX_CONCURRENT_NODE_ACTIONS=4',
    '--env',
    `CONVEX_CLOUD_ORIGIN=${origin}`,
    '--env',
    `CONVEX_SITE_ORIGIN=${origin}/convex-http`,
    image,
  ]);
  started = true;
  const port = (containerPort) =>
    Number(
      command('docker', [
        'inspect',
        name,
        '--format',
        `{{(index (index .NetworkSettings.Ports "${containerPort}/tcp") 0).HostPort}}`,
      ]),
    );
  backendPort = port(3210);
  sitePort = port(3211);
  async function ready() {
    const deadline = Date.now() + 60_000;
    while (true) {
      abort.signal.throwIfAborted();
      try {
        if ((await fetch(`${origin}/version`)).ok) return;
      } catch {}
      assert.ok(Date.now() < deadline, 'Local backend did not become ready.');
      await new Promise((resolve) => setTimeout(resolve, 250));
    }
  }
  await ready();
  const adminKey = command('docker', ['exec', name, './generate_admin_key.sh']);
  secrets.push(adminKey);
  const envFile = path.join(working, '.env.proof');
  writeFileSync(
    envFile,
    `CONVEX_SELF_HOSTED_URL=${origin}\nCONVEX_SELF_HOSTED_ADMIN_KEY=${adminKey}\n`,
    { mode: 0o600 },
  );
  const authSecret = randomBytes(48).toString('base64');
  secrets.push(authSecret);
  await cli(['env', 'set', 'BETTER_AUTH_SECRET', authSecret, '--env-file', envFile]);
  await cli(['env', 'set', 'PROOF_ORIGIN', origin, '--env-file', envFile]);
  if (process.argv.includes('--native'))
    await cli([
      'env',
      'set',
      'PROOF_NATIVE_ORIGINS',
      JSON.stringify(['gaute-strava-proof://', 'exp://127.0.0.1:4794']),
      '--env-file',
      envFile,
    ]);
  if (process.argv.includes('--calendar')) {
    // Calendar sync is available wherever its OAuth client and token keys exist.
    const calendarKeys = JSON.stringify({
      active: 'calendar-proof',
      keys: { 'calendar-proof': randomBytes(32).toString('base64') },
    });
    secrets.push(calendarKeys);
    for (const [key, value] of Object.entries({
      GAUTE_GOOGLE_CALENDAR_CLIENT_ID: 'synthetic-local-validation.apps.googleusercontent.com',
      GAUTE_GOOGLE_CALENDAR_CLIENT_SECRET: 'synthetic-local-only',
      GAUTE_GOOGLE_CALENDAR_REDIRECT_URI: 'http://localhost:4792/oauth/callback',
      GAUTE_CALENDAR_TOKEN_KEYS: calendarKeys,
    }))
      await cli(['env', 'set', key, value, '--env-file', envFile]);
    calendarProvider = await calendarSyncProvider(gateway, abort.signal);
    secrets.push(calendarProvider.token);
    await cli([
      'env',
      'set',
      'CALENDAR_PROOF_PROVIDER',
      calendarProvider.origin,
      '--env-file',
      envFile,
    ]);
    await cli([
      'env',
      'set',
      'CALENDAR_PROOF_TOKEN',
      calendarProvider.token,
      '--env-file',
      envFile,
    ]);
  }
  if (!serveOnly) {
    await cli(['deploy', '--yes', '--typecheck', 'disable', '--env-file', envFile]);
    console.log('PASS: pinned Convex component loads through the /convex-http stripping proxy.');
  }

  function browser(savedCookies = []) {
    const cookies = new Map(savedCookies);
    return {
      saved: () => [...cookies],
      async request(endpoint, body, persistCookies = true) {
        const response = await fetch(`${origin}/convex-http/api/auth${endpoint}`, {
          method: body === undefined ? 'GET' : 'POST',
          headers: {
            origin,
            'content-type': 'application/json',
            cookie: [...cookies].map(([k, v]) => `${k}=${v}`).join('; '),
          },
          body: body === undefined ? undefined : JSON.stringify(body),
          redirect: 'manual',
        });
        for (const header of persistCookies ? response.headers.getSetCookie() : []) {
          const first = header.split(';')[0];
          const split = first.indexOf('=');
          const key = first.slice(0, split),
            value = first.slice(split + 1);
          if (value) cookies.set(key, value);
          else cookies.delete(key);
        }
        const value = await response.json();
        return {
          status: response.status,
          value,
          cacheControl: response.headers.get('cache-control'),
        };
      },
      async client() {
        const result = await this.request('/convex/token');
        assert.equal(result.status, 200, 'JWT request failed.');
        assert.ok(result.value.token, 'JWT missing.');
        const client = new ConvexHttpClient(origin, { logger: false });
        client.setAuth(result.value.token);
        return client;
      },
    };
  }
  const reference = (name) => makeFunctionReference(name);
  const admin = new ConvexHttpClient(origin, { logger: false });
  admin.setAdminAuth(adminKey);
  if (calendarProvider) {
    await calendarProvider.prove({
      admin,
      reference,
      origin,
      restartBackend: async () => {
        command('docker', ['restart', '--time', '0', name]);
        backendPort = port(3210);
        sitePort = port(3211);
        await ready();
      },
    });
  }
  if (!process.argv.includes('--restore') && !serveOnly) {
    const guest = browser();
    const signedIn = await guest.request('/sign-in/anonymous', {});
    assert.equal(signedIn.status, 200, 'Anonymous sign-in failed.');
    const guestUserId = signedIn.value.user.id;
    const client = await guest.client();
    const personId = await client.mutation(reference('identity:ensure'), {});
    assert.equal(await client.mutation(reference('identity:ensure'), {}), personId);
    assert.equal(
      (await client.query(reference('identity:read'), { personId })).note,
      'Private phase 0 memory',
    );
    const restarted = browser(guest.saved());
    assert.equal((await restarted.request('/get-session')).value.user.id, guestUserId);
    assert.equal(
      await (await restarted.client()).mutation(reference('identity:ensure'), {}),
      personId,
    );
    assert.ok(
      (await guest.request('/sign-in/anonymous', {})).status >= 400,
      'Repeated guest creation must be rejected.',
    );
    console.log(
      'PASS: guest cookies and stable ownership survive a recreated client without another identity.',
    );
    command('docker', ['restart', name]);
    backendPort = port(3210);
    sitePort = port(3211);
    await ready();
    assert.equal((await restarted.request('/get-session')).value.user.id, guestUserId);
    assert.equal(
      await (await restarted.client()).mutation(reference('identity:ensure'), {}),
      personId,
    );
    console.log(
      'PASS: guest session, signing keys, and stable ownership survive a backend restart.',
    );

    const forgedOrigin = await fetch(`${origin}/convex-http/api/auth/sign-in/anonymous`, {
      method: 'POST',
      headers: {
        origin: 'https://untrusted.invalid',
        'content-type': 'application/json',
        cookie: guest
          .saved()
          .map(([key, value]) => `${key}=${value}`)
          .join('; '),
      },
      body: '{}',
    });
    assert.equal(
      forgedOrigin.status,
      403,
      'Cookie-authenticated cross-origin writes must be rejected.',
    );

    const stranger = browser();
    assert.equal((await stranger.request('/sign-in/anonymous', {})).status, 200);
    const other = await stranger.client();
    await assert.rejects(other.query(reference('identity:read'), { personId }));
    await assert.rejects(
      new ConvexHttpClient(origin, { logger: false }).query(reference('identity:read'), {
        personId,
      }),
    );
    await assert.rejects(
      other.mutation(reference('identity:link'), { source: guestUserId, target: 'forged' }),
    );
    console.log(
      'PASS: another guest, a lost cookie jar, and public IDs cannot impersonate the owner.',
    );

    // Advance stored session age; avoid waiting days or replacing the auth implementation with a mock.
    await admin.mutation(reference('faults:session'), {
      userId: guestUserId,
      expiresAt: Date.now() + 2 * 86_400_000,
      updatedAt: Date.now() - 2 * 86_400_000,
    });
    const renewed = await guest.request('/get-session');
    assert.equal(renewed.value.user.id, guestUserId);
    const renewedExpiry = new Date(renewed.value.session.expiresAt).getTime();
    assert.ok(
      renewedExpiry > Date.now() + 29 * 86_400_000,
      `Renewal did not extend the expiry: ${renewed.value.session.expiresAt}`,
    );
    console.log(
      'PASS: supported refresh extends a still-valid guest session while retaining its identity.',
    );

    const beforeLink = browser(guest.saved());
    const linked = await guest.request('/sign-up/email', {
      email: 'proof@example.invalid',
      password: randomBytes(24).toString('hex'),
      name: 'Proof',
    });
    assert.equal(linked.status, 200, 'Anonymous linking callback failed.');
    assert.notEqual(linked.value.user.id, guestUserId);
    const linkedClient = await guest.client();
    assert.equal(await linkedClient.mutation(reference('identity:ensure'), {}), personId);
    assert.equal(
      (await linkedClient.query(reference('identity:read'), { personId })).note,
      'Private phase 0 memory',
    );
    assert.equal(
      await admin.mutation(reference('identity:link'), {
        source: guestUserId,
        target: linked.value.user.id,
      }),
      personId,
    );
    assert.equal((await beforeLink.request('/get-session')).value.user.id, guestUserId);
    assert.ok(await client.query(reference('identity:read'), { personId }));
    await beforeLink.request('/sign-out', {});
    await assert.rejects(client.query(reference('identity:read'), { personId }));
    console.log(
      'PASS: anonymous linking preserves ownership and retries safely; source remains usable until explicitly revoked.',
    );

    const interrupted = browser();
    assert.equal((await interrupted.request('/sign-in/anonymous', {})).status, 200);
    const interruptedClient = await interrupted.client();
    const interruptedPerson = await interruptedClient.mutation(reference('identity:ensure'), {});
    const lostResponse = await interrupted.request(
      '/sign-up/email',
      {
        email: 'interrupted@example.invalid',
        password: randomBytes(24).toString('hex'),
        name: 'Interrupted',
      },
      false,
    );
    assert.equal(lostResponse.status, 200);
    assert.ok((await interrupted.request('/get-session')).value?.user.isAnonymous);
    assert.ok(
      await interruptedClient.query(reference('identity:read'), { personId: interruptedPerson }),
    );
    console.log(
      'PASS: discarding destination cookies after linking does not strand the authenticated source.',
    );

    const otherPerson = await other.mutation(reference('identity:ensure'), {});
    await assert.rejects(
      admin.mutation(reference('identity:link'), {
        source: signedIn.value.user.id,
        target: (await stranger.request('/get-session')).value.user.id,
      }),
    );
    // A destination that already owns data cannot be silently overwritten.
    const mergeSource = browser();
    const mergeUser = (await mergeSource.request('/sign-in/anonymous', {})).value.user.id;
    const mergeClient = await mergeSource.client();
    const mergePerson = await mergeClient.mutation(reference('identity:ensure'), {});
    await assert.rejects(
      admin.mutation(reference('identity:link'), {
        source: mergeUser,
        target: (await stranger.request('/get-session')).value.user.id,
      }),
    );
    assert.ok(await mergeClient.query(reference('identity:read'), { personId: mergePerson }));
    assert.ok(await other.query(reference('identity:read'), { personId: otherPerson }));
    console.log(
      'PASS: a conflicting destination is rejected without losing either private record.',
    );

    const transferSource = browser();
    assert.equal((await transferSource.request('/sign-in/anonymous', {})).status, 200);
    const transferPerson = await (
      await transferSource.client()
    ).mutation(reference('identity:ensure'), {});
    assert.equal((await browser().request('/one-time-token/generate')).status, 401);
    const ott = await transferSource.request('/one-time-token/generate');
    assert.equal(ott.status, 200);
    const transferDestination = browser();
    assert.equal(
      (await transferDestination.request('/one-time-token/verify', { token: ott.value.token }))
        .status,
      200,
    );
    assert.equal(
      await (await transferDestination.client()).mutation(reference('identity:ensure'), {}),
      transferPerson,
    );
    assert.ok(
      (await browser().request('/one-time-token/verify', { token: ott.value.token })).status >= 400,
    );
    await transferSource.request('/sign-out', {});
    assert.equal((await transferDestination.request('/get-session')).value, null);
    console.log(
      'FINDING: one-time token requires a source and rejects replay, but copies the source session; revoking it also revokes the destination. A separate transfer protocol is required.',
    );

    async function guestDevice(initialize = true) {
      const device = browser();
      assert.equal((await device.request('/sign-in/anonymous', {})).status, 200);
      const client = await device.client();
      const personId = initialize
        ? await client.mutation(reference('identity:ensure'), {})
        : undefined;
      return { device, client, personId };
    }
    const sourceDevice = await guestDevice();
    const destinationDevice = await guestDevice(false);
    const offer = await sourceDevice.client.mutation(reference('transfer:offer'), {});
    await assert.rejects(
      other.mutation(reference('transfer:claim'), {
        id: offer.id,
        capability: offer.capability,
        confirm: true,
      }),
    );
    await assert.rejects(
      destinationDevice.client.mutation(reference('transfer:claim'), {
        id: offer.id,
        capability: 'wrong',
        confirm: true,
      }),
    );
    await assert.rejects(
      destinationDevice.client.mutation(reference('transfer:claim'), {
        id: offer.id,
        capability: offer.capability,
        confirm: false,
      }),
    );
    const claim = { id: offer.id, capability: offer.capability, confirm: true };
    assert.equal(
      (await destinationDevice.client.mutation(reference('transfer:claim'), claim)).state,
      'claimed',
    );
    assert.equal(
      (await destinationDevice.client.mutation(reference('transfer:claim'), claim)).state,
      'claimed',
    );
    await assert.rejects(other.mutation(reference('transfer:cancel'), { id: offer.id }));
    const replayDevice = await guestDevice(false);
    await assert.rejects(replayDevice.client.mutation(reference('transfer:claim'), claim));
    await assert.rejects(
      destinationDevice.client.query(reference('identity:read'), {
        personId: sourceDevice.personId,
      }),
    );
    assert.ok(
      await sourceDevice.client.query(reference('identity:read'), {
        personId: sourceDevice.personId,
      }),
    );
    await assert.rejects(
      destinationDevice.client.mutation(reference('transfer:acknowledge'), {
        id: offer.id,
        credentialsPersisted: true,
        failAfterRevocation: true,
      }),
    );
    // Throwing after component session deletion must roll back BOTH databases.
    assert.ok(
      await sourceDevice.client.query(reference('identity:read'), {
        personId: sourceDevice.personId,
      }),
    );
    await assert.rejects(
      destinationDevice.client.query(reference('identity:read'), {
        personId: sourceDevice.personId,
      }),
    );
    const persistedDestination = browser(destinationDevice.device.saved());
    const persistedClient = await persistedDestination.client();
    const ack = { id: offer.id, credentialsPersisted: true };
    assert.equal(
      await persistedClient.mutation(reference('transfer:acknowledge'), ack),
      sourceDevice.personId,
    );
    // Retrying after losing the acknowledgement response cannot revoke the destination.
    assert.equal(
      await persistedClient.mutation(reference('transfer:acknowledge'), ack),
      sourceDevice.personId,
    );
    assert.ok(
      await persistedClient.query(reference('identity:read'), { personId: sourceDevice.personId }),
    );
    await assert.rejects(
      sourceDevice.client.query(reference('identity:read'), { personId: sourceDevice.personId }),
    );
    assert.equal((await sourceDevice.device.request('/get-session')).value, null);
    console.log(
      'PASS: separate guest-session transfer requires confirmation, rejects replay/overwrite, retains the source before acknowledgement, rolls back cross-component failure, and revokes only the source after an idempotent commit.',
    );

    const expirySource = await guestDevice();
    const expiryDestination = await guestDevice(false);
    const expiring = await expirySource.client.mutation(reference('transfer:offer'), {});
    await expiryDestination.client.mutation(reference('transfer:claim'), {
      id: expiring.id,
      capability: expiring.capability,
      confirm: true,
    });
    await admin.mutation(reference('faults:expireTransfer'), { id: expiring.id });
    await assert.rejects(
      expiryDestination.client.mutation(reference('transfer:acknowledge'), {
        id: expiring.id,
        credentialsPersisted: true,
      }),
    );
    assert.ok(
      await expirySource.client.query(reference('identity:read'), {
        personId: expirySource.personId,
      }),
    );
    const cancelled = await expirySource.client.mutation(reference('transfer:offer'), {});
    await expirySource.client.mutation(reference('transfer:cancel'), { id: cancelled.id });
    await assert.rejects(
      expiryDestination.client.mutation(reference('transfer:claim'), {
        id: cancelled.id,
        capability: cancelled.capability,
        confirm: true,
      }),
    );
    const raced = await expirySource.client.mutation(reference('transfer:offer'), {});
    const contenders = await Promise.allSettled(
      [expiryDestination, replayDevice].map(({ client }) =>
        client.mutation(reference('transfer:claim'), {
          id: raced.id,
          capability: raced.capability,
          confirm: true,
        }),
      ),
    );
    assert.equal(contenders.filter((result) => result.status === 'fulfilled').length, 1);
    console.log(
      'PASS: expired/cancelled transfer grants nothing; simultaneous claims have one winner and keep source history accessible.',
    );
    const cancellationTarget = await guestDevice(false);
    const cancelAfterClaim = await expirySource.client.mutation(reference('transfer:offer'), {});
    await cancellationTarget.client.mutation(reference('transfer:claim'), {
      id: cancelAfterClaim.id,
      capability: cancelAfterClaim.capability,
      confirm: true,
    });
    await expirySource.client.mutation(reference('transfer:cancel'), { id: cancelAfterClaim.id });
    await assert.rejects(
      cancellationTarget.client.mutation(reference('transfer:acknowledge'), {
        id: cancelAfterClaim.id,
        credentialsPersisted: true,
      }),
    );
    const changedDestination = await expirySource.client.mutation(reference('transfer:offer'), {});
    await cancellationTarget.client.mutation(reference('transfer:claim'), {
      id: changedDestination.id,
      capability: changedDestination.capability,
      confirm: true,
    });
    const independentPerson = await cancellationTarget.client.mutation(
      reference('identity:ensure'),
      {},
    );
    await assert.rejects(
      cancellationTarget.client.mutation(reference('transfer:acknowledge'), {
        id: changedDestination.id,
        credentialsPersisted: true,
      }),
    );
    assert.ok(
      await cancellationTarget.client.query(reference('identity:read'), {
        personId: independentPerson,
      }),
    );
    assert.ok(
      await expirySource.client.query(reference('identity:read'), {
        personId: expirySource.personId,
      }),
    );
    const revokedOffer = await expirySource.client.mutation(reference('transfer:offer'), {});
    await expirySource.device.request('/sign-out', {});
    await assert.rejects(
      replayDevice.client.mutation(reference('transfer:claim'), {
        id: revokedOffer.id,
        capability: revokedOffer.capability,
        confirm: true,
      }),
    );
    console.log(
      'PASS: cancellation after claim, new destination data, and source revocation cannot complete an unsafe transfer.',
    );

    const expired = browser();
    const expiryUser = (await expired.request('/sign-in/anonymous', {})).value.user.id;
    const expiredClient = await expired.client();
    const expiryPerson = await expiredClient.mutation(reference('identity:ensure'), {});
    await admin.mutation(reference('faults:session'), {
      userId: expiryUser,
      expiresAt: Date.now() - 1,
      updatedAt: Date.now() - 86_400_000,
    });
    assert.equal((await expired.request('/get-session')).value, null);
    await assert.rejects(
      expiredClient.query(reference('identity:read'), { personId: expiryPerson }),
    );
    await guest.request('/sign-out', {});
    assert.equal((await guest.request('/get-session')).value, null);
    await assert.rejects(linkedClient.query(reference('identity:read'), { personId }));
    console.log(
      'PASS: expiry/sign-out reject even previously issued JWTs; expired guests are not silently recovered.',
    );
    console.log(
      'NOT PROVEN: native vault/app UI, real Apple/Google linking, merge interruption, native handoff, calendars, pilot privacy/operations.',
    );
  }
  if (
    process.argv.includes('--regression') ||
    process.argv.includes('--restore') ||
    applicationPreview
  ) {
    await cli(
      ['deploy', '--yes', '--typecheck', 'disable', '--codegen', 'enable', '--env-file', envFile],
      root,
    );
    await cli(['env', 'set', 'GAUTE_AUTH_RATE_LIMIT', '0', '--env-file', envFile]);
    await cli(['env', 'set', 'GAUTE_SOCIAL_WEB_ORIGIN', webOrigin, '--env-file', envFile]);
    const validationKeys = JSON.stringify({
      active: 'validation',
      keys: { validation: randomBytes(32).toString('base64') },
    });
    secrets.push(validationKeys);
    const privateKeys = JSON.stringify({
      active: 'identity-validation',
      keys: { 'identity-validation': randomBytes(32).toString('base64') },
    });
    secrets.push(privateKeys);
    for (const [key, value] of Object.entries({
      GAUTE_GOOGLE_CALENDAR_CLIENT_ID: 'synthetic-local-validation.apps.googleusercontent.com',
      GAUTE_GOOGLE_CALENDAR_CLIENT_SECRET: 'synthetic-local-only',
      GAUTE_GOOGLE_CALENDAR_REDIRECT_URI: 'http://localhost:4792/oauth/callback',
      GAUTE_CALENDAR_TOKEN_KEYS: validationKeys,
      GAUTE_PRIVATE_DATA_KEYS: privateKeys,
    }))
      await cli(['env', 'set', key, value, '--env-file', envFile]);
    const venuesFile = path.join(working, 'application-venues.json');
    writeFileSync(
      venuesFile,
      JSON.stringify([
        { key: 'validation:venue', name: 'Synthetic application venue' },
        ...(applicationPreview
          ? JSON.parse(
              readFileSync(path.join(root, 'output/synthetic-catalogue.json'), 'utf8'),
            ).venues.map((venue) => ({ key: venue.id, name: venue.name }))
          : []),
      ]),
    );
    await cli([
      'import',
      '--yes',
      '--replace',
      '--table',
      'venues',
      venuesFile,
      '--env-file',
      envFile,
    ]);
    if (!process.argv.includes('--restore') && !serveOnly)
      await proveSocialApplication({ browser, reference, origin, webOrigin });
    if (process.argv.includes('--restore'))
      await provePrivacyRestore({
        browser,
        reference,
        admin,
        cli,
        envFile,
        working,
        root,
        origin,
        instance: name,
      });
    if (!serveOnly) {
      const result = await execute(process.execPath, ['tests/hosted.integration.mjs'], {
        cwd: root,
        env: {
          ...env,
          CONVEX_INTEGRATION_URL: `http://127.0.0.1:${backendPort}`,
          CONVEX_INTEGRATION_SITE_URL: `${origin}/convex-http`,
        },
        timeout: 180_000,
        maxBuffer: 8 * 1024 * 1024,
        signal: abort.signal,
      });
      console.log(result.stdout.trim());
      console.log(
        'PASS: compiled application integration suite against the disposable local backend.',
      );
    }
    if (!applicationPreview) {
      await cli(['env', 'set', 'GAUTE_AUTH_RATE_LIMIT', '1', '--env-file', envFile]);
      const tokenGuest = browser();
      let created = 0,
        throttled = 0;
      for (let i = 0; i < 21; i++) {
        const result = await (i === 0 ? tokenGuest : browser()).request('/sign-in/anonymous', {});
        if (result.status === 200) created++;
        else if (result.status === 429) throttled++;
        else assert.fail('Unexpected anonymous throttle response.');
      }
      assert.equal(created, 20);
      assert.equal(throttled, 1);
      for (let i = 0; i < 125; i++) {
        const result = await tokenGuest.request('/convex/token');
        assert.equal(result.status, 200, 'Signed-in sync must have its own token limit.');
        assert.ok(result.value.token, 'JWT missing.');
        assert.equal(result.cacheControl, 'no-store');
      }
      for (let i = 0; i < 125; i++) {
        const response = await fetch(`${origin}/convex-http/api/auth/convex/jwks`);
        assert.equal(
          response.status,
          200,
          'Public signing keys must not share the guest-creation throttle.',
        );
        await response.arrayBuffer();
      }
      await cli(['env', 'set', 'GAUTE_AUTH_RATE_LIMIT', '0', '--env-file', envFile]);
      console.log(
        'PASS: guest creation remains limited, signed-in sync has a separate token limit, and public signing keys remain available.',
      );
    }
  }
  if (
    process.argv.includes('--browser') ||
    process.argv.includes('--native') ||
    applicationPreview
  ) {
    const native = process.argv.includes('--native');
    const holdMinutes = Number(
      process.env.GAUTE_PROOF_HOLD_MINUTES ?? (native || applicationPreview ? 30 : 10),
    );
    assert.ok(
      Number.isInteger(holdMinutes) && holdMinutes >= 1 && holdMinutes <= 120,
      'Use an isolated proof window of 1–120 minutes.',
    );
    const expiresAt = Date.now() + holdMinutes * 60_000;
    const runtimeFile = path.join(root, 'output/native-auth/runtime.json');
    if (applicationPreview) {
      await cli(['env', 'set', 'GAUTE_GOOGLE_CALENDAR_CLIENT_SECRET', '', '--env-file', envFile]);
      writeFileSync(
        path.join(root, 'output/application-preview.json'),
        JSON.stringify({ origin: webOrigin, backendOrigin: origin, runId: name, expiresAt }),
        { mode: 0o600 },
      );
      console.log(
        `APPLICATION PREVIEW: ${webOrigin} (actual application backend; local synthetic data)`,
      );
    }
    if (native) {
      mkdirSync(path.dirname(runtimeFile), { recursive: true });
      writeFileSync(runtimeFile, JSON.stringify({ origin, runId: name }), { mode: 0o600 });
    }
    console.log(
      `${native ? 'NATIVE' : 'BROWSER'} PROOF: ${origin} (disposable, automatic cleanup within ${holdMinutes} minutes)`,
    );
    await new Promise((resolve) => {
      const timeout = setTimeout(resolve, holdMinutes * 60_000);
      abort.signal.addEventListener(
        'abort',
        () => {
          clearTimeout(timeout);
          resolve();
        },
        { once: true },
      );
    });
    if (native) rmSync(runtimeFile, { force: true });
    if (applicationPreview)
      rmSync(path.join(root, 'output/application-preview.json'), { force: true });
  }
} catch (error) {
  failed = true;
  throw error;
} finally {
  try {
    // The backend redacts errors to clients; keep its own error lines for diagnosis.
    if (started && failed) {
      const logs = spawnSync('docker', ['logs', name], {
        encoding: 'utf8',
        maxBuffer: 64 * 1024 * 1024,
      });
      const lines = `${logs.stdout}${logs.stderr}`
        .split('\n')
        .filter((line) => /ERROR|Uncaught|timed out/i.test(line))
        .slice(-200);
      mkdirSync(path.join(root, 'output'), { recursive: true });
      writeFileSync(path.join(root, 'output/social-auth-backend-errors.log'), lines.join('\n'));
      console.error('Backend error lines saved to output/social-auth-backend-errors.log');
    }
    if (started) command('docker', ['rm', '--force', '--volumes', name], { timeout: 15_000 });
  } finally {
    await calendarProvider?.close();
    for (const tunnel of tunnels) tunnel.destroy();
    if (browserProxy.listening) await new Promise((resolve) => browserProxy.close(resolve));
    await new Promise((resolve) => proxy.close(resolve));
    rmSync(working, { recursive: true, force: true });
    process.removeListener('SIGINT', interrupt);
    process.removeListener('SIGTERM', interrupt);
  }
}
