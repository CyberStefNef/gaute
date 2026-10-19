/** @type {import('expo/fingerprint').Config} */
module.exports = {
  // Expo's default external-file list omits these native inputs in SDK 57.
  extraSources: [
    'certificates/update-certificate.pem',
    'assets/android-icon-monochrome.png',
    'src/locales/native-en.json',
    'src/locales/native-nb.json',
  ].map((filePath) => ({ type: 'file', filePath, reasons: ['gauteNativeConfigFile'] })),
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
