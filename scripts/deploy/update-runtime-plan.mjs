import { readFileSync, realpathSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { compatibleAndroidRuntimes } from './android-runtime-compatibility.mjs';

/** Validate every runtime before deployment changes a live manifest. */
export function updateRuntimePlan(updatesDirectory) {
  const plan = [];
  function load(root, name) {
    const payload = JSON.parse(readFileSync(path.join(root, name), 'utf8'));
    if (typeof payload.signature !== 'string' || !payload.signature)
      throw Error('Missing signed OTA payload: ' + name);
    return JSON.parse(payload.manifest);
  }
  for (const platform of ['android', 'ios']) {
    const root = platform === 'ios' ? path.join(updatesDirectory, 'ios') : updatesDirectory;
    const current = load(root, 'current.json');
    if (
      current.metadata?.platform !== platform ||
      typeof current.runtimeVersion !== 'string' ||
      !/^[-a-zA-Z0-9_.]+$/.test(current.runtimeVersion)
    )
      throw Error('Invalid ' + platform + ' current OTA runtime');
    const own = load(root, 'runtimes/' + current.runtimeVersion + '.json');
    if (JSON.stringify(own) !== JSON.stringify(current))
      throw Error('Current OTA differs from its runtime file');
    plan.push([platform, current.runtimeVersion]);
    if (Object.values(current.metadata).some((value) => typeof value !== 'string'))
      throw Error('OTA metadata must contain only string values');
    const declared = current.extra?.compatibleRuntimeVersions ?? [];
    const approved =
      platform === 'android'
        ? compatibleAndroidRuntimes(
            current.runtimeVersion,
            current.extra?.expoClient?.android?.package,
          )
        : [];
    if (JSON.stringify(declared) !== JSON.stringify(approved))
      throw Error('OTA compatibility declarations differ from the audited native runtimes');
    for (const runtime of approved) {
      const alias = load(root, 'runtimes/' + runtime + '.json');
      if (
        alias.runtimeVersion !== runtime ||
        alias.metadata?.platform !== 'android' ||
        Object.values(alias.metadata).some((value) => typeof value !== 'string') ||
        alias.metadata.compatibleNativeRuntimeVersion !== current.runtimeVersion ||
        alias.extra?.expoClient?.runtimeVersion !== runtime ||
        alias.extra?.expoClient?.android?.package !== 'dev.stef.gaute' ||
        typeof alias.id !== 'string' ||
        !alias.id ||
        alias.id === current.id ||
        JSON.stringify(alias.launchAsset) !== JSON.stringify(current.launchAsset) ||
        JSON.stringify(alias.assets) !== JSON.stringify(current.assets)
      )
        throw Error('Invalid audited Android OTA alias: ' + runtime);
      plan.push([platform, runtime]);
    }
  }
  return plan;
}

if (process.argv[1] && realpathSync(process.argv[1]) === fileURLToPath(import.meta.url))
  process.stdout.write(
    updateRuntimePlan(process.argv[2] || 'updates')
      .map((row) => row.join(' '))
      .join('\n') + '\n',
  );
