import { test } from 'node:test';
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
