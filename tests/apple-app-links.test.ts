import test from 'node:test';
import assert from 'node:assert/strict';
import { appleAppAssociation, appleTeamId } from '../scripts/apple-app-links.cjs';

test('Apple associations verify only the production invite paths for a real configured team', () => {
  assert.deepEqual(appleAppAssociation(undefined), { applinks: { apps: [], details: [] } });
  assert.deepEqual(appleAppAssociation('ABCDE12345'), {
    applinks: {
      apps: [],
      details: [
        { appID: 'ABCDE12345.dev.stef.gaute', paths: ['/join', '/friend-invite', '/event-invite'] },
      ],
    },
  });
  assert.deepEqual(appleAppAssociation('ABCDE12345', 'FGHIJ67890'), {
    applinks: {
      apps: [],
      details: [
        { appID: 'FGHIJ67890.dev.stef.gaute', paths: ['/join', '/friend-invite', '/event-invite'] },
      ],
    },
  });
  for (const invalid of ['placeholder', 'abcde12345', 'ABCDE12345.evil', ' ABCDE12345'])
    assert.throws(() => appleTeamId(invalid));
});
