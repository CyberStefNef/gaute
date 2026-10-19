import test from 'node:test';
import assert from 'node:assert/strict';
import { createGroupBackend } from '../src/lib/group-client';

test('group creation sends only supported arguments through the official HTTP client', async () => {
  let payload: any;
  const backend = createGroupBackend('https://gaute.test', (async (_url, init) => {
    payload = JSON.parse(String(init?.body));
    return Response.json({ status: 'success', value: { token: 'created' } });
  }) as typeof fetch);
  assert.deepEqual(
    await backend.request('create', undefined, { name: 'Gaute', installationId: 'device' }),
    { token: 'created' },
  );
  assert.equal(payload.path, 'groups:create');
  assert.deepEqual(payload.args, [{ name: 'Gaute' }]);
  backend.close();
});
test('failed online-only actions reject without a queued mutation that could replay after reconnect', async () => {
  let requests = 0;
  const backend = createGroupBackend('https://gaute.test', (async () => {
    requests++;
    throw new TypeError('offline');
  }) as typeof fetch);
  await assert.rejects(
    backend.request('paymentRounds', { token: 'invite' }, { action: 'paid' }),
    /Connection unavailable/,
  );
  assert.equal(requests, 1);
  backend.close();
});
test('backgrounding cancels active HTTP requests and leaves durable replay to the outbox', async () => {
  let signal: AbortSignal | undefined;
  const backend = createGroupBackend('https://gaute.test', (async (_url, init) => {
    signal = init?.signal as AbortSignal;
    return new Promise<Response>((_, reject) =>
      signal!.addEventListener('abort', () => reject(new Error('aborted')), { once: true }),
    );
  }) as typeof fetch);
  const request = backend.request('apply', { token: 'invite' }, []);
  for (let i = 0; i < 20 && !signal; i++) await Promise.resolve();
  assert.ok(signal);
  backend.close();
  await assert.rejects(request, /Connection unavailable/);
  assert.equal(signal.aborted, true);
});
