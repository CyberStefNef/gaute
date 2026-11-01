const path = require('node:path');
const { getDefaultConfig } = require('expo/metro-config');

const config = getDefaultConfig(__dirname);
// This independent validation app shares the checkout's pinned dependencies
// and reusable session coordinator. It is not a route in the released app.
config.watchFolders = [path.resolve(__dirname, '../..')];
module.exports = config;
