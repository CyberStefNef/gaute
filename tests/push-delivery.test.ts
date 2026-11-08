import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { transformSync } from 'esbuild';
import { getFunctionName } from 'convex/server';
import { v } from 'convex/values';
import { internal } from '../convex/_generated/api';
import { groupPushText } from '../convex/pushText';

// Execute the production action, replacing only registration and external I/O.
// This proves adapter decisions, not Expo transport or device delivery.
const code = transformSync(readFileSync('convex/pushDelivery.ts', 'utf8'), {
  loader: 'ts',
  format: 'cjs',
}).code;
type Job = {
  token: string;
  groupKey: string;
  language: string;
  ticketId?: string;
  deliveryAttempt: string;
  event: {
    id: string;
    memberId: string;
    memberName: string;
    venueId: string;
    venueName: string;
    kind: string;
  };
};
const job: Job = {
  token: 'ExpoPushToken[adapter-test]',
  groupKey: 'group-public-id',
  language: 'en',
  deliveryAttempt: 'attempt-one',
  event: {
    id: 'event-one',
    memberId: 'sender-one',
    memberName: 'Ada',
    venueId: 'bar-one',
    venueName: 'The Bar',
    kind: 'check-in',
  },
};
const input = { id: 'delivery-one' };
const completion = { ...input, attempt: job.deliveryAttempt };
function adapter(
  options: {
    job?: Job | null;
    result?: unknown;
    requestError?: Error;
    finishError?: Error;
  } = {},
) {
  const sent: unknown[] = [],
    receipts: unknown[] = [],
    finished: unknown[] = [],
    events: string[] = [],
    agents: { options: unknown; closed: number }[] = [],
    sdkOptions: Record<string, unknown>[] = [];
  const selectedJob = options.job === undefined ? job : options.job;
  class Agent {
    entry: (typeof agents)[number];
    constructor(configuration: unknown) {
      this.entry = { options: configuration, closed: 0 };
      agents.push(this.entry);
    }
    async close() {
      events.push('close');
      this.entry.closed++;
    }
  }
  class Expo {
    constructor(configuration: Record<string, unknown>) {
      sdkOptions.push(configuration);
    }
    async sendPushNotificationsAsync(messages: unknown) {
      events.push('send');
      sent.push(messages);
      if (options.requestError) throw options.requestError;
      return options.result;
    }
    async getPushNotificationReceiptsAsync(ids: unknown) {
      events.push('receipt');
      receipts.push(ids);
      if (options.requestError) throw options.requestError;
      return options.result;
    }
  }
  const mocks: Record<string, unknown> = {
    'expo-server-sdk': { Expo },
    undici: { Agent },
    'convex/values': { v },
    './_generated/server': { internalAction: (definition: unknown) => definition },
    './_generated/api': { internal },
    './pushText': { groupPushText },
  };
  const module = {
    exports: {} as {
      deliver: { handler: (ctx: unknown, args: typeof input) => Promise<void> };
    },
  };
  new Function('require', 'module', 'exports', 'process', code)(
    (name: string) => {
      assert.ok(name in mocks, 'Unexpected adapter boundary: ' + name);
      return mocks[name];
    },
    module,
    module.exports,
    { env: { EXPO_ACCESS_TOKEN: 'adapter-test-access' } },
  );
  return {
    sent,
    receipts,
    finished,
    events,
    agents,
    sdkOptions,
    run: () =>
      module.exports.deliver.handler(
        {
          runMutation: async (reference: Parameters<typeof getFunctionName>[0], args: unknown) => {
            if (getFunctionName(reference) === 'push:claim') {
              assert.deepEqual(args, input);
              return selectedJob;
            }
            assert.equal(getFunctionName(reference), 'push:finish');
            events.push('finish');
            finished.push(args);
            if (options.finishError) throw options.finishError;
          },
        },
        input,
      ),
  };
}

test('push adapter sends the bounded public event and persists its accepted ticket before closing transport', async () => {
  const a = adapter({ result: [{ status: 'ok', id: 'accepted-ticket' }] });
  await a.run();
  assert.deepEqual(a.sent, [
    [
      {
        to: job.token,
        title: 'Group check-in',
        body: 'Ada checked in at The Bar.',
        data: { groupId: job.groupKey, notificationId: job.event.id },
        sound: 'default',
        channelId: 'group-activity',
        ttl: 3600,
      },
    ],
  ]);
  assert.deepEqual(a.finished, [{ ...completion, ticketId: 'accepted-ticket' }]);
  assert.deepEqual(a.receipts, []);
  assert.deepEqual(a.agents[0].options, {
    connectTimeout: 10000,
    headersTimeout: 10000,
    bodyTimeout: 10000,
  });
  assert.equal(a.sdkOptions[0].maxConcurrentRequests, 1);
  assert.equal(a.sdkOptions[0].accessToken, 'adapter-test-access');
  assert.equal((a.sdkOptions[0].httpAgent as { entry: unknown }).entry, a.agents[0]);
  assert.equal(a.agents[0].closed, 1);
  assert.deepEqual(a.events, ['send', 'finish', 'close']);
});

test('push adapter polls an existing receipt without sending another notification', async () => {
  const a = adapter({
    job: { ...job, ticketId: 'accepted-ticket' },
    result: { 'accepted-ticket': { status: 'ok' } },
  });
  await a.run();
  assert.deepEqual(a.sent, []);
  assert.deepEqual(a.receipts, [['accepted-ticket']]);
  assert.deepEqual(a.finished, [completion]);
  assert.equal(a.agents[0].closed, 1);
  assert.deepEqual(a.events, ['receipt', 'finish', 'close']);
});

test('push adapter localizes invitations and does not expose sender identity in notification data', async () => {
  const a = adapter({
    job: { ...job, language: 'nb', event: { ...job.event, kind: 'come-here' } },
    result: [{ status: 'ok', id: 'invitation-ticket' }],
  });
  await a.run();
  const [[notification]] = a.sent as Record<string, unknown>[][];
  assert.equal(notification.title, 'Bli med gruppen');
  assert.equal(notification.body, 'Ada inviterer deg til The Bar.');
  assert.equal(Object.hasOwn(notification.data as object, 'memberId'), false);
});

for (const receipt of [false, true]) {
  for (const error of [
    'DeviceNotRegistered',
    'MessageTooBig',
    'MismatchSenderId',
    'InvalidCredentials',
    'MessageRateExceeded',
    'UnknownProviderError',
  ]) {
    test(`push adapter ${receipt ? 'receipt' : 'send'} classifies ${error} and always closes transport`, async () => {
      const ticket = { status: 'error', details: { error } };
      const a = adapter({
        job: { ...job, ...(receipt ? { ticketId: 'accepted-ticket' } : {}) },
        result: receipt ? { 'accepted-ticket': ticket } : [ticket],
      });
      await a.run();
      assert.deepEqual(a.finished, [
        {
          ...completion,
          retry: ['MessageRateExceeded', 'UnknownProviderError'].includes(error),
          unregister: error === 'DeviceNotRegistered',
        },
      ]);
      assert.equal(a.sent.length, receipt ? 0 : 1);
      assert.equal(a.receipts.length, receipt ? 1 : 0);
      assert.equal(a.agents[0].closed, 1);
    });
  }
  test(`push adapter retries a missing ${receipt ? 'receipt' : 'send ticket'} without unregistering`, async () => {
    const a = adapter({
      job: { ...job, ...(receipt ? { ticketId: 'accepted-ticket' } : {}) },
      result: receipt ? {} : [],
    });
    await a.run();
    assert.deepEqual(a.finished, [{ ...completion, retry: true, unregister: false }]);
    assert.equal(a.agents[0].closed, 1);
  });
  test(`push adapter retries a thrown ${receipt ? 'receipt' : 'send'} request and releases transport`, async () => {
    const a = adapter({
      job: { ...job, ...(receipt ? { ticketId: 'accepted-ticket' } : {}) },
      requestError: Error('transport timeout'),
    });
    await a.run();
    assert.deepEqual(a.finished, [{ ...completion, retry: true }]);
    assert.equal(a.agents[0].closed, 1);
  });
}

test('push adapter skips an unclaimed job without constructing network clients', async () => {
  const a = adapter({ job: null });
  await a.run();
  assert.deepEqual(a.finished, []);
  assert.deepEqual(a.agents, []);
  assert.deepEqual(a.sdkOptions, []);
});

test('push adapter releases transport when persisting success and retry both fail', async () => {
  const a = adapter({
    result: [{ status: 'ok', id: 'accepted-ticket' }],
    finishError: Error('backend unavailable'),
  });
  await assert.rejects(a.run(), /backend unavailable/);
  assert.deepEqual(a.finished, [
    { ...completion, ticketId: 'accepted-ticket' },
    { ...completion, retry: true },
  ]);
  assert.equal(a.agents[0].closed, 1);
  assert.deepEqual(a.events, ['send', 'finish', 'finish', 'close']);
});
