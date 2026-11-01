import { test, type TestContext } from 'node:test';
import assert from 'node:assert/strict';
import {
  AnalyticsSession,
  analyticsScreen,
  cloudAnalyticsConfigured,
  currentConsent,
  sanitizeAnalyticsEvent,
  CONSENT_MAX_AGE,
  NOTICE_VERSION,
  type AnalyticsClient,
  type Consent,
} from '../src/lib/analytics-policy';
import { recordFeature, subscribeFeatures } from '../src/lib/analytics-events';
import { createAnalyticsClient as createWebAnalyticsClient } from '../src/lib/analytics-client.web';

const grant = (): Consent => ({
  version: NOTICE_VERSION,
  choice: 'accepted',
  updatedAt: Date.now(),
});

test('anonymous cloud configuration requires a project key and enable flag, with no operator name', () => {
  assert.equal(cloudAnalyticsConfigured('phc_publickey', 'true'), true);
  assert.equal(cloudAnalyticsConfigured('', 'true'), false);
  assert.equal(cloudAnalyticsConfigured('phc_publickey', 'false'), false);
});

test('cookieless web events carry the server hash marker without native IDs or a placeholder IP', () => {
  const event = sanitizeAnalyticsEvent(
    {
      event: '$screen',
      properties: {
        $screen_name: 'join',
        distinct_id: 'device',
        $session_id: 'session',
        $device_id: 'device',
        $ip: '1.2.3.4',
        $current_url: 'https://gaute.beer/join#secret',
        token: 'project',
      },
    },
    true,
    true,
  )!;
  assert.deepEqual(event.properties, {
    $screen_name: 'join',
    $process_person_profile: false,
    $geoip_disable: true,
    consent_version: NOTICE_VERSION,
    token: 'project',
    distinct_id: '$posthog_cookieless',
    $cookieless_mode: true,
    $host: 'gaute.beer',
  });
});

test('feature events contain no arbitrary properties and forwarding can be unsubscribed', () => {
  const clean = sanitizeAnalyticsEvent(
    {
      event: 'route_failed',
      properties: { error: 'Private address', name: 'private', latitude: 59 },
    },
    true,
  )!;
  assert.deepEqual(clean.properties, {
    $process_person_profile: false,
    $geoip_disable: true,
    consent_version: NOTICE_VERSION,
    $ip: '0.0.0.0',
  });
  const events: string[] = [];
  const unsubscribeFailure = subscribeFeatures(() => {
    throw new Error('SDK unavailable');
  });
  const unsubscribe = subscribeFeatures((event) => events.push(event));
  recordFeature('beer_added');
  recordFeature('private note');
  unsubscribe();
  unsubscribeFailure();
  recordFeature('route_started');
  assert.deepEqual(events, ['beer_added']);
});

test('consent fails closed for missing, stale, malformed and future records', () => {
  const now = Date.now();
  for (const record of [
    null,
    {},
    true,
    { ...grant(), version: NOTICE_VERSION - 1 },
    { ...grant(), choice: 'yes' },
    { ...grant(), updatedAt: NaN },
    { ...grant(), updatedAt: now + 1 },
    { ...grant(), updatedAt: now - CONSENT_MAX_AGE },
  ])
    assert.equal(currentConsent(record, now), null);
  assert.equal(
    currentConsent({ ...grant(), choice: 'declined', updatedAt: now }, now)?.choice,
    'declined',
  );
});

test('screen names never contain capabilities, concrete IDs, queries or fragments', () => {
  assert.equal(analyticsScreen('/join?invite=secret#view=private'), 'join');
  assert.equal(analyticsScreen('/venue/private-id?location=59,10'), 'venue');
  assert.equal(analyticsScreen('/'), 'home');
  for (const path of [
    '/explore?venue=secret-id',
    '/prices?query=private',
    '/tonight?section=ratings',
  ])
    assert.equal(analyticsScreen(path), 'home');
  for (const path of ['/unknown', '/join/secret', '/venue/id/secret', '/account/secret'])
    assert.equal(analyticsScreen(path), null);
});

test('event allowlist strips PII and SDK context and forbids automatic events', () => {
  const event = {
    event: '$screen',
    properties: {
      $screen_name: 'join',
      distinct_id: 'random',
      token: 'project',
      $session_id: 'session',
      $current_url: 'https://gaute.beer/join#view=secret',
      $device_id: 'device',
      $set: { email: 'private@example.com' },
      latitude: 59,
      note: 'private',
      $ip: '1.2.3.4',
    },
    $set: { name: 'private' },
  };
  const result = sanitizeAnalyticsEvent(event, true)!;
  assert.deepEqual(result.properties, {
    $screen_name: 'join',
    distinct_id: 'random',
    token: 'project',
    $session_id: 'session',
    $process_person_profile: false,
    $geoip_disable: true,
    $ip: '0.0.0.0',
    consent_version: NOTICE_VERSION,
  });
  assert.equal('$set' in result, false);
  assert.equal(sanitizeAnalyticsEvent(event, false), null);
  assert.equal(sanitizeAnalyticsEvent({ ...event, event: '$autocapture' }, true), null);
  assert.equal(
    sanitizeAnalyticsEvent({ ...event, properties: { $screen_name: '/join#secret' } }, true),
    null,
  );
});

test('no SDK is initialized before consent or for declined consent', async () => {
  let initializations = 0;
  const session = new AnalyticsSession(async () => {
    initializations++;
    return { screen() {}, stop() {} };
  });
  session.screen('/');
  await session.start({ ...grant(), choice: 'declined' });
  assert.equal(initializations, 0);
});

test('withdrawal during SDK loading invalidates the old grant even after reacceptance', async () => {
  const pending: { allowed: () => boolean; resolve: (client: AnalyticsClient) => void }[] = [];
  const session = new AnalyticsSession(
    (allowed) => new Promise((resolve) => pending.push({ allowed, resolve })),
  );
  const first = session.start(grant());
  session.stop();
  const second = session.start(grant());
  const captured: string[] = [];
  let stopped = 0;
  const client = {
    screen: (name: string) => captured.push(name),
    stop: () => {
      stopped++;
    },
  };
  assert.equal(pending[0].allowed(), false);
  pending[0].resolve(client);
  await first;
  assert.equal(stopped, 1);
  session.screen('/join#secret');
  assert.deepEqual(captured, []);
  pending[1].resolve(client);
  await second;
  session.screen('/venue/private');
  session.stop();
  session.screen('/');
  assert.deepEqual(captured, ['venue']);
  assert.equal(pending[1].allowed(), false);
  assert.equal(stopped, 2);
});

function webAnalyticsFlag(t: TestContext, value: string) {
  const previous = process.env.EXPO_PUBLIC_POSTHOG_ENABLED;
  process.env.EXPO_PUBLIC_POSTHOG_ENABLED = value;
  t.after(() => {
    if (previous === undefined) delete process.env.EXPO_PUBLIC_POSTHOG_ENABLED;
    else process.env.EXPO_PUBLIC_POSTHOG_ENABLED = previous;
  });
}

test('web analytics sends only explicit cookieless events during a live consent grant', async (t) => {
  webAnalyticsFlag(t, 'true');
  const requests: { url: unknown; options: RequestInit }[] = [];
  t.mock.method(globalThis, 'fetch', async (url: unknown, options: RequestInit) => {
    requests.push({ url, options });
    return Response.json({ status: 1 });
  });
  let allowed = false;
  const client = await createWebAnalyticsClient('phc_test', () => allowed);
  assert.equal(requests.length, 0);
  client.screen('home');
  client.feature!('beer_added');
  assert.equal(requests.length, 0);
  allowed = true;
  client.screen('/join#private');
  assert.equal(requests.length, 0);
  client.screen('join');
  client.feature!('beer_added');
  assert.equal(requests.length, 2);
  for (const [index, request] of requests.entries()) {
    assert.equal(request.url, 'https://eu.i.posthog.com/batch/');
    assert.equal(request.options.method, 'POST');
    assert.equal(request.options.credentials, 'omit');
    assert.equal(request.options.referrerPolicy, 'no-referrer');
    const payload = JSON.parse(String(request.options.body));
    assert.equal(payload.api_key, 'phc_test');
    assert.equal(payload.batch.length, 1);
    assert.deepEqual(payload.batch[0].properties, {
      $process_person_profile: false,
      $geoip_disable: true,
      consent_version: NOTICE_VERSION,
      ...(index === 0 ? { $screen_name: 'join' } : {}),
      distinct_id: '$posthog_cookieless',
      $cookieless_mode: true,
      $host: 'gaute.beer',
    });
    assert.equal(payload.batch[0].event, index === 0 ? '$screen' : 'beer_added');
    assert.ok(Number.isFinite(Date.parse(payload.batch[0].timestamp)));
  }
  allowed = false;
  client.screen('home');
  assert.equal(requests.length, 2);
  client.stop();
});

test('web analytics withdrawal aborts pending requests permanently and never retries failures', async (t) => {
  webAnalyticsFlag(t, 'true');
  let requests = 0;
  let signal: AbortSignal | undefined;
  t.mock.method(globalThis, 'fetch', async (_url: unknown, options: RequestInit) => {
    requests++;
    signal = options.signal!;
    return new Promise<Response>((_resolve, reject) => {
      signal!.addEventListener('abort', () => reject(new Error('aborted')), { once: true });
    });
  });
  const client = await createWebAnalyticsClient('phc_test', () => true);
  client.screen('home');
  assert.equal(requests, 1);
  assert.equal(signal?.aborted, false);
  client.stop();
  assert.equal(signal?.aborted, true);
  client.screen('home');
  client.feature!('beer_added');
  await new Promise<void>((resolve) => setImmediate(resolve));
  assert.equal(requests, 1);
});

test('disabled web analytics cannot send even with an accepted consent grant', async (t) => {
  webAnalyticsFlag(t, 'false');
  let requests = 0;
  t.mock.method(globalThis, 'fetch', async () => {
    requests++;
    return Response.json({ status: 1 });
  });
  const client = await createWebAnalyticsClient('phc_test', () => true);
  client.screen('home');
  client.feature!('beer_added');
  assert.equal(requests, 0);
  client.stop();
});
