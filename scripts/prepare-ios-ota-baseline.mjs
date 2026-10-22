import { execFileSync } from 'node:child_process';
import { appendFileSync, readFileSync, writeFileSync } from 'node:fs';

const [option, nativeRef, ...extra] = process.argv.slice(2);
if (option !== '--native-ref' || !/^[a-f0-9]{40}$/.test(nativeRef || '') || extra.length)
  throw Error('Use --native-ref with a full 40-character commit SHA');
const releasedRuntime = process.env.GAUTE_IOS_RELEASED_RUNTIME;
if (!/^[a-f0-9]{40}$/.test(releasedRuntime || ''))
  throw Error('GAUTE_IOS_RELEASED_RUNTIME must be a verified 40-character runtime');
if (process.env.EXPO_UPDATES_FINGERPRINT_OVERRIDE)
  throw Error('An iOS OTA baseline must resolve its fingerprint without an override');
try {
  execFileSync('git', ['merge-base', '--is-ancestor', nativeRef, 'HEAD']);
} catch {
  throw Error('The iOS native reference must be an existing ancestor of HEAD');
}

const originalConfig = readFileSync('app.config.ts');
const nativeConfig = execFileSync('git', ['show', `${nativeRef}:app.config.ts`]);
if (!originalConfig.equals(nativeConfig)) {
  const portrait = "orientation: 'portrait'";
  const unrestricted = "orientation: 'default'";
  const nativeSource = nativeConfig.toString('utf8');
  const originalSource = originalConfig.toString('utf8');
  if (
    nativeSource.split(portrait).length !== 2 ||
    originalSource.split(unrestricted).length !== 2 ||
    !Buffer.from(nativeSource.replace(portrait, unrestricted)).equals(originalConfig)
  )
    throw Error(
      'Only the audited portrait-to-default orientation change may differ from the baseline',
    );
}
const productionEnvironment = { ...process.env, APP_VARIANT: 'production', NODE_ENV: 'production' };
let verifiedRuntime;
try {
  // Reconstruct the released native configuration while keeping current JavaScript.
  writeFileSync('app.config.ts', nativeConfig);
  const { runtimeVersion } = JSON.parse(
    execFileSync(
      'npx',
      ['expo-updates', 'runtimeversion:resolve', '--platform', 'ios', '--workflow', 'managed'],
      { encoding: 'utf8', env: productionEnvironment },
    ),
  );
  if (runtimeVersion !== releasedRuntime)
    throw Error('The iOS native baseline does not match the verified released runtime');
  execFileSync('npm', ['run', 'update:publish', '--', '--platform', 'ios'], {
    stdio: 'inherit',
    env: { ...productionEnvironment, GAUTE_IOS_RUNTIME_VERSION: runtimeVersion },
  });
  verifiedRuntime = runtimeVersion;
} finally {
  writeFileSync('app.config.ts', originalConfig);
}

if (process.env.GITHUB_ENV)
  appendFileSync(process.env.GITHUB_ENV, `GAUTE_IOS_RUNTIME_VERSION=${verifiedRuntime}\n`);
console.log(`Signed iOS OTA uses verified native baseline ${nativeRef} (${verifiedRuntime}).`);
