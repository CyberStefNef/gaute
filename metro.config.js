const { getDefaultConfig } = require('expo/metro-config');
const { withUniwindConfig } = require('uniwind/metro');

const config = getDefaultConfig(__dirname);
// QA captures and release copies are not application modules. Keeping them out
// of Metro also prevents a growing review gallery from slowing native startup.
const generated = /[/\\](?:output|artifacts|web-build|var)(?:[/\\]|$)/;
config.resolver.blockList = [
  ...(Array.isArray(config.resolver.blockList)
    ? config.resolver.blockList
    : [config.resolver.blockList]
  ).filter(Boolean),
  new RegExp(`${__dirname.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}${generated.source}`),
];

module.exports = withUniwindConfig(config, {
  cssEntryFile: './global.css',
  dtsFile: './src/uniwind-types.d.ts',
  polyfills: { rem: 16 },
});
