// Audited 2026-10-22 against Google Play's signed 1051 universal APK and the
// trusted CI 1072 APK: all 32 ARM64 native libraries have identical SHA-256s.
// Expo/RN and every installed dependency version are unchanged; expo-application
// was already autolinked. The trusted update certificate is identical too.
// A different future fingerprint requires a new audit, never an automatic alias.
export const ANDROID_RUNTIME_COMPATIBILITY = [
  {
    packageName: 'dev.stef.gaute',
    installedRuntime: '0ac4c5310e30e8ff161253299ab56c63f72c8b1e',
    publishedRuntime: '80c36f6e4ba8009c610a7c345960b9320d5a4615',
    installedBuild: 1051,
    publishedBuild: 1072,
    installedSource: '2559314a1a221308c761b263b2ed6f99087696e8',
    publishedSource: '9a4f5d14f0fe40cde4b1fd0c5b9f75e227a522d4',
    playApkSha256: '5951a657fd0b4ac7964c0973ccc0e8c195aa797b2348a9ba16e4cd7047e7e0d8',
    publishedApkSha256: 'ce5519def1c2d5031462c0c7d434c62d583a13c977713f840b47bdb9ca55c79c',
  },
];

export function compatibleAndroidRuntimes(runtime, packageName) {
  return ANDROID_RUNTIME_COMPATIBILITY.filter(
    (record) => record.publishedRuntime === runtime && record.packageName === packageName,
  ).map((record) => record.installedRuntime);
}
