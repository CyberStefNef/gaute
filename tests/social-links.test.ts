import test from 'node:test';
import assert from 'node:assert/strict';
import {
  socialInviteLink,
  socialInviteTarget,
  nativeSocialInvitePath,
  nativeSocialInviteLink,
} from '../src/lib/social-links';
import { nativeSystemPath } from '../src/lib/app-links';
import { analyticsScreen } from '../src/lib/analytics-policy';

test('friend and event invite capabilities stay in public URL fragments and use separate routes', () => {
  const id = 'j57testeventidentifier',
    token = crypto.randomUUID() + crypto.randomUUID();
  for (const kind of ['friend', 'event'] as const) {
    const url = new URL(socialInviteLink(kind, id, token));
    assert.equal(url.pathname, `/${kind}-invite`);
    assert.equal(url.search, '');
    assert.deepEqual(socialInviteTarget({}, url.hash), { id, token });
    assert.equal(analyticsScreen(url.pathname + url.hash), null);
    assert.equal(nativeSystemPath(url.href), `/${kind}-invite?claim=${id}.${token}`);
  }
});
test('native handoff normalizes warm and cold invitation links without accepting another service’s URL', () => {
  const id = 'j57testeventidentifier',
    token = crypto.randomUUID() + crypto.randomUUID();
  const link = socialInviteLink('friend', id, token);
  const path = nativeSystemPath(link);
  const params = Object.fromEntries(new URL(path, 'https://gaute.beer').searchParams);
  assert.deepEqual(socialInviteTarget(params), { id, token });
  assert.deepEqual(socialInviteTarget({}, '', link), { id, token });
  assert.equal(
    nativeSocialInvitePath(new URL(link.replace('gaute.beer', 'attacker.example'))),
    null,
  );
  assert.equal(
    nativeSocialInvitePath(new URL('https://gaute.beer/friend-invite#id=bad&token=bad')),
    '/friend-invite',
  );
  assert.throws(() => socialInviteTarget({ claim: `${id}.${token}.extra` }));
  assert.throws(() => socialInviteLink('friend', '../person', token));
});

test('browser handoff preserves friend and event capabilities through native routing', () => {
  const target = { id: 'j57syntheticidentifier', token: crypto.randomUUID() + crypto.randomUUID() };
  for (const kind of ['friend', 'event'] as const) {
    const link = nativeSocialInviteLink(kind, target);
    const url = new URL(link);
    assert.equal(url.protocol, 'gaute:');
    assert.equal(url.pathname, `/${kind}-invite`);
    assert.equal(url.hash, '');
    assert.deepEqual([...url.searchParams.keys()], ['claim']);
    const routed = new URL(nativeSystemPath(link), 'https://gaute.beer');
    assert.deepEqual(socialInviteTarget(Object.fromEntries(routed.searchParams)), target);
  }
  assert.throws(() => nativeSocialInviteLink('friend', { ...target, token: 'invalid' }));
});

test('browser handoff uses the isolated development scheme only in preview', () => {
  const previous = process.env.EXPO_PUBLIC_PREVIEW;
  try {
    process.env.EXPO_PUBLIC_PREVIEW = '1';
    const target = {
      id: 'j57syntheticidentifier',
      token: crypto.randomUUID() + crypto.randomUUID(),
    };
    const link = nativeSocialInviteLink('friend', target);
    assert.equal(new URL(link).protocol, 'gaute-dev:');
    assert.equal(nativeSystemPath(link), `/friend-invite?claim=${target.id}.${target.token}`);
  } finally {
    if (previous === undefined) delete process.env.EXPO_PUBLIC_PREVIEW;
    else process.env.EXPO_PUBLIC_PREVIEW = previous;
  }
});
