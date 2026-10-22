import { readFileSync, realpathSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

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
    if (
      current.extra?.expoClient?.runtimeVersion !== current.runtimeVersion ||
      (platform === 'android' &&
        (!/^[a-f0-9]{40}$/.test(current.runtimeVersion) ||
          current.extra?.expoClient?.android?.package !== 'dev.stef.gaute'))
    )
      throw Error('Invalid ' + platform + ' current OTA configuration');
    const own = load(root, 'runtimes/' + current.runtimeVersion + '.json');
    if (JSON.stringify(own) !== JSON.stringify(current))
      throw Error('Current OTA differs from its runtime file');
    plan.push([platform, current.runtimeVersion]);
    if (Object.values(current.metadata).some((value) => typeof value !== 'string'))
      throw Error('OTA metadata must contain only string values');
  }
  return plan;
}

if (process.argv[1] && realpathSync(process.argv[1]) === fileURLToPath(import.meta.url))
  process.stdout.write(
    updateRuntimePlan(process.argv[2] || 'updates')
      .map((row) => row.join(' '))
      .join('\n') + '\n',
  );
