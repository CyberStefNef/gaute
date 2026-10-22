export type AndroidRelease = { runtimeVersion: string; versionCode: number };
export const PLAY_TESTING_URL = 'https://play.google.com/apps/testing/dev.stef.gaute';

export function androidRelease(value: unknown): AndroidRelease {
  const release = value as AndroidRelease | null;
  if (
    !release ||
    typeof release.runtimeVersion !== 'string' ||
    !/^[-a-zA-Z0-9_.]+$/.test(release.runtimeVersion) ||
    !Number.isSafeInteger(release.versionCode) ||
    release.versionCode < 1 ||
    release.versionCode > 2100000000
  )
    throw Error('Android release unavailable');
  return { runtimeVersion: release.runtimeVersion, versionCode: release.versionCode };
}

export function playRelease(value: unknown): AndroidRelease {
  if (
    !value ||
    typeof value !== 'object' ||
    Array.isArray(value) ||
    !('packageName' in value) ||
    value.packageName !== 'dev.stef.gaute' ||
    !('track' in value) ||
    value.track !== 'alpha' ||
    !('buildFingerprint' in value) ||
    typeof value.buildFingerprint !== 'string' ||
    !/^[a-f0-9]{40}$/.test(value.buildFingerprint) ||
    !('sourceCommit' in value) ||
    typeof value.sourceCommit !== 'string' ||
    !/^[a-f0-9]{40}$/.test(value.sourceCommit) ||
    !('bundleSha256' in value) ||
    typeof value.bundleSha256 !== 'string' ||
    !/^[a-f0-9]{64}$/.test(value.bundleSha256) ||
    !('releaseLifecycleState' in value) ||
    value.releaseLifecycleState !== 'RELEASE_LIFECYCLE_STATE_PUBLISHED' ||
    !('verifiedAt' in value) ||
    typeof value.verifiedAt !== 'string' ||
    !Number.isFinite(Date.parse(value.verifiedAt))
  )
    throw Error('Android release unavailable');
  const release = androidRelease(value);
  if (!/^[a-f0-9]{40}$/.test(release.runtimeVersion)) throw Error('Android release unavailable');
  return release;
}

export function needsAndroidUpgrade(
  release: AndroidRelease,
  runtimeVersion: string,
  nativeBuildVersion: string,
) {
  const installed = Number(nativeBuildVersion);
  return (
    Number.isSafeInteger(installed) &&
    installed > 0 &&
    release.versionCode > installed &&
    release.runtimeVersion !== runtimeVersion
  );
}
