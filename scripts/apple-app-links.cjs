const APPLE_BUNDLE_ID = 'dev.stef.gaute';

/** @param {string | undefined} value */
function appleTeamId(value) {
  if (!value) return undefined;
  if (!/^[A-Z0-9]{10}$/.test(value))
    throw new Error('GAUTE_APPLE_TEAM_ID must be the 10-character Apple Developer team ID.');
  return value;
}

/**
 * @param {string | undefined} value
 * @param {string | undefined} [prefix]
 */
function appleAppAssociation(value, prefix) {
  const team = appleTeamId(value);
  const appIdPrefix = appleTeamId(prefix) || team;
  return {
    applinks: {
      apps: [],
      details: team ? [{ appID: `${appIdPrefix}.${APPLE_BUNDLE_ID}`, paths: ['/join'] }] : [],
    },
  };
}
module.exports = { APPLE_BUNDLE_ID, appleTeamId, appleAppAssociation };
