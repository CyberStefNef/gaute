// A fresh checkout can run integration tests without accounts, keys or SSH.
// CI may supply its own disposable loopback backend; other targets are refused.
import { spawnSync } from 'node:child_process';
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
  realpathSync,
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
  const name = 'gaute-integration-' + randomUUID();
  let created = false;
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
    console.log('Building a local release. Private log: ' + log);
    command('npm', ['run', 'build'], env, fd);
    const image = readFileSync(path.join(root, 'scripts/deploy/convex.compose.yml'), 'utf8').match(
      /image: (ghcr\.io\/convex\/convex-backend@sha256:[a-f0-9]{64})/,
    )?.[1];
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
    if (admin.status !== 0) throw Error('Could not initialize the disposable backend credential.');
    Object.assign(env, {
      CONVEX_SELF_HOSTED_URL: cloud,
      CONVEX_SELF_HOSTED_ADMIN_KEY: admin.stdout.trim(),
      CONVEX_INTEGRATION_URL: cloud,
      CONVEX_INTEGRATION_SITE_URL: site,
    });
    console.log('Deploying functions to the disposable local backend.');
    setupBackend(env);
    console.log('Testing the compiled server, GitHub contributions and real Convex index.');
    tests(env, fd);
    console.log('Isolated integration passed. Backend removed; log: ' + log);
  } catch (error) {
    throw Error(error.message + ' Log: ' + log);
  } finally {
    if (created)
      spawnSync('docker', ['rm', '--force', '--volumes', name], {
        stdio: 'ignore',
        timeout: 15000,
      });
    closeSync(fd);
  }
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
