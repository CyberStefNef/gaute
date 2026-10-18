import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  nativeQueueLink,
  nativeSystemPath,
  queueJoinTarget,
  joinParameters,
} from '../src/lib/app-links';
import { SHARED_BASE_URL } from '../src/lib/shared-protocol';
const token = 'e'.repeat(43),
  other = 'f'.repeat(43),
  view = 'view.' + 'b'.repeat(64) + '.' + 'v'.repeat(43);
test('native handoff carries one capability and saved route without nested HTTPS URLs', () => {
  const invite = SHARED_BASE_URL + '/join#session=' + token + '&route=walk-123';
  const url = new URL(nativeQueueLink(invite));
  assert.equal(url.protocol, 'gaute:');
  assert.equal(url.pathname, '/join');
  assert.deepEqual([...url.searchParams.keys()], ['session', 'route']);
  assert.equal(url.toString().includes('https'), false);
  assert.deepEqual(
    queueJoinTarget(Object.fromEntries(url.searchParams)),
    queueJoinTarget({ invite }),
  );
});

test('fresh warm route parameters take priority over the preceding raw Android URL', () => {
  const stale = SHARED_BASE_URL + '/join#session=' + token;
  const next = queueJoinTarget({ view }, '', stale);
  assert.equal(next.token, view);
  assert.equal(next.viewer, true);
  assert.equal(queueJoinTarget({ session: other }, '', stale).token, other);
  assert.throws(() => queueJoinTarget({ view: 'invalid' }, '', stale));
});

test('system intents preserve complete invitations before Router parses fragments', () => {
  for (const invite of [
    SHARED_BASE_URL + '/join#session=' + token,
    SHARED_BASE_URL + '/join#view=' + view + '&route=walk',
  ]) {
    for (const incoming of [invite, nativeQueueLink(invite)]) {
      const routed = new URL(nativeSystemPath(incoming), 'gaute:///');
      assert.equal(routed.hash, '');
      assert.deepEqual(
        queueJoinTarget(Object.fromEntries(routed.searchParams)),
        queueJoinTarget({ invite }),
      );
    }
  }
  assert.equal(nativeSystemPath(SHARED_BASE_URL + '/join#view=invalid&session=' + token), '/join');
  assert.equal(nativeSystemPath(SHARED_BASE_URL + '/route'), SHARED_BASE_URL + '/route');
});
test('warm route parameters replace the preceding invitation and view links never gain edit fallback', () => {
  const first = queueJoinTarget({ session: token });
  const next = queueJoinTarget({ session: other });
  assert.notEqual(first.token, next.token);
  const url = new URL(nativeQueueLink(SHARED_BASE_URL + '/join#view=' + view + '&route=saved'));
  assert.equal(url.searchParams.has('session'), false);
  const target = queueJoinTarget(Object.fromEntries(url.searchParams));
  assert.equal(target.viewer, true);
  assert.equal(target.token, view);
  assert.equal(target.route, 'saved');
});
test('web and Android fragments preserve viewer role and saved route', () => {
  for (const params of [{}, { '#': 'view=' + view + '&route=one' }]) {
    const target = queueJoinTarget(params, '#view=' + view + '&route=one');
    assert.equal(target.viewer, true);
    assert.equal(target.route, 'one');
  }
  assert.equal(joinParameters({ session: token }, '#view=' + view).view, view);
});
test('current invite links discard identity secrets', () => {
  const link = nativeQueueLink(
    SHARED_BASE_URL +
      '/join?adminToken=private#session=' +
      token +
      '&memberToken=private&route=saved',
  );
  const url = new URL(link),
    target = queueJoinTarget(Object.fromEntries(url.searchParams));
  assert.equal(target.baseUrl, SHARED_BASE_URL);
  assert.equal(target.route, 'saved');
  assert.ok(!link.includes('private'));
});
test('untrusted origins, malformed view capabilities and unsafe routes cannot open queue targets', () => {
  for (const invite of [
    'https://example.com/join#session=' + token,
    SHARED_BASE_URL + '/join#view=' + token,
    SHARED_BASE_URL + '/join#session=' + token + '&route=../../x',
  ])
    assert.throws(() => nativeQueueLink(invite));
  assert.throws(() =>
    queueJoinTarget({ invite: SHARED_BASE_URL + '/join#session=' + token, route: '../bad' }),
  );
});

test('raw cold and warm HTTPS intents retain fragments even without Router hash parameters', () => {
  const cold = queueJoinTarget({}, '', SHARED_BASE_URL + '/join#session=' + token + '&route=cold');
  assert.equal(cold.baseUrl, SHARED_BASE_URL);
  assert.equal(cold.token, token);
  assert.equal(cold.route, 'cold');
  const warm = queueJoinTarget({}, '', SHARED_BASE_URL + '/join#view=' + view + '&route=warm');
  assert.equal(warm.viewer, true);
  assert.equal(warm.token, view);
  assert.equal(warm.route, 'warm');
  assert.throws(() => queueJoinTarget({}, '', 'https://evil.example/join#session=' + token));
});

test('retired domains and native schemes cannot open queue links', () => {
  for (const base of [
    'https://gautesbeercorner.stef-mue02.chatgpt.site',
    'https://stef-laptop.tail2c84a9.ts.net:10000',
    'https://example.convex.site',
    'gautesbeercorner://',
  ]) {
    assert.throws(() => nativeQueueLink(base + '/join#session=' + token));
  }
});
