import type { ExpoConfig } from 'expo/config';
const isDevelopment = process.env.APP_VARIANT === 'development';
const androidVersionCode = Number(process.env.GAUTE_ANDROID_VERSION_CODE || 16);
if (
  !Number.isSafeInteger(androidVersionCode) ||
  androidVersionCode < 1 ||
  androidVersionCode > 2100000000
)
  throw Error('Invalid Android version code');
const androidArchitectures =
  process.env.GAUTE_ANDROID_ARCHITECTURES?.split(',') ??
  (isDevelopment ? undefined : ['arm64-v8a']);
const config: ExpoConfig = {
  name: isDevelopment ? 'Gaute Dev' : 'Gaute',
  slug: 'gaute',
  owner: 'stefnef',
  scheme: isDevelopment ? 'gaute-dev' : 'gaute',
  version: '0.1.0',
  orientation: 'portrait',
  icon: './assets/icon.png',
  userInterfaceStyle: 'automatic',
  backgroundColor: '#FFF5D6',
  primaryColor: '#6A0DAD',
  android: {
    ...(process.env.GOOGLE_SERVICES_JSON
      ? { googleServicesFile: process.env.GOOGLE_SERVICES_JSON }
      : {}),
    adaptiveIcon: {
      foregroundImage: './assets/android-icon-foreground.png',
      backgroundColor: '#FFD700',
      monochromeImage: './assets/android-icon-monochrome.png',
    },
    package: 'dev.stef.gautesbeercorner',
    versionCode: androidVersionCode,
    intentFilters: [
      {
        action: 'VIEW',
        autoVerify: true,
        data: [{ scheme: 'https', host: 'gaute.beer', pathPrefix: '/join' }],
        category: ['BROWSABLE', 'DEFAULT'],
      },
    ],
    permissions: ['ACCESS_COARSE_LOCATION', 'ACCESS_FINE_LOCATION'],
    blockedPermissions: [
      'android.permission.RECORD_AUDIO',
      'android.permission.SYSTEM_ALERT_WINDOW',
      'android.permission.READ_EXTERNAL_STORAGE',
      'android.permission.WRITE_EXTERNAL_STORAGE',
    ],
  },
  ios: {
    bundleIdentifier: 'dev.stef.gautesbeercorner',
    supportsTablet: true,
    infoPlist: { CFBundleAllowMixedLocalizations: true },
  },
  web: { bundler: 'metro', output: 'single', favicon: './assets/favicon.png' },
  locales: { en: './src/locales/native-en.json', nb: './src/locales/native-nb.json' },
  runtimeVersion: { policy: 'fingerprint' },
  updates: {
    enabled: !isDevelopment,
    url: 'https://gaute.beer/updates',
    checkAutomatically: 'ON_LOAD',
    fallbackToCacheTimeout: 0,
    codeSigningCertificate: './certificates/update-certificate.pem',
    codeSigningMetadata: { keyid: 'main', alg: 'rsa-v1_5-sha256' },
  },
  plugins: [
    ['expo-notifications', { defaultChannel: 'group-activity', color: '#6A0DAD' }],
    'expo-router',
    'expo-sqlite',
    ['expo-secure-store', { configureAndroidBackup: true, faceIDPermission: false }],
    [
      'expo-camera',
      {
        cameraPermission: 'Scan a group invite QR code to join your friends.',
        microphonePermission: false,
        recordAudioAndroid: false,
        barcodeScannerEnabled: true,
      },
    ],
    ['expo-localization', { supportedLocales: { ios: ['en', 'nb'], android: ['en', 'nb'] } }],
    '@maplibre/maplibre-react-native',
    [
      'expo-location',
      { locationWhenInUsePermission: 'Show your distance to nearby bars when you tap Near me.' },
    ],
    [
      'expo-splash-screen',
      { backgroundColor: '#FFD700', image: './assets/splash-icon.png', imageWidth: 140 },
    ],
    './scripts/with-release-signing.cjs',
    './scripts/with-optional-camera.cjs',
  ],
  extra: {
    apiUrl: 'https://gaute.beer',
    eas: { projectId: 'fd0ca7e0-d2ce-4ee8-9078-1304ea21e712' },
  },
};
config.plugins!.push([
  'expo-build-properties',
  {
    android: {
      ...(androidArchitectures ? { buildArchs: androidArchitectures } : {}),
      enableMinifyInReleaseBuilds: !isDevelopment,
      enableShrinkResourcesInReleaseBuilds: !isDevelopment,
    },
  },
]);
if (isDevelopment) config.plugins!.push(['expo-dev-client', { addGeneratedScheme: true }]);
if (isDevelopment) {
  config.android!.package = 'dev.stef.gautesbeercorner.dev';
  config.android!.intentFilters = [];
}
export default config;
