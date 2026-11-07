import { spawnSync } from 'node:child_process';
import { readFileSync, writeFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';

// Each App Store submission records its version's native runtime, so CI can tell
// whether a main push still reaches the version that is live on the App Store.
export const RELEASES_FILE = 'store/apple/ios-releases.json';
const BUNDLE_ID = 'dev.stef.gaute';
const EAS = ['--yes', 'eas-cli@latest'];
const isRuntime = (value) => typeof value === 'string' && /^[a-f0-9]{40}$/.test(value);
const isVersion = (value) => typeof value === 'string' && /^\d+\.\d+\.\d+$/.test(value);

/** Add a finished EAS iOS build (`eas build:view --json`) to the release record. */
export function recordBuild(releases, build) {
  if (
    !build ||
    build.platform !== 'IOS' ||
    build.status !== 'FINISHED' ||
    !isVersion(build.appVersion) ||
    !/^\d+$/.test(String(build.appBuildVersion ?? '')) ||
    !isRuntime(build.runtime?.version)
  )
    throw Error('Submit a finished iOS build with a version, build number and runtime.');
  return {
    ...releases,
    [build.appVersion]: { build: String(build.appBuildVersion), runtime: build.runtime.version },
  };
}

/** The live App Store version (Apple's public lookup) and its recorded runtime. */
export function releasedRuntime(releases, lookup) {
  const version = lookup?.results?.find((app) => app.bundleId === BUNDLE_ID)?.version;
  if (!isVersion(version)) return { version: null, runtime: null };
  const runtime = releases[version]?.runtime;
  return { version, runtime: isRuntime(runtime) ? runtime : null };
}

const readReleases = () => JSON.parse(readFileSync(RELEASES_FILE, 'utf8'));

function run(args, capture = false) {
  const result = spawnSync('npx', [...EAS, ...args], {
    encoding: 'utf8',
    stdio: capture ? ['inherit', 'pipe', 'inherit'] : 'inherit',
  });
  if (result.status !== 0) process.exit(result.status ?? 1);
  return result.stdout;
}

async function main([command, ...args]) {
  if (command === 'submit') {
    const id = args[args.indexOf('--id') + 1];
    if (!args.includes('--id') || !id)
      throw Error('Usage: npm run appstore:submit -- --id <build-id>');
    const build = JSON.parse(run(['build:view', id, '--json'], true));
    writeFileSync(
      RELEASES_FILE,
      JSON.stringify(recordBuild(readReleases(), build), null, 2) + '\n',
    );
    console.log(
      `Recorded ${build.appVersion} (${build.appBuildVersion}) in ${RELEASES_FILE}; commit it.`,
    );
    run(['submit', '--platform', 'ios', '--profile', 'production', ...args]);
  } else if (command === 'released') {
    const response = await fetch(
      `https://itunes.apple.com/lookup?bundleId=${BUNDLE_ID}&country=no`,
      { signal: AbortSignal.timeout(15000) },
    );
    if (!response.ok) throw Error(`App Store lookup failed: ${response.status}`);
    console.log(JSON.stringify(releasedRuntime(readReleases(), await response.json())));
  } else throw Error('Usage: node scripts/ios-release.mjs submit|released');
}

if (import.meta.url === pathToFileURL(process.argv[1]).href)
  main(process.argv.slice(2)).catch((error) => {
    console.error(error.message);
    process.exit(1);
  });
