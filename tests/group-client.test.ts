import test from 'node:test';
import assert from 'node:assert/strict';
import { createGroupBackend, GroupRequestError } from '../src/lib/group-client';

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

test('prepared creation preserves its durable credentials through the HTTP API', async () => {
  const requests: any[] = [];
  const preparation = { token: 'group', memberToken: 'member', adminToken: 'admin' };
  const backend = createGroupBackend('https://gaute.test', (async (_url, init) => {
    const body = JSON.parse(String(init?.body));
    requests.push(body);
    return Response.json({ status: 'success', value: preparation });
  }) as typeof fetch);
  assert.deepEqual(await backend.request('prepareCreate'), preparation);
  await backend.request('create', undefined, {
    name: 'Host',
    preparation,
    installationId: 'ignored',
  });
  assert.equal(requests[0].path, 'groups:prepareCreate');
  assert.deepEqual(requests[0].args, [{}]);
  assert.deepEqual(requests[1].args, [{ name: 'Host', preparation }]);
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
test('deletion and report responses do not query a deleted identity or discard the report reference', async () => {
  const paths: string[] = [];
  const backend = createGroupBackend('https://gaute.test', (async (_url, init) => {
    const body = JSON.parse(String(init?.body));
    paths.push(body.path);
    return Response.json({
      status: 'success',
      value:
        body.path === 'groups:deleteMembership' ? { deleted: true } : { reportId: 'reference' },
    });
  }) as typeof fetch);
  assert.deepEqual(
    await backend.request('deleteMembership', { token: 'invite', memberToken: 'identity' }),
    { deleted: true },
  );
  assert.deepEqual(
    await backend.request(
      'safety',
      { token: 'invite' },
      { action: 'report', target: 'group', targetId: '', reason: 'other' },
    ),
    { reportId: 'reference' },
  );
  assert.deepEqual(paths, ['groups:deleteMembership', 'groups:safety']);
  backend.close();
});

test('domain rejections remain permanent while throttling and server failures allow durable retry', async () => {
  for (const [status, retryable] of [
    [400, false],
    [403, false],
    [429, true],
    [503, true],
  ] as const) {
    const backend = createGroupBackend('https://gaute.test', (async () =>
      Response.json({
        status: 'error',
        errorMessage: 'Rejected',
        errorData: { status, message: 'Actionable domain error' },
      })) as typeof fetch);
    await assert.rejects(
      backend.request('apply', { token: 'invite' }, []),
      (error) =>
        error instanceof GroupRequestError &&
        error.retryable === retryable &&
        error.message === 'Actionable domain error',
    );
    backend.close();
  }
});

test('operation rejections preserve their status and specific operation IDs for selective recovery', async () => {
  const backend = createGroupBackend('https://gaute.test', (async () =>
    Response.json({
      status: 'error',
      errorMessage: 'Rejected',
      errorData: { status: 400, message: 'Queue full', rejectedOperationIds: ['invalid-add'] },
    })) as typeof fetch);
  await assert.rejects(
    backend.request('apply', { token: 'invite' }, []),
    (error) =>
      error instanceof GroupRequestError &&
      error.status === 400 &&
      !error.retryable &&
      error.rejectedOperationIds.join() === 'invalid-add',
  );
  backend.close();
});

test('join preparation sends only group credentials and preserves its response without a snapshot query', async () => {
  const requests: any[] = [];
  const backend = createGroupBackend('https://gaute.test', (async (_url, init) => {
    requests.push(JSON.parse(String(init?.body)));
    return Response.json({ status: 'success', value: { joinToken: 'join.prepared' } });
  }) as typeof fetch);
  assert.deepEqual(await backend.request('prepareJoin', { token: 'invite' }), {
    joinToken: 'join.prepared',
  });
  assert.equal(requests.length, 1);
  assert.equal(requests[0].path, 'groups:prepareJoin');
  assert.deepEqual(requests[0].args, [{ token: 'invite' }]);
  backend.close();
});
