import test from 'node:test';
import assert from 'node:assert/strict';
import { groupPushText, socialPushText } from '../convex/pushText';
import { readFileSync } from 'node:fs';
import { transformSync } from 'esbuild';
import { v } from 'convex/values';
import { makeFunctionReference } from 'convex/server';
const event = {
  title: 'Friday beers',
  state: 'confirmed' as const,
  place: 'The Bar',
  when: {
    kind: 'time' as const,
    start: Date.UTC(2026, 10, 8, 18),
    end: Date.UTC(2026, 10, 8, 22),
    timeZone: 'Europe/Oslo',
  },
};
test('every social event has useful bilingual copy with current event and place details', () => {
  for (const language of ['en', 'nb'])
    for (const kind of ['event-invite', 'event-update', 'event-reminder', 'event-response']) {
      const value = socialPushText({ kind, actor: 'Ada', event, response: 'in' }, language);
      assert.match(value.body, /Ada/);
      assert.match(value.body, /Friday beers/);
      assert.match(value.body, /19:00/);
      assert.match(value.body, /The Bar/);
      assert.doesNotMatch(value.body, /Open Gaute|Åpne Gaute/);
    }
  for (const [response, phrase] of [
    ['in', 'is coming to'],
    ['maybe', 'might join'],
    ['out', 'cannot make'],
  ] as const)
    assert.ok(
      socialPushText({ kind: 'event-response', actor: 'Ada', event, response }, 'en').body.includes(
        phrase,
      ),
    );
  const cancelled = socialPushText(
    { kind: 'event-update', actor: 'Ada', event: { ...event, state: 'cancelled' } },
    'en',
  );
  assert.equal(cancelled.title, 'Event cancelled');
  assert.match(cancelled.body, /Ada cancelled «Friday beers»/);
  assert.doesNotMatch(cancelled.body, /19:00|The Bar/);
});
test('friend acceptances, group invitations and check-ins name the actor and the shared venue', () => {
  assert.equal(
    socialPushText({ kind: 'friend-accepted', actor: 'Ada' }, 'en').body,
    'Ada accepted your friend invitation.',
  );
  assert.equal(
    socialPushText({ kind: 'check-in', actor: 'Ada', venue: 'The Bar' }, 'nb').body,
    'Ada sjekket inn på The Bar.',
  );
  assert.equal(
    groupPushText({ kind: 'come-here', memberName: 'Ada', venueName: 'The Bar' }, 'en', 'Friday')
      .body,
    'Ada invited you to join them at The Bar. · Friday',
  );
});
test('date-only events do not invent a time, and malformed legacy dates still deliver meaningful text', () => {
  const date = {
    ...event,
    when: { kind: 'date' as const, date: '2026-11-08', timeZone: 'Pacific/Auckland' },
  };
  const body = socialPushText({ kind: 'event-invite', actor: 'Ada', event: date }, 'en').body;
  assert.match(body, /8 Nov 2026/);
  assert.doesNotMatch(body, /00:00|12:00/);
  assert.match(
    socialPushText(
      {
        kind: 'event-reminder',
        actor: 'Ada',
        event: { ...date, when: { ...date.when, date: 'bad' } },
      },
      'en',
    ).body,
    /Friday beers/,
  );
});
test('display fields are bounded and strip controls, with payloads below Expo’s byte limit even for emoji', () => {
  const input = '😀'.repeat(1000) + '\n\u202e';
  const value = socialPushText(
    { kind: 'event-invite', actor: input, venue: input, event: { ...event, title: input } },
    'en',
  );
  assert.ok(
    Buffer.byteLength(
      JSON.stringify({
        to: 'ExpoPushToken[' + 'a'.repeat(200) + ']',
        ...value,
        data: { socialInbox: true },
      }),
    ) < 4096,
  );
  assert.doesNotMatch(value.body, /[\p{Cc}\p{Cf}]/u);
  assert.match(value.body, /…/);
  assert.doesNotMatch(
    socialPushText({ kind: 'event-invite', actor: 'Ada', event: { ...event, title: 'fuck' } }, 'en')
      .body,
    /fuck/,
  );
});
test('the social transport sends the authorized detailed preview and keeps navigation data free of private content', async () => {
  const preview = socialPushText({ kind: 'event-invite', actor: 'Ada', event }, 'en');
  let message: any;
  const code = transformSync(readFileSync('convex/socialPushDelivery.ts', 'utf8'), {
    loader: 'ts',
    format: 'cjs',
  }).code;
  const mocks: Record<string, unknown> = {
    'convex/values': { v },
    'convex/server': { makeFunctionReference },
    './_generated/server': { internalAction: (value: unknown) => value },
    undici: {
      Agent: class {
        async close() {}
      },
    },
    'expo-server-sdk': {
      Expo: class {
        async sendPushNotificationsAsync(messages: unknown[]) {
          message = messages[0];
          return [{ status: 'ok', id: 'receipt' }];
        }
      },
    },
  };
  const module = { exports: {} as any };
  new Function('require', 'module', 'exports', 'process', code)(
    (name: string) => {
      assert.ok(name in mocks, name);
      return mocks[name];
    },
    module,
    module.exports,
    { env: {} },
  );
  let calls = 0;
  await module.exports.deliver.handler(
    {
      runMutation: async () =>
        ++calls === 1
          ? {
              token: 'ExpoPushToken[synthetic]',
              notification: preview,
              expiresAt: Date.now() + 60000,
              attempt: 1,
              registrationRevision: 1,
            }
          : null,
    },
    { id: 'synthetic' },
  );
  assert.equal(message.title, preview.title);
  assert.equal(message.body, preview.body);
  assert.deepEqual(message.data, { socialInbox: true });
  assert.equal(calls, 2);
});
