const APPLE_BUNDLE_ID = 'dev.stef.gaute';
/** gaute.beer paths that open the installed app: group, friend and event invites. */
const APP_LINK_PATHS = ['/join', '/friend-invite', '/event-invite'];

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
      details: team ? [{ appID: `${appIdPrefix}.${APPLE_BUNDLE_ID}`, paths: APP_LINK_PATHS }] : [],
    },
  };
}
module.exports = { APPLE_BUNDLE_ID, APP_LINK_PATHS, appleTeamId, appleAppAssociation };
