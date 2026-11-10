import test from 'node:test';
import assert from 'node:assert/strict';
import {
  FIRST_RUN_TIPS,
  FIRST_RUN_TIPS_VERSION,
  firstRunTipsSeen,
  showsFirstRunTips,
} from '../src/lib/first-run-tips';

test('tips appear on the four primary tabs only', () => {
  for (const path of ['/explore', '/prices', '/tonight', '/friends'])
    assert.ok(showsFirstRunTips(path), path);
  for (const path of ['/account', '/settings', '/filters', '/venue/abc', '/social-inbox', '/join'])
    assert.ok(!showsFirstRunTips(path), path);
});

test('tips are shown until a marker for this version is saved', () => {
  assert.equal(firstRunTipsSeen(null), false);
  assert.equal(firstRunTipsSeen(undefined), false);
  assert.equal(firstRunTipsSeen('yes'), false);
  assert.equal(firstRunTipsSeen(FIRST_RUN_TIPS_VERSION - 1), false);
  assert.equal(firstRunTipsSeen(FIRST_RUN_TIPS_VERSION), true);
  assert.equal(firstRunTipsSeen(FIRST_RUN_TIPS_VERSION + 1), true);
});

test('the orientation covers the tabs, the Inbox and Ghost in that order', () => {
  assert.deepEqual(
    FIRST_RUN_TIPS.map((tip) => tip.title),
    ['Find your way around', 'Inbox', 'Ghost'],
  );
});
