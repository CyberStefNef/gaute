const path = require('node:path');
const { getDefaultConfig } = require('expo/metro-config');
const { withNativeWind } = require('nativewind/metro');

const config = getDefaultConfig(__dirname);
// The hosted Worker has its own React version and dependency tree.
const hostingPath = path.resolve(__dirname, 'hosting').replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
const existing = config.resolver.blockList;
config.resolver.blockList = [
  ...(Array.isArray(existing) ? existing : existing ? [existing] : []),
  new RegExp(`^${hostingPath}(?:[/\\\\].*)?$`),
];
module.exports = withNativeWind(config, { input: './global.css', inlineRem: 16 });
