export type AndroidRelease = { runtimeVersion: string; versionCode: number };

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
