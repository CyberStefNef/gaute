const { getDefaultConfig } = require('expo/metro-config');
const { withUniwindConfig } = require('uniwind/metro');

const config = getDefaultConfig(__dirname);
// Native Three addons must share the WebGPU build's classes and materials.
const path = require('node:path');
const threeRoot = path.resolve(path.dirname(require.resolve('three')), '..');
config.resolver.resolveRequest = (context, name, platform) => {
  if (platform !== 'web' && (name === 'three' || name === 'three/webgpu')) {
    return { type: 'sourceFile', filePath: path.join(threeRoot, 'build/three.webgpu.js') };
  }
  return context.resolveRequest(context, name, platform);
};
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
