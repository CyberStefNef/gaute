// A fresh checkout can run integration tests without accounts, keys or SSH.
// CI may supply its own disposable loopback backend; other targets are refused.
import { spawn, spawnSync } from 'node:child_process';
import { randomBytes, randomUUID } from 'node:crypto';
import { createServer } from 'node:net';
import {
  closeSync,
  chmodSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  rmSync,
  openSync,
  readFileSync,
  readdirSync,
  realpathSync,
  statSync,
  writeFileSync,
} from 'node:fs';
import path from 'node:path';
import { tmpdir } from 'node:os';
import { fileURLToPath } from 'node:url';

export function integrationTarget(env) {
  const cloud = env.CONVEX_SELF_HOSTED_URL,
    key = env.CONVEX_SELF_HOSTED_ADMIN_KEY;
  if (!cloud && !key) return null;
  let url;
  try {
    url = new URL(cloud);
  } catch {
    throw Error('Provide a disposable loopback backend and its admin key.');
  }
  if (
    !key ||
    url.protocol !== 'http:' ||
    !['localhost', '127.0.0.1', '[::1]'].includes(url.hostname) ||
    url.username ||
    url.password ||
    url.pathname !== '/' ||
    url.search ||
    url.hash
  )
    throw Error('Integration tests require a disposable loopback backend.');
  if (env.CONVEX_INTEGRATION_URL && new URL(env.CONVEX_INTEGRATION_URL).origin !== url.origin)
    throw Error('Integration and self-hosted backend URLs must match.');
  if (env.CONVEX_INTEGRATION_SITE_URL) {
    const site = new URL(env.CONVEX_INTEGRATION_SITE_URL);
    if (
      site.protocol !== 'http:' ||
      !['localhost', '127.0.0.1', '[::1]'].includes(site.hostname) ||
      site.username ||
      site.password ||
      site.pathname !== '/' ||
      site.search ||
      site.hash
    )
      throw Error('Integration site URL must be a loopback origin.');
  }
  return {
    ...env,
    CONVEX_DEPLOYMENT: '',
    CONVEX_DEPLOY_KEY: '',
    CONVEX_INTEGRATION_URL: url.origin,
  };
}
const root = path.resolve(fileURLToPath(new URL('../', import.meta.url)));
function option(name) {
  const i = process.argv.indexOf(name);
  return i < 0 ? undefined : process.argv[i + 1];
}
function command(binary, args, env, fd) {
  const result = spawnSync(binary, args, {
    cwd: root,
    env,
    stdio: ['ignore', fd ?? 'inherit', fd ?? 'inherit'],
    timeout: 600_000,
  });
  if (result.error || result.status !== 0)
    throw Error(`${binary} ${args[0]} failed. Inspect the private integration log.`);
}
function setupBackend(env) {
  if (!integrationTarget(env)) throw Error('Backend setup requires an explicit disposable target.');
  const key = () => randomBytes(32).toString('base64');
  for (const [name, value] of Object.entries({
    BETTER_AUTH_SECRET: key(),
    GAUTE_SOCIAL_WEB_ORIGIN: env.CONVEX_INTEGRATION_SITE_URL || 'http://127.0.0.1:3211',
    GAUTE_PRIVATE_DATA_KEYS: JSON.stringify({ active: 'ci', keys: { ci: key() } }),
    GAUTE_AUTH_RATE_LIMIT: '0',
  })) {
    // Capture CLI output so generated secrets never reach a public CI log.
    const result = spawnSync('npx', ['convex', 'env', 'set', name, value], {
      cwd: root,
      env,
      stdio: 'pipe',
      timeout: 60_000,
    });
    if (result.error || result.status !== 0)
      throw Error(`Could not configure local backend ${name}.`);
  }
  command('npx', ['convex', 'deploy', '--yes', '--typecheck', 'disable'], env);
}
async function freePort() {
  const server = createServer();
  await new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(0, '127.0.0.1', resolve);
  });
  const port = server.address().port;
  await new Promise((resolve) => server.close(resolve));
  return port;
}
function tests(env, fd) {
  if (!existsSync(path.join(root, 'artifacts/gaute-release/server/hosted/index.mjs')))
    throw Error('Build the compiled release before testing an explicitly supplied backend.');
  for (const file of ['tests/hosted.integration.mjs', 'tests/venue-contributions.integration.mjs'])
    command(process.execPath, [file], env, fd);
  const temporary = mkdtempSync(path.join(tmpdir(), 'gaute-restore-'));
  chmodSync(temporary, 0o700);
  const fixture = path.join(temporary, 'fixture.json'),
    archive = path.join(temporary, 'database.zip');
  try {
    command(process.execPath, ['tests/restore.integration.mjs', 'seed', fixture], env, fd);
    command('npx', ['convex', 'export', '--path', archive, '--include-file-storage'], env, fd);
    command('npx', ['convex', 'import', '--yes', '--replace-all', archive], env, fd);
    command(process.execPath, ['tests/restore.integration.mjs', 'verify', fixture], env, fd);
  } finally {
    rmSync(temporary, { recursive: true, force: true });
  }
}
// --keep-backend leaves the disposable backend up and records it here, so the
// next run skips container start-up, secrets and (when unchanged) the deploy.
// A detached timer removes it --keep-minutes (default 60) after the last run
// ends. Stop it early with `npm run test:integration -- --stop-backend`.
const keptFile = path.join(root, 'output/integration-backend.json');
// The run holding this lock owns the kept backend; a concurrent run in the same
// worktree starts its own, so neither imports over or removes the other's data.
const keptLock = path.join(root, 'output/integration-backend.lock');
// While a run is in progress its backend removes itself after this long, so a
// killed run cannot leave the container behind. Each step times out at ten minutes.
const runGuardMinutes = 120;
const webStamp = path.join(root, 'output/integration-web.json');
// Everything the web export reads: the app, the modules it imports from
// convex/ and server/, and the build and config scripts.
const webSources = [
  'src',
  'convex',
  'server',
  'assets',
  'modules',
  'packages',
  'public',
  'app.config.ts',
  'package.json',
  'package-lock.json',
  'metro.config.js',
  'global.css',
  'tsconfig.json',
  'THIRD_PARTY_NOTICES.json',
  'scripts/apple-app-links.cjs',
  'scripts/build-web.mjs',
  'scripts/prepare-web.ts',
  'scripts/web-public.ts',
];
const deploySources = ['convex', 'src', 'server', 'package-lock.json', 'convex.json'];
function newestChange(base, entries) {
  let newest = 0;
  const visit = (file) => {
    let info;
    try {
      info = statSync(file);
    } catch {
      return;
    }
    newest = Math.max(newest, info.mtimeMs);
    if (info.isDirectory())
      for (const name of readdirSync(file))
        if (name !== 'node_modules') visit(path.join(file, name));
  };
  for (const entry of entries) visit(path.join(base, entry));
  return newest;
}
function readJson(file) {
  try {
    return JSON.parse(readFileSync(file, 'utf8'));
  } catch {
    return null;
  }
}
// The previous integration export is reused only while no web input changed
// since that build started and it came from this script's credential-free
// environment. The start time also covers files saved during the build.
function webIsFresh() {
  const index = path.join(root, 'web-build/index.html');
  if (process.argv.includes('--rebuild') || !existsSync(index)) return false;
  const stamp = readJson(webStamp);
  return (
    stamp?.indexMtimeMs === statSync(index).mtimeMs &&
    stamp.startedAt > newestChange(root, webSources)
  );
}
function removeContainer(name) {
  spawnSync('docker', ['rm', '--force', '--volumes', name], { stdio: 'ignore', timeout: 15000 });
}
function scheduleRemoval(name, minutes) {
  const timer = spawn(
    'sh',
    [
      '-c',
      'sleep "$1"; docker rm --force --volumes "$0" >/dev/null 2>&1',
      name,
      String(minutes * 60),
    ],
    { detached: true, stdio: 'ignore' },
  );
  timer.unref();
  return timer.pid;
}
function commandLine(pid) {
  if (!Number.isInteger(pid) || pid <= 0) return '';
  const result = spawnSync('ps', ['-o', 'args=', '-p', String(pid)], {
    encoding: 'utf8',
    timeout: 5000,
  });
  return result.status === 0 ? result.stdout : '';
}
function cancelRemoval(kept) {
  // Only signal the timer this script started for this container.
  if (!kept.timerPid || !commandLine(kept.timerPid).includes(kept.name)) return;
  try {
    process.kill(-kept.timerPid, 'SIGTERM');
  } catch {}
}
function recordKept(backend, timerPid, minutes) {
  writeFileSync(
    keptFile,
    JSON.stringify({ ...backend, timerPid, expiresAt: Date.now() + minutes * 60_000 }),
    { mode: 0o600 },
  );
}
// Returns the pid of another live run holding the kept backend, or 0 once this
// run holds it. A lock left by a killed run is taken over.
function claimKept() {
  mkdirSync(path.dirname(keptLock), { recursive: true });
  for (let attempt = 0; attempt < 3; attempt++) {
    try {
      writeFileSync(keptLock, String(process.pid), { flag: 'wx', mode: 0o600 });
      return 0;
    } catch (error) {
      if (error.code !== 'EEXIST') throw error;
    }
    let owner = 0;
    try {
      owner = Number(readFileSync(keptLock, 'utf8'));
    } catch {}
    if (commandLine(owner).includes('local-integration')) return owner;
    rmSync(keptLock, { force: true });
  }
  throw Error('Could not lock ' + keptLock + '.');
}
function releaseKept() {
  try {
    if (readFileSync(keptLock, 'utf8') === String(process.pid)) rmSync(keptLock);
  } catch {}
}
async function healthy(backend) {
  const running = spawnSync('docker', ['inspect', '--format', '{{.State.Running}}', backend.name], {
    encoding: 'utf8',
    timeout: 15000,
  });
  if (running.stdout?.trim() !== 'true') return false;
  // A loaded machine can answer slowly; only a missing answer means unhealthy.
  try {
    return (await fetch(backend.cloud + '/version', { signal: AbortSignal.timeout(10_000) })).ok;
  } catch {
    return false;
  }
}
// Call only while holding the lock.
async function liveKeptBackend() {
  const kept = readJson(keptFile);
  if (!kept) return null;
  if (await healthy(kept)) return kept;
  cancelRemoval(kept);
  removeContainer(kept.name);
  rmSync(keptFile, { force: true });
  return null;
}
function stopKeptBackend() {
  const owner = claimKept();
  if (owner) throw Error(`Integration run ${owner} is using the kept backend; stop it first.`);
  try {
    const kept = readJson(keptFile);
    if (!kept) return console.log('No kept integration backend.');
    cancelRemoval(kept);
    removeContainer(kept.name);
    rmSync(keptFile, { force: true });
    console.log('Removed the kept integration backend ' + kept.name + '.');
  } finally {
    releaseKept();
  }
}
async function main() {
  const explicit = integrationTarget(process.env);
  if (process.argv.includes('--setup')) {
    if (!explicit) throw Error('Backend setup requires an explicit disposable target.');
    setupBackend(explicit);
    return;
  }
  if (explicit) {
    tests(explicit);
    return;
  }
  if (process.argv.includes('--stop-backend')) return stopKeptBackend();
  const keep = process.argv.includes('--keep-backend');
  const keepMinutes = Number(option('--keep-minutes') ?? 60);
  if (!Number.isInteger(keepMinutes) || keepMinutes < 1 || keepMinutes > 480)
    throw Error('Use --keep-minutes between 1 and 480.');
  const ready = spawnSync('docker', ['info'], { stdio: 'ignore', timeout: 15_000 });
  if (ready.status !== 0)
    throw Error(
      'Start Docker to run the isolated integration backend. No production credentials are needed.',
    );
  const directory = path.join(root, 'output/local-integration-' + randomUUID());
  mkdirSync(directory, { recursive: true, mode: 0o700 });
  chmodSync(directory, 0o700);
  const log = path.join(directory, 'integration.log'),
    fd = openSync(log, 'wx', 0o600);
  const owner = claimKept();
  if (owner)
    console.log(
      `Integration run ${owner} is using the kept backend; this run starts and removes its own.`,
    );
  const kept = owner ? null : await liveKeptBackend();
  const name = kept?.name ?? 'gaute-integration-' + randomUUID();
  // Every backend gets a removal timer as soon as it is ours, so an interrupted
  // or killed run cannot leave the container behind. The kept record names the
  // current timer, so the next run cancels the right one.
  let created = false,
    backend = kept,
    timerPid;
  if (kept) {
    cancelRemoval(kept);
    timerPid = scheduleRemoval(name, runGuardMinutes);
    recordKept(kept, timerPid, runGuardMinutes);
    created = true;
  }
  const env = Object.fromEntries(
    Object.entries(process.env).filter(
      ([k]) =>
        !/^(CONVEX_|EXPO_PUBLIC_|BETTER_AUTH_|GAUTE_|GOOGLE_SERVICES_JSON$|UPDATE_SIGNING_KEY$|APP_VARIANT$)/.test(
          k,
        ),
    ),
  );
  Object.assign(env, {
    EXPO_NO_DOTENV: '1',
    EXPO_PUBLIC_POSTHOG_ENABLED: 'false',
    CONVEX_DEPLOYMENT: '',
    CONVEX_DEPLOY_KEY: '',
  });
  try {
    if (webIsFresh()) {
      console.log('Reusing the unchanged web export (--rebuild forces one). Private log: ' + log);
      command('npm', ['run', 'build', '--', '--skip-web'], env, fd);
    } else {
      console.log('Building a local release. Private log: ' + log);
      rmSync(webStamp, { force: true });
      const startedAt = Date.now();
      command('npm', ['run', 'build'], env, fd);
      writeFileSync(
        webStamp,
        JSON.stringify({
          startedAt,
          indexMtimeMs: statSync(path.join(root, 'web-build/index.html')).mtimeMs,
        }),
      );
    }
    if (!backend) {
      const image = readFileSync(
        path.join(root, 'scripts/deploy/convex.compose.yml'),
        'utf8',
      ).match(/image: (ghcr\.io\/convex\/convex-backend@sha256:[a-f0-9]{64})/)?.[1];
      if (!image) throw Error('The local backend image must be pinned.');
      const cloudPort = await freePort(),
        sitePort = await freePort();
      const cloud = 'http://127.0.0.1:' + cloudPort,
        site = 'http://127.0.0.1:' + sitePort;
      command(
        'docker',
        [
          'run',
          '--detach',
          '--rm',
          '--name',
          name,
          '-p',
          `127.0.0.1:${cloudPort}:3210`,
          '-p',
          `127.0.0.1:${sitePort}:3211`,
          '-e',
          `INSTANCE_NAME=${name}`,
          '-e',
          `INSTANCE_SECRET=${randomBytes(32).toString('hex')}`,
          '-e',
          `CONVEX_CLOUD_ORIGIN=${cloud}`,
          '-e',
          'CONVEX_SITE_ORIGIN=http://127.0.0.1:3211',
          '-e',
          'DISABLE_BEACON=true',
          '-e',
          'REDACT_LOGS_TO_CLIENT=true',
          '-e',
          'APPLICATION_MAX_CONCURRENT_MUTATIONS=8',
          '-e',
          'APPLICATION_MAX_CONCURRENT_QUERIES=8',
          '-e',
          'APPLICATION_MAX_CONCURRENT_NODE_ACTIONS=4',
          image,
        ],
        env,
        fd,
      );
      created = true;
      timerPid = scheduleRemoval(name, runGuardMinutes);
      for (let n = 0; ; n++) {
        try {
          if ((await fetch(cloud + '/version', { signal: AbortSignal.timeout(1000) })).ok) break;
        } catch {}
        if (n >= 120) throw Error('The isolated backend did not become ready.');
        await new Promise((resolve) => setTimeout(resolve, 500));
      }
      const admin = spawnSync('docker', ['exec', name, './generate_admin_key.sh'], {
        encoding: 'utf8',
        timeout: 15000,
      });
      if (admin.status !== 0)
        throw Error('Could not initialize the disposable backend credential.');
      backend = { name, cloud, site, adminKey: admin.stdout.trim(), deployedAt: 0 };
    }
    Object.assign(env, {
      CONVEX_SELF_HOSTED_URL: backend.cloud,
      CONVEX_SELF_HOSTED_ADMIN_KEY: backend.adminKey,
      CONVEX_INTEGRATION_URL: backend.cloud,
      CONVEX_INTEGRATION_SITE_URL: backend.site,
    });
    if (!kept) {
      console.log('Deploying functions to the disposable local backend.');
      const started = Date.now();
      setupBackend(env);
      backend.deployedAt = started;
      // Recorded once configured, so a killed run's backend can be reused.
      if (keep && !owner) recordKept(backend, timerPid, runGuardMinutes);
    } else if (newestChange(root, deploySources) >= kept.deployedAt) {
      console.log('Redeploying changed functions to the kept backend ' + name + '.');
      const started = Date.now();
      command('npx', ['convex', 'deploy', '--yes', '--typecheck', 'disable'], env, fd);
      backend.deployedAt = started;
    } else console.log('Reusing the kept backend ' + name + ' with unchanged functions.');
    console.log('Testing the compiled server, GitHub contributions and real Convex index.');
    tests(env, fd);
  } catch (error) {
    throw Error(error.message + ' Log: ' + log);
  } finally {
    // A failed run keeps its backend only while it is deployed and answering;
    // the tests clean up after themselves, so the next attempt can reuse it.
    if (created) cancelRemoval({ name, timerPid });
    if (created && keep && !owner && backend?.deployedAt && (await healthy(backend))) {
      recordKept(backend, scheduleRemoval(name, keepMinutes), keepMinutes);
      console.log(
        `Backend ${name} kept for ${keepMinutes} min (stop: npm run test:integration -- --stop-backend).`,
      );
    } else if (created) {
      removeContainer(name);
      if (!owner) rmSync(keptFile, { force: true });
      console.log('Backend ' + name + ' removed.');
    }
    if (!owner) releaseKept();
    closeSync(fd);
  }
  console.log('Isolated integration passed; log: ' + log);
}
if (
  process.argv[1] &&
  existsSync(process.argv[1]) &&
  realpathSync(process.argv[1]) === fileURLToPath(import.meta.url)
)
  void main().catch((error) => {
    console.error(error.message);
    process.exitCode = 1;
  });
