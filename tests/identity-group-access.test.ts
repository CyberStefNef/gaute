import test from 'node:test';
import assert from 'node:assert/strict';
import { chooseDeviceGroupAccess } from '../src/lib/identity-group-access';
const admin = {
  token: 'one-evening',
  memberToken: 'admin-member-secret',
  adminToken: 'admin-secret',
  memberId: 'admin',
  memberName: 'Original organizer',
  groupKey: 'group-one',
};
const peer = {
  token: 'one-evening',
  memberToken: 'peer-secret',
  memberId: 'peer',
  memberName: 'Original peer',
  groupKey: 'group-one',
};
test('a merged owner restores its existing device membership before considering a different organizer role', () => {
  const rows = [admin, peer],
    copy = structuredClone(rows);
  assert.deepEqual(
    chooseDeviceGroupAccess(rows, () => 'peer'),
    [peer],
  );
  assert.deepEqual(rows, copy);
  assert.deepEqual(
    chooseDeviceGroupAccess(rows, () => undefined),
    [admin],
  );
});
test('membership selection is independent for each owned evening', () => {
  const other = { ...peer, token: 'another-evening', groupKey: 'group-two' };
  const selected = chooseDeviceGroupAccess([admin, peer, other], (token) =>
    token === 'one-evening' ? 'peer' : undefined,
  );
  assert.deepEqual(selected, [peer, other]);
});
