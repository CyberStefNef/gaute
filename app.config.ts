import type { ExpoConfig } from 'expo/config';
import { APP_LINK_PATHS, appleTeamId } from './scripts/apple-app-links.cjs';
import { version } from './package.json';
const isDevelopment = process.env.APP_VARIANT === 'development';
const googleServicesFile =
  (isDevelopment && process.env.GAUTE_DEV_GOOGLE_SERVICES_JSON) || process.env.GOOGLE_SERVICES_JSON;
const previewApiUrl =
  isDevelopment && process.env.EXPO_PUBLIC_PREVIEW === '1'
    ? process.env.EXPO_PUBLIC_CONVEX_URL
    : undefined;
if (isDevelopment && process.env.EXPO_PUBLIC_PREVIEW === '1' && !previewApiUrl)
  throw Error('A development preview requires its isolated backend URL.');
const applicationId = isDevelopment ? 'dev.stef.gaute.dev' : 'dev.stef.gaute';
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
  version,
  orientation: 'portrait',
  icon: './assets/icon.png',
  userInterfaceStyle: 'automatic',
  backgroundColor: '#FFF5D6',
  primaryColor: '#6A0DAD',
  android: {
    ...(googleServicesFile ? { googleServicesFile } : {}),
    adaptiveIcon: {
      foregroundImage: './assets/android-icon-foreground.png',
      backgroundColor: '#FFD700',
      monochromeImage: './assets/android-icon-monochrome.png',
    },
    package: applicationId,
    versionCode: androidVersionCode,
    intentFilters: isDevelopment
      ? []
      : [
          {
            action: 'VIEW',
            autoVerify: true,
            data: APP_LINK_PATHS.map((pathPrefix) => ({
              scheme: 'https',
              host: 'gaute.beer',
              pathPrefix,
            })),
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
    bundleIdentifier: applicationId,
    ...(appleTeamId(process.env.GAUTE_APPLE_TEAM_ID)
      ? { appleTeamId: appleTeamId(process.env.GAUTE_APPLE_TEAM_ID) }
      : {}),
    associatedDomains: isDevelopment ? [] : ['applinks:gaute.beer'],
    supportsTablet: true,
    // HTTPS, Keychain, update signatures and file-integrity hashes use system
    // cryptography; Gaute does not implement non-exempt content encryption.
    config: { usesNonExemptEncryption: false },
    infoPlist: { CFBundleAllowMixedLocalizations: true },
    privacyManifests: {
      NSPrivacyTracking: false,
      NSPrivacyTrackingDomains: [],
      NSPrivacyCollectedDataTypes: [
        'NSPrivacyCollectedDataTypeUserID',
        'NSPrivacyCollectedDataTypeDeviceID',
        'NSPrivacyCollectedDataTypeOtherUserContent',
        'NSPrivacyCollectedDataTypeCustomerSupport',
        // A voluntary venue check-in reveals a particular place even though it
        // is manually selected and never comes from background GPS tracking.
        'NSPrivacyCollectedDataTypePreciseLocation',
      ].map((NSPrivacyCollectedDataType) => ({
        NSPrivacyCollectedDataType,
        NSPrivacyCollectedDataTypeLinked: true,
        NSPrivacyCollectedDataTypeTracking: false,
        NSPrivacyCollectedDataTypePurposes: ['NSPrivacyCollectedDataTypePurposeAppFunctionality'],
      })),
    },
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
    'react-native-webgpu',
    ['expo-notifications', { defaultChannel: 'group-activity', color: '#6A0DAD' }],
    'expo-router',
    'expo-web-browser',
    'expo-sqlite',
    'expo-status-bar',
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
      {
        locationAlwaysAndWhenInUsePermission: false,
        locationAlwaysPermission: false,
        locationFullAccuracyPermission: false,
        motionUsagePermission: false,
        locationWhenInUsePermission:
          'Show nearby venues and distances, choose your map city when location access is already allowed, and use your position for a walking route when you choose it. GPS route endpoints are sent to the directions provider, not shared with your group.',
      },
    ],
    [
      'expo-splash-screen',
      { backgroundColor: '#FFD700', image: './assets/splash-icon.png', imageWidth: 140 },
    ],
    './scripts/with-release-signing.cjs',
    './scripts/with-optional-camera.cjs',
    './scripts/with-ios-permissions.cjs',
  ],
  extra: {
    apiUrl: previewApiUrl || 'https://gaute.beer',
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
  config.android!.intentFilters = [];
}
export default config;
