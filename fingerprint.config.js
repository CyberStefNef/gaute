/** @type {import('expo/fingerprint').Config} */
module.exports = {
  // Store version codes change on manual releases; they do not change native APIs.
  sourceSkips: [
    'ExpoConfigRuntimeVersionIfString',
    'ExpoConfigVersions',
    'PackageJsonAndroidAndIosScriptsIfNotContainRun',
  ],
};
