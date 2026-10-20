/** @type {import('expo/fingerprint').Config} */
module.exports = {
  preset: 'balanced',
  // Explicit inputs keep signing and localized native permissions in the runtime.
  extraSources: [
    {
      type: 'dir',
      filePath: 'modules/gaute-offline-storage',
      reasons: ['gauteNativeConfigFile'],
    },
    {
      type: 'contents',
      id: 'appMajorVersion',
      contents: require('./package.json').version.split('.')[0],
    },
    ...[
      'certificates/update-certificate.pem',
      'assets/android-icon-monochrome.png',
      'src/locales/native-en.json',
      'src/locales/native-nb.json',
    ].map((filePath) => ({ type: 'file', filePath, reasons: ['gauteNativeConfigFile'] })),
  ],
  // Store version codes change on manual releases; they do not change native APIs.
  sourceSkips: [
    'ExpoConfigRuntimeVersionIfString',
    'ExpoConfigVersions',
    // Native code/config plugins are fingerprinted separately. Maintenance and
    // npm command changes must not require a new binary for the same native APIs.
    'PackageJsonScriptsAll',
    'GitIgnore',
  ],
};
