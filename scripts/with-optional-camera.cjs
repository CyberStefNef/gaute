const { withAndroidManifest } = require('expo/config-plugins');

function optionalCamera(manifest) {
  // QR scanning is optional; users without a camera can paste an invite link.
  const features = (manifest.manifest['uses-feature'] ||= []);
  for (const name of [
    'android.hardware.camera',
    'android.hardware.camera.autofocus',
    'android.hardware.camera.any',
  ]) {
    const feature = features.find((feature) => feature.$?.['android:name'] === name);
    if (feature) feature.$['android:required'] = 'false';
    else features.push({ $: { 'android:name': name, 'android:required': 'false' } });
  }
  return manifest;
}
module.exports = (config) =>
  withAndroidManifest(config, (config) => {
    optionalCamera(config.modResults);
    return config;
  });
module.exports.optionalCamera = optionalCamera;
