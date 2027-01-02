// Publishes releases, maps, Play metadata and backups to Cloudflare. Needs
// CLOUDFLARE_API_TOKEN and CLOUDFLARE_ACCOUNT_ID, or a local wrangler sign-in.
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import {
  appendFileSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  realpathSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import { fileURLToPath } from 'node:url';
import { updateRuntimePlan } from './update-runtime-plan.mjs';

const bucket = 'gaute-files';
const config = 'server/cloudflare/wrangler.jsonc';

/** Pinned here: a dependency would change the native fingerprint of installed apps. */
export function wrangler(args) {
  const result = spawnSync('npx', ['--yes', 'wrangler@4.176.0', ...args], {
    encoding: 'utf8',
    maxBuffer: 64 * 1024 * 1024,
    env: { ...process.env, WRANGLER_SEND_METRICS: 'false' },
  });
  return {
    ok: result.status === 0,
    output: result.stdout ?? '',
    error: (result.stderr ?? '') + (result.error?.message ?? ''),
  };
}
/** Small state files and bulk uploads in the bucket that the Worker reads. */
export function fileBucket(run = wrangler) {
  function must(args) {
    const result = run(args);
    if (!result.ok)
      throw Error('wrangler ' + args.slice(0, 4).join(' ') + ' failed\n' + result.error);
    return result.output;
  }
  function withFile(content, action) {
    const directory = mkdtempSync(path.join(tmpdir(), 'gaute-upload-'));
    try {
      const file = path.join(directory, 'content.json');
      writeFileSync(file, content);
      return action(file);
    } finally {
      rmSync(directory, { recursive: true, force: true });
    }
  }
  return {
    must,
    /** Null only when the object does not exist; any other failure throws. */
    get(key) {
      const result = run(['r2', 'object', 'get', `${bucket}/${key}`, '--remote', '--pipe']);
      if (result.ok) return result.output;
      if (/specified key does not exist/i.test(result.error + result.output)) return null;
      throw Error(`Could not read ${key}\n` + result.error);
    },
    put(key, content) {
      withFile(content, (file) =>
        must(['r2', 'object', 'put', `${bucket}/${key}`, '--remote', '--file', file]),
      );
    },
    remove(key) {
      must(['r2', 'object', 'delete', `${bucket}/${key}`, '--remote']);
    },
    /** @param {{ key: string, file: string }[]} files */
    putAll(files) {
      withFile(JSON.stringify(files), (file) =>
        must(['r2', 'bulk', 'put', bucket, '--remote', '--force', '--filename', file]),
      );
    },
  };
}
function filesIn(directory, prefix) {
  return readdirSync(directory, { recursive: true, withFileTypes: true })
    .filter((entry) => entry.isFile())
    .map((entry) => {
      const file = path.resolve(entry.parentPath, entry.name);
      const name = path.relative(path.resolve(directory), file).split(path.sep).join('/');
      return { key: prefix + name, file };
    });
}
function verifyChecksums(directory) {
  for (const line of readFileSync(path.join(directory, 'SHA256SUMS'), 'utf8').trim().split('\n')) {
    const [, expected, name] = /^([a-f0-9]{64}) {2}(.+)$/.exec(line) ?? [];
    if (!name) throw Error('Invalid release checksum list');
    const actual = createHash('sha256')
      .update(readFileSync(path.join(directory, name)))
      .digest('hex');
    if (actual !== expected) throw Error('Release file differs from its checksum: ' + name);
  }
}
async function publicHealth() {
  for (let attempt = 0; attempt < 20; attempt++) {
    const response = await fetch('https://gaute.beer/health', {
      signal: AbortSignal.timeout(5000),
    }).catch(() => null);
    if (response?.ok) return;
    await sleep(2000);
  }
  throw Error('https://gaute.beer/health does not answer');
}
/** Publishes the website and API, then both signed app updates, or restores all of them. */
export async function publishRelease(directory, { run = wrangler, healthy = publicHealth } = {}) {
  const files = fileBucket(run);
  verifyChecksums(directory);
  const plan = updateRuntimePlan(path.join(directory, 'updates'));
  const release = JSON.parse(readFileSync(path.join(directory, 'release.json'), 'utf8'));
  const active = JSON.parse(files.get('release.json') ?? '{"runNumber":0,"runAttempt":0}');
  for (const value of [release, active])
    if (!Number.isSafeInteger(value.runNumber) || !Number.isSafeInteger(value.runAttempt))
      throw Error('Invalid release number');
  if (
    release.runNumber < active.runNumber ||
    (release.runNumber === active.runNumber && release.runAttempt < active.runAttempt)
  ) {
    console.log('A newer release is active; keeping it and its app updates.');
    return false;
  }
  const manifests = [];
  const root = (platform) => (platform === 'ios' ? 'updates/ios/' : 'updates/');
  // Each runtime file precedes the current manifests, as clients read both.
  for (const [platform, runtime] of plan)
    manifests.push(`${root(platform)}runtimes/${runtime}.json`);
  for (const [platform] of plan) manifests.push(root(platform) + 'current.json');
  const previous = manifests.map((key) => ({ key, content: files.get(key) }));
  // Content-addressed files are harmless until a manifest names them.
  files.putAll(filesIn(path.join(directory, 'updates/assets'), 'updates/assets/'));
  files.must(['deploy', '--config', config]);
  const changed = [];
  try {
    await healthy();
    for (const entry of previous) {
      changed.push(entry);
      files.put(entry.key, readFileSync(path.join(directory, entry.key), 'utf8'));
    }
    files.put('release.json', JSON.stringify(release) + '\n');
  } catch (error) {
    const failures = [];
    const attempt = (action) => {
      try {
        action();
      } catch (failure) {
        failures.push(failure.message);
      }
    };
    for (const { key, content } of changed.reverse())
      attempt(() => (content === null ? files.remove(key) : files.put(key, content)));
    attempt(() =>
      files.must(['rollback', '--config', config, '--yes', '--message', 'Failed release']),
    );
    throw Error(
      failures.length
        ? 'Deployment failed and could not be fully restored:\n' + failures.join('\n')
        : 'Deployment failed; restored the previous application and update manifests.',
      { cause: error },
    );
  }
  console.log(`Published release ${release.runNumber} (${release.sourceCommit})`);
  return true;
}
/** Immutable map files first, then the manifest that names them. */
export function publishMaps(directory, { run = wrangler } = {}) {
  const files = fileBucket(run);
  const manifest = readFileSync(path.join(directory, 'manifest.json'), 'utf8');
  const { version } = JSON.parse(manifest);
  if (!/^[A-Za-z0-9._-]+$/.test(version ?? '')) throw Error('Invalid map version');
  if (JSON.parse(files.get('maps/manifest.json') ?? '{}').version === version)
    throw Error('This map version is already published; choose a new one.');
  files.putAll(filesIn(path.join(directory, 'releases', version), `maps/releases/${version}/`));
  files.put('maps/manifest.json', manifest);
  console.log('Published maps ' + version);
}
/** The bucket's lifecycle rule deletes old copies. */
export function storeBackup(file, { run = wrangler, now = new Date() } = {}) {
  const key = `convex/${now.toISOString().slice(0, 19).replaceAll(':', '')}.zip`;
  fileBucket(run).must(['r2', 'object', 'put', `gaute-backups/${key}`, '--remote', '--file', file]);
  console.log('Stored ' + key);
}
/** Copies the Play records to a directory that play-release-state.mjs works on. */
export function downloadPlayState(directory, { run = wrangler } = {}) {
  const files = fileBucket(run);
  const candidates = JSON.parse(files.get('play-candidates.json') ?? '[]');
  mkdirSync(path.join(directory, 'play-candidates'), { recursive: true });
  for (const candidate of candidates) {
    if (!/^[a-f0-9]{40}$/.test(candidate.runtimeVersion)) throw Error('Invalid Play candidate');
    writeFileSync(
      path.join(directory, 'play-candidates', candidate.runtimeVersion + '.json'),
      JSON.stringify(candidate),
    );
  }
  const published = files.get('play-release.json');
  if (published !== null) writeFileSync(path.join(directory, 'play-release.json'), published);
}
export function uploadPlayState(name, directory, { run = wrangler } = {}) {
  const files = fileBucket(run);
  if (name === 'release')
    files.put('play-release.json', readFileSync(path.join(directory, 'play-release.json'), 'utf8'));
  else if (name === 'candidates') {
    const folder = path.join(directory, 'play-candidates');
    const candidates = readdirSync(folder)
      .sort()
      .map((file) => JSON.parse(readFileSync(path.join(folder, file), 'utf8')));
    files.put('play-candidates.json', JSON.stringify(candidates, null, 2) + '\n');
  } else throw Error('Upload the Play release or candidates');
}
/** The two records native-release-needed.mjs and publish-update.ts read. */
export function publishedPlay(directory, fingerprint) {
  if (!/^[a-f0-9]{40}$/.test(fingerprint ?? '')) throw Error('Invalid native fingerprint');
  const read = (name) => JSON.parse(readFileSync(path.join(directory, name), 'utf8'));
  const candidate = `play-candidates/${fingerprint}.json`;
  return (
    `GAUTE_PLAY_RELEASE=${JSON.stringify(read('play-release.json'))}\n` +
    `GAUTE_PLAY_CANDIDATE=${JSON.stringify(
      existsSync(path.join(directory, candidate)) ? read(candidate) : null,
    )}\n`
  );
}

async function main() {
  const [command, ...args] = process.argv.slice(2);
  if (command === 'release' && args.length === 1) await publishRelease(args[0]);
  else if (command === 'maps' && args.length === 1) publishMaps(args[0]);
  else if (command === 'backup' && args.length === 1) storeBackup(args[0]);
  else if (command === 'play-download' && args.length === 1) downloadPlayState(args[0]);
  else if (command === 'play-upload' && args.length === 2) uploadPlayState(args[0], args[1]);
  else if (command === 'play-published' && args.length === 2)
    appendFileSync(
      process.env.GITHUB_OUTPUT,
      `records<<GAUTE_RECORDS\n${publishedPlay(args[0], args[1])}GAUTE_RECORDS\n`,
    );
  else
    throw Error(
      'Use release <dir>, maps <dir>, backup <file>, play-download <dir>, play-upload release|candidates <dir> or play-published <dir> <fingerprint>',
    );
}
if (process.argv[1] && realpathSync(process.argv[1]) === fileURLToPath(import.meta.url))
  main().catch((error) => {
    console.error(error.message);
    if (error.cause) console.error(error.cause.message);
    process.exitCode = 1;
  });
