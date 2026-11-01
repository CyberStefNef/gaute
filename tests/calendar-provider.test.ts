import assert from 'node:assert/strict';
import test from 'node:test';
import { randomBytes } from 'node:crypto';
import { OAuth2Client } from 'google-auth-library';
import {
  CalendarFailure,
  calendarProjection,
  nextDate,
  synchronizeCalendarEntry,
  type ManagedCalendarEntry,
} from '../server/calendar/model';
import {
  googleCalendarProvider,
  authenticatedGoogleCalendar,
  type GoogleCalendarRequest,
} from '../server/calendar/google';
import { openCalendarCredential, sealCalendarCredential } from '../server/calendar/credentials';

const event: ManagedCalendarEntry = {
  uid: '1234567890abcdef1234567890abcdef',
  revision: 1,
  projection: {
    title: 'Friday\nPlan, with punctuation',
    location: 'Venue',
    url: 'https://gaute.beer/event/friday',
    when: { kind: 'date', date: '2026-12-31', timeZone: 'Europe/Oslo' },
  },
};
test('Google token events are persisted before calendar work, including rotations hidden by returned credentials', async (context) => {
  const savedId = process.env.GAUTE_GOOGLE_CALENDAR_CLIENT_ID,
    savedSecret = process.env.GAUTE_GOOGLE_CALENDAR_CLIENT_SECRET;
  process.env.GAUTE_GOOGLE_CALENDAR_CLIENT_ID = 'synthetic-client';
  process.env.GAUTE_GOOGLE_CALENDAR_CLIENT_SECRET = 'synthetic-secret';
  context.after(() => {
    if (savedId === undefined) delete process.env.GAUTE_GOOGLE_CALENDAR_CLIENT_ID;
    else process.env.GAUTE_GOOGLE_CALENDAR_CLIENT_ID = savedId;
    if (savedSecret === undefined) delete process.env.GAUTE_GOOGLE_CALENDAR_CLIENT_SECRET;
    else process.env.GAUTE_GOOGLE_CALENDAR_CLIENT_SECRET = savedSecret;
  });
  context.mock.method(
    OAuth2Client.prototype,
    'refreshAccessToken',
    async function (this: OAuth2Client) {
      this.emit('tokens', {
        refresh_token: 'rotated-test-token',
        access_token: 'synthetic-access',
      });
      return { credentials: { refresh_token: 'old-test-token', access_token: 'synthetic-access' } };
    },
  );
  const persisted: string[] = [];
  await authenticatedGoogleCalendar({
    calendarId: 'dedicated',
    refreshToken: 'old-test-token',
    persistRefreshToken: async (token) => {
      persisted.push(token);
    },
  });
  assert.deepEqual(persisted, ['rotated-test-token']);
  await assert.rejects(
    authenticatedGoogleCalendar({
      calendarId: 'dedicated',
      refreshToken: 'old-test-token',
      persistRefreshToken: async () => {
        throw Error('Synthetic persistence failure');
      },
    }),
    (error) => error instanceof CalendarFailure && error.kind === 'retry',
  );
});
test('calendar projections contain only allowed fields and preserve civil dates and exact instants', () => {
  const input = {
    ...event.projection,
    attendees: ['private friend'],
    capability: 'secret',
    ghost: true,
  };
  assert.deepEqual(calendarProjection(input), event.projection);
  assert.equal(nextDate('2026-12-31'), '2027-01-01');
  assert.equal(nextDate('2028-02-29'), '2028-03-01');
  for (const date of ['2026-02-29', '2026-04-31', '0000-01-01', '9999-12-31'])
    assert.throws(() => nextDate(date));
  for (const url of [
    'https://evil.example/event/friday',
    'https://gaute.beer/event/friday?invite=secret',
    'https://gaute.beer/event/friday#token',
    'https://gaute.beer/join/capability',
  ])
    assert.throws(() => calendarProjection({ ...input, url }));
  assert.throws(() =>
    calendarProjection({ ...input, when: { ...input.when, timeZone: 'invalid' } }),
  );
  assert.throws(() =>
    calendarProjection({ ...input, when: { kind: 'time', start: 100, end: 99, timeZone: 'UTC' } }),
  );
  const start = Date.parse('2026-10-25T00:30Z'),
    end = Date.parse('2026-10-25T01:30Z');
  assert.deepEqual(
    calendarProjection({ ...input, when: { kind: 'time', start, end, timeZone: 'Europe/Oslo' } })
      .when,
    { kind: 'time', start, end, timeZone: 'Europe/Oslo' },
  );
});

test('Google adapter uses stable IDs, exclusive all-day ends and conditional writes without attendees', async () => {
  const calls: Parameters<GoogleCalendarRequest>[0][] = [];
  let stored: Record<string, unknown> | undefined;
  const request: GoogleCalendarRequest = async (input) => {
    calls.push(input);
    if (input.method === 'GET')
      return stored ? { status: 200, data: { ...stored, etag: '"v1"' } } : { status: 404 };
    if (input.method === 'DELETE') {
      stored = undefined;
      return { status: 204 };
    }
    stored = { ...(input.data as Record<string, unknown>), id: event.uid };
    return { status: input.method === 'POST' ? 201 : 200, data: stored };
  };
  const provider = googleCalendarProvider('created/calendar@example', request);
  await synchronizeCalendarEntry(provider, event.uid, event, async () => true);
  assert.equal(calls[1].method, 'POST');
  assert.ok(calls[1].url.includes('created%2Fcalendar%40example'));
  assert.ok(calls[1].url.endsWith('?sendUpdates=none'));
  assert.deepEqual(stored?.start, { date: '2026-12-31', timeZone: 'Europe/Oslo' });
  assert.deepEqual(stored?.end, { date: '2027-01-01', timeZone: 'Europe/Oslo' });
  assert.deepEqual(stored?.attendees, []);
  assert.equal(stored?.description, `Time to be decided\n${event.projection.url}`);
  // Google can omit the timezone on an all-day response. The managed metadata
  // preserves it, so the next reconciliation must not rewrite the same event.
  stored!.start = { date: '2026-12-31' };
  stored!.end = { date: '2027-01-01' };
  await synchronizeCalendarEntry(provider, event.uid, event, async () => true);
  assert.equal(calls.filter((call) => call.method === 'POST' || call.method === 'PUT').length, 1);
  const updated = {
    ...event,
    revision: 2,
    projection: {
      ...event.projection,
      when: {
        kind: 'time' as const,
        start: Date.parse('2027-01-01T00:30Z'),
        end: Date.parse('2027-01-01T01:30Z'),
        timeZone: 'Europe/Oslo',
      },
    },
  };
  await synchronizeCalendarEntry(provider, event.uid, updated, async () => true);
  assert.equal(calls.at(-1)?.method, 'PUT');
  assert.equal(calls.at(-1)?.headers?.['If-Match'], '"v1"');
  assert.deepEqual(stored?.start, {
    dateTime: '2027-01-01T00:30:00.000Z',
    timeZone: 'Europe/Oslo',
  });
  await synchronizeCalendarEntry(provider, event.uid, null, async () => true);
  assert.equal(calls.at(-1)?.method, 'DELETE');
  assert.equal(calls.at(-1)?.headers?.['If-Match'], '"v1"');
  assert.equal(stored, undefined);
});

test('Google errors distinguish revoked access, throttling and permanent conflicts', async () => {
  for (const [status, reason, kind] of [
    [401, '', 'reconnect'],
    [403, 'forbidden', 'reconnect'],
    [403, 'userRateLimitExceeded', 'retry'],
    [429, '', 'retry'],
    [503, '', 'retry'],
    [400, 'invalid', 'conflict'],
  ] as const) {
    const provider = googleCalendarProvider('dedicated', async () => ({
      status,
      data: { error: { errors: [{ reason }] } },
      retryAfter: '90',
    }));
    await assert.rejects(
      provider.read(event.uid),
      (error: unknown) => error instanceof CalendarFailure && error.kind === kind,
    );
  }
  const conflict = googleCalendarProvider('dedicated', async () => ({ status: 412 }));
  await assert.rejects(
    conflict.write(event, { version: '"old"', owned: true, entry: event, deleted: false }),
    (error: unknown) => error instanceof CalendarFailure && error.kind === 'retry',
  );
  assert.throws(() => googleCalendarProvider('primary', async () => ({ status: 200 })));
});

test('common reconciliation rechecks consent and never overwrites unrelated entries or revives cancelled IDs', async () => {
  const calls: string[] = [];
  const provider = googleCalendarProvider('dedicated', async (input) => {
    calls.push(input.method);
    return {
      status: 200,
      data: { id: event.uid, etag: '"foreign"', summary: 'Unrelated appointment' },
    };
  });
  await assert.rejects(
    synchronizeCalendarEntry(provider, event.uid, null, async () => true),
    (error: unknown) => error instanceof CalendarFailure && error.kind === 'conflict',
  );
  assert.deepEqual(calls, ['GET']);
  const cancelled = googleCalendarProvider('dedicated', async () => ({
    status: 200,
    data: { id: event.uid, status: 'cancelled' },
  }));
  await synchronizeCalendarEntry(cancelled, event.uid, null, async () => true);
  await assert.rejects(
    synchronizeCalendarEntry(cancelled, event.uid, event, async () => true),
    (error) => error instanceof CalendarFailure && error.kind === 'recreate',
  );
  const empty = googleCalendarProvider('dedicated', async (input) => {
    assert.equal(input.method, 'GET');
    return { status: 404 };
  });
  assert.equal(await synchronizeCalendarEntry(empty, event.uid, event, async () => false), 'stale');
});

test('calendar credentials are authenticated, owner/destination bound and support key rotation', () => {
  const saved = process.env.GAUTE_CALENDAR_TOKEN_KEYS;
  try {
    const oldKey = randomBytes(32).toString('base64'),
      newKey = randomBytes(32).toString('base64');
    process.env.GAUTE_CALENDAR_TOKEN_KEYS = JSON.stringify({
      active: 'old',
      keys: { old: oldKey },
    });
    const token = 'synthetic-refresh-secret',
      binding = 'google:owner:dedicated';
    const sealed = sealCalendarCredential(token, binding);
    assert.ok(!sealed.includes(token));
    assert.notEqual(sealed, sealCalendarCredential(token, binding));
    assert.equal(openCalendarCredential(sealed, binding), token);
    assert.throws(() => openCalendarCredential(sealed, 'google:someone-else:dedicated'));
    const parts = sealed.split('.');
    parts[3] = (parts[3][0] === 'A' ? 'B' : 'A') + parts[3].slice(1);
    assert.throws(() => openCalendarCredential(parts.join('.'), binding));
    process.env.GAUTE_CALENDAR_TOKEN_KEYS = JSON.stringify({
      active: 'new',
      keys: { old: oldKey, new: newKey },
    });
    assert.equal(openCalendarCredential(sealed, binding), token);
    assert.ok(sealCalendarCredential(token, binding).startsWith('new.'));
    process.env.GAUTE_CALENDAR_TOKEN_KEYS = JSON.stringify({
      active: 'new',
      keys: { new: newKey },
    });
    assert.throws(
      () => openCalendarCredential(sealed, binding),
      (error) => error instanceof Error && !error.message.includes(token),
    );
  } finally {
    if (saved === undefined) delete process.env.GAUTE_CALENDAR_TOKEN_KEYS;
    else process.env.GAUTE_CALENDAR_TOKEN_KEYS = saved;
  }
});
