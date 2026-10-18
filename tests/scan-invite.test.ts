import test from 'node:test';
import assert from 'node:assert/strict';
import { scannedInviteTarget } from '../src/lib/scan-invite';
const token = 't'.repeat(43),
  view = 'view.' + 'a'.repeat(64) + '.' + 'v'.repeat(43);
test('scanning preserves group, view-only and saved-route targets without joining automatically', () => {
  assert.deepEqual(scannedInviteTarget('https://gaute.beer/join#session=' + token), {
    pathname: '/join',
    params: { session: token },
  });
  assert.deepEqual(
    scannedInviteTarget('https://gaute.beer/join#view=' + view + '&route=route-123'),
    { pathname: '/join', params: { view, route: 'route-123' } },
  );
  assert.deepEqual(scannedInviteTarget('gaute:///join?session=' + token), {
    pathname: '/join',
    params: { session: token },
  });
});
test('scanning rejects unrelated, malformed and unsafe QR codes', () => {
  for (const value of [
    'https://evil.test/join#session=' + token,
    'https://gaute.beer/privacy#session=' + token,
    'javascript:alert(1)',
    'gaute://unrelated/join?session=' + token,
    'gaute://join/unrelated?session=' + token,
    token,
    'https://user:pass@gaute.beer/join#session=' + token,
    'https://gaute.beer/join#session=broken',
    'https://gaute.beer/join#view=broken&session=' + token,
    'https://gaute.beer/join#session=' + token + '&route=../admin',
    'x'.repeat(4097),
  ])
    assert.throws(() => scannedInviteTarget(value), /not a Gaute group invite/);
});
