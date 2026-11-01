import assert from 'node:assert/strict';
import test from 'node:test';
import { isSocialNightActive, resolveSocialNight } from '../src/lib/social-night';

const at = Date.parse;
test('all live states share the next 06:00 boundary, including the exact reset', () => {
  const night = resolveSocialNight(at('2026-10-23T20:00Z'), 'Europe/Oslo');
  assert.deepEqual(night, {
    date: '2026-10-23',
    timeZone: 'Europe/Oslo',
    startsAt: at('2026-10-23T04:00Z'),
    expiresAt: at('2026-10-24T04:00Z'),
  });
  assert.deepEqual(resolveSocialNight(at('2026-10-24T03:59:59.999Z'), 'Europe/Oslo'), night);
  assert.equal(isSocialNightActive(night, night.startsAt - 1), false);
  assert.equal(isSocialNightActive(night, night.expiresAt - 1), true);
  assert.equal(isSocialNightActive(night, night.expiresAt), false);
  const next = resolveSocialNight(night.expiresAt, 'Europe/Oslo', night);
  assert.equal(next.date, '2026-10-24');
  assert.equal(next.startsAt, night.expiresAt);
});

test('spring and autumn nights follow local 06:00 instead of a rolling 24 hours', () => {
  for (const zone of ['Europe/Oslo', 'Europe/Stockholm', 'Europe/Copenhagen']) {
    const spring = resolveSocialNight(at('2026-03-28T22:00Z'), zone);
    assert.equal(spring.expiresAt, at('2026-03-29T04:00Z'));
    assert.equal(spring.expiresAt - spring.startsAt, 23 * 60 * 60 * 1000);
    const autumn = resolveSocialNight(at('2026-10-24T22:00Z'), zone);
    assert.equal(autumn.expiresAt, at('2026-10-25T05:00Z'));
    assert.equal(autumn.expiresAt - autumn.startsAt, 25 * 60 * 60 * 1000);
    // Both occurrences of 02:30 resolve to the same night.
    assert.deepEqual(resolveSocialNight(at('2026-10-25T00:30Z'), zone), autumn);
    assert.deepEqual(resolveSocialNight(at('2026-10-25T01:30Z'), zone), autumn);
  }
});

test('travel and offline replay preserve the original frozen night', () => {
  const night = resolveSocialNight(at('2026-10-23T20:00Z'), 'Europe/Oslo');
  assert.equal(resolveSocialNight(at('2026-10-24T01:00Z'), 'America/New_York', night), night);
  assert.equal(isSocialNightActive(night, at('2026-10-24T20:00Z')), false);
  // Replaying the original occurrence still resolves the original expiry.
  assert.deepEqual(resolveSocialNight(at('2026-10-23T20:00Z'), 'Europe/Oslo'), night);
});

test('fractional offsets, year changes, and invalid input are handled explicitly', () => {
  const night = resolveSocialNight(at('2026-12-31T23:00Z'), 'Asia/Kathmandu');
  assert.equal(night.date, '2026-12-31');
  assert.equal(night.expiresAt, at('2027-01-01T00:15Z'));
  assert.throws(() => resolveSocialNight(NaN, 'Europe/Oslo'));
  assert.throws(() => resolveSocialNight(Infinity, 'Europe/Oslo'));
  assert.throws(() => resolveSocialNight(0.5, 'Europe/Oslo'));
  assert.throws(() => resolveSocialNight(Date.now(), 'not/a-timezone'));
  assert.equal(isSocialNightActive(night, NaN), false);
});
