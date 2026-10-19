const { withAppBuildGradle } = require('expo/config-plugins');

module.exports = function (config) {
  // The CI signing action requires unsigned APKs and Play bundles.
  // EAS manages signing itself from its configured credentials source.
  if (process.env.GAUTE_EXTERNAL_SIGNING !== '1') return config;
  return withAppBuildGradle(config, (config) => {
    const contents = config.modResults.contents;
    config.modResults.contents = contents.replace(
      /(\brelease\s*\{[\s\S]*?\bsigningConfig\s+)signingConfigs\.debug\b/,
      '$1null',
    );
    if (config.modResults.contents === contents)
      throw Error('Could not configure the unsigned Android release for external signing');
    return config;
  });
};
