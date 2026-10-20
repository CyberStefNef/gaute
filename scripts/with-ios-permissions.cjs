const { withInfoPlist } = require('expo/config-plugins');

module.exports = (config) =>
  withInfoPlist(config, (config) => {
    // SDK/template defaults can precede the explicit expo-location options.
    // Gaute never requests Always, motion, or temporary precise authorization.
    for (const key of [
      'NSLocationAlwaysUsageDescription',
      'NSLocationAlwaysAndWhenInUseUsageDescription',
      'NSMotionUsageDescription',
    ])
      delete config.modResults[key];
    const temporary = config.modResults.NSLocationTemporaryUsageDescriptionDictionary;
    if (temporary) {
      delete temporary.ExpoLocationFullAccuracy;
      if (!Object.keys(temporary).length)
        delete config.modResults.NSLocationTemporaryUsageDescriptionDictionary;
    }
    return config;
  });
