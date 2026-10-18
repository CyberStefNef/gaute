const { withAndroidManifest } = require('expo/config-plugins');

// Prebuild merges custom schemes across renames. Keep generated native files reproducible.
function removeRetiredLinks(manifest) {
  // QR scanning is optional: keep Play updates available to devices without a
  // rear camera or autofocus. Users can still paste an invite link.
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

  for (const application of manifest.manifest.application || []) {
    for (const activity of application.activity || []) {
      activity['intent-filter'] = (activity['intent-filter'] || []).filter((intent) => {
        if (!intent.data) return true;
        intent.data = intent.data.filter(
          (data) =>
            data.$?.['android:scheme'] !== 'gautesbeercorner' &&
            data.$?.['android:host'] !== 'gautesbeercorner.stef-mue02.chatgpt.site',
        );
        return intent.data.length > 0;
      });
    }
  }
  return manifest;
}
module.exports = (config) =>
  withAndroidManifest(config, (config) => {
    removeRetiredLinks(config.modResults);
    return config;
  });
module.exports.removeRetiredLinks = removeRetiredLinks;
