const { withAppBuildGradle } = require('expo/config-plugins');
module.exports = function (config) {
  // CI's signing action needs unsigned archives, including the Play bundle.
  if (process.env.GAUTE_EXTERNAL_SIGNING === '1')
    return withAppBuildGradle(config, (c) => {
      const contents = c.modResults.contents;
      c.modResults.contents = contents.replace(
        /(\brelease\s*\{[\s\S]*?\bsigningConfig\s+)signingConfigs\.debug\b/,
        '$1null',
      );
      if (c.modResults.contents === contents)
        throw Error('Could not configure the unsigned Android release for external signing');
      return c;
    });
  // EAS injects the keystore from credentials.json. The workstation-only Gradle
  // signing configuration would otherwise reference a file absent in the cloud.
  if (process.env.GAUTE_EAS_BUILD === '1' || !process.env.GAUTE_KEYSTORE) return config;
  return withAppBuildGradle(config, (c) => {
    const marker = 'signingConfigs {';
    const signing = `signingConfigs {
    personalRelease {
      storeFile file(System.getenv('GAUTE_KEYSTORE'))
      storePassword System.getenv('GAUTE_KEYSTORE_PASSWORD')
      keyAlias System.getenv('GAUTE_KEY_ALIAS')
      keyPassword System.getenv('GAUTE_KEY_PASSWORD') ?: System.getenv('GAUTE_KEYSTORE_PASSWORD')
    }`;
    if (!c.modResults.contents.includes('personalRelease {'))
      c.modResults.contents = c.modResults.contents.replace(marker, signing);
    c.modResults.contents = c.modResults.contents.replace(
      /release\s*\{\s*\/\/[\s\S]*?signingConfig signingConfigs.debug/,
      (m) =>
        m.replace(
          'signingConfig signingConfigs.debug',
          'signingConfig signingConfigs.personalRelease',
        ),
    );
    // Expo templates may omit the comment.
    c.modResults.contents = c.modResults.contents.replace(
      /(release\s*\{\s*)signingConfig signingConfigs.debug/,
      '$1signingConfig signingConfigs.personalRelease',
    );
    return c;
  });
};
