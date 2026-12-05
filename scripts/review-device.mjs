import { spawn, spawnSync } from 'node:child_process';
import { existsSync, readFileSync, rmSync } from 'node:fs';
import { constants } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

// One command for an emulator review session: isolated backend, port forwards
// and Metro. UI actions stay with the T3 device tools; this never drives the app.
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const descriptor = path.join(root, 'output/application-preview.json');
const metroPort = 4794;
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

// Each child leads its own process group, so stopping it also stops Metro's
// workers and the backend's Docker commands. Signal 0 tells whether any
// process of the group is left.
function signalGroup(pid, signal) {
  try {
    process.kill(-pid, signal);
    return true;
  } catch {
    return false;
  }
}
// The isolated backend names its container after its own pid.
function removeBackend(pid) {
  const prefix = `gaute-social-proof-${pid}-`;
  const names = (
    spawnSync('docker', ['ps', '--all', '--filter', 'name=' + prefix, '--format', '{{.Names}}'], {
      encoding: 'utf8',
      timeout: 15_000,
    }).stdout ?? ''
  )
    .split('\n')
    .filter((name) => name.startsWith(prefix));
  if (names.length)
    spawnSync('docker', ['rm', '--force', '--volumes', ...names], {
      stdio: 'ignore',
      timeout: 30_000,
    });
  try {
    if (JSON.parse(readFileSync(descriptor, 'utf8')).runId?.startsWith(prefix))
      rmSync(descriptor, { force: true });
  } catch {}
}
// SIGTERM every group and give the backend time to remove its container under
// load, then SIGKILL what is left and remove the container here instead.
async function stopGroups(groups, backendPid, forced = () => false) {
  for (const pid of groups) signalGroup(pid, 'SIGTERM');
  const deadline = Date.now() + 60_000;
  while (!forced() && Date.now() < deadline && groups.some((pid) => signalGroup(pid, 0)))
    await sleep(200);
  for (const pid of groups) signalGroup(pid, 'SIGKILL');
  if (backendPid) removeBackend(backendPid);
}

// The watchdog runs in its own session and learns the session's process groups
// on stdin. Its stdin closes when this command exits however it ends, including
// SIGKILL or a killed process group; unless the exit was a completed shutdown,
// it stops the children and removes the backend container.
if (process.argv[2] === '--watchdog') {
  let input = '';
  for await (const chunk of process.stdin) input += chunk;
  const lines = input.split('\n');
  if (!lines.includes('done'))
    await stopGroups(
      lines.flatMap((line) => (line.startsWith('group ') ? [Number(line.slice(6))] : [])),
      Number(lines.find((line) => line.startsWith('backend '))?.slice(8) ?? 0),
    );
  process.exit(0);
}
// --prove reruns the full social/auth proof suite before serving (about ten
// minutes); --web also exports the web app. Both are off for quick sessions.
const prove = process.argv.includes('--prove');
const web = process.argv.includes('--web');
// A backend this session starts removes itself after the hold (1–120 minutes).
const holdIndex = process.argv.indexOf('--hold-minutes');
const holdMinutes = holdIndex < 0 ? 120 : Number(process.argv[holdIndex + 1]);
if (!Number.isInteger(holdMinutes) || holdMinutes < 1 || holdMinutes > 120)
  throw Error('Use --hold-minutes between 1 and 120.');
// Every running emulator gets the forwards, so a second device needs no extra setup.
const emulators = () =>
  process.env.ANDROID_SERIAL
    ? [process.env.ANDROID_SERIAL]
    : (spawnSync('adb', ['devices'], { encoding: 'utf8' }).stdout ?? '')
        .split('\n')
        .flatMap((line) => /^(emulator-\d+)\s+device$/.exec(line)?.[1] ?? []);
// Process groups this session started (kept after their leader exits, since
// workers can outlive it) and the backend it started, if any.
const groups = [];
let backendPid = 0;
const watchdog = spawn(process.execPath, [fileURLToPath(import.meta.url), '--watchdog'], {
  cwd: root,
  detached: true,
  stdio: ['pipe', 'ignore', 'ignore'],
});
watchdog.stdin.on('error', () => {});
watchdog.unref();
watchdog.stdin.unref();

// A terminal hangup or Ctrl-C reaches only this process, which lets the backend
// remove its container. A second signal skips the wait.
let stopping,
  forced = false;
function shutdown(code) {
  stopping ??= (async () => {
    await stopGroups(groups, backendPid, () => forced);
    watchdog.stdin.end('done\n');
    process.exit(code);
  })();
  return stopping;
}
for (const signal of ['SIGINT', 'SIGTERM', 'SIGHUP'])
  process.on(signal, () => {
    if (stopping) forced = true;
    console.error(
      forced
        ? 'Stopping now.'
        : 'Stopping the session (up to a minute); repeat the signal to force it.',
    );
    void shutdown(128 + constants.signals[signal]);
  });
process.on('exit', () => {
  for (const pid of groups) signalGroup(pid, 'SIGTERM');
});

function run(command, args, options = {}) {
  // stdin stays closed: a background process group reading the terminal would stop.
  const child = spawn(command, args, {
    cwd: root,
    stdio: ['ignore', 'inherit', 'inherit'],
    detached: true,
    ...options,
  });
  if (child.pid) {
    groups.push(child.pid);
    watchdog.stdin.write(`group ${child.pid}\n`);
  }
  child.on('error', () => shutdown(1));
  return child;
}

async function liveOrigin() {
  if (!existsSync(descriptor)) return undefined;
  const { origin } = JSON.parse(readFileSync(descriptor, 'utf8'));
  try {
    return (await fetch(origin + '/version')).ok ? origin : undefined;
  } catch {
    return undefined;
  }
}

async function backendOrigin() {
  const existing = await liveOrigin();
  if (existing) return existing;
  const backend = run(
    process.execPath,
    ['scripts/validate-social-auth.mjs', '--application', ...(prove ? [] : ['--serve'])],
    {
      env: { ...process.env, GAUTE_PROOF_HOLD_MINUTES: String(holdMinutes) },
    },
  );
  if (backend.pid) {
    backendPid = backend.pid;
    watchdog.stdin.write(`backend ${backend.pid}\n`);
  }
  backend.on('exit', (code) => {
    if (stopping) return;
    console.error(`The isolated backend stopped (exit ${code}).`);
    void shutdown(code ?? 1);
  });
  const deadline = Date.now() + 10 * 60_000;
  while (Date.now() < deadline) {
    await sleep(1000);
    const origin = await liveOrigin();
    if (origin) return origin;
  }
  throw Error('The isolated backend did not become ready.');
}

// Forwards are reapplied every few seconds: a device opened after this command
// starts, or an emulator that reboots, picks them up without another session.
function forwardAll(ports) {
  for (const serial of emulators())
    for (const port of ports)
      spawnSync('adb', ['-s', serial, 'reverse', `tcp:${port}`, `tcp:${port}`], {
        stdio: 'ignore',
      });
}

try {
  await startSession();
} catch (error) {
  if (!stopping) console.error(error.message);
  await shutdown(1);
}

async function startSession() {
  const origin = await backendOrigin();
  const backendPort = new URL(origin).port;
  const ports = [backendPort, metroPort];
  if (!emulators().length)
    console.log('Waiting for an emulator; open one with the T3 device tools.');
  forwardAll(ports);
  setInterval(() => forwardAll(ports), 5000).unref();
  // The backend proxies /api/catalogue to this web preview, so native needs it too.
  run(process.execPath, ['scripts/preview-social.mjs'], {
    env: { ...process.env, GAUTE_PREVIEW_EXPORT: web ? '1' : '0' },
  });
  // Without CI mode Metro watches source edits.
  const env = Object.fromEntries(
    Object.entries(process.env).filter(
      ([key]) => key !== 'CI' && !/^(EXPO_PUBLIC_|CONVEX_|BETTER_AUTH_|GAUTE_)/.test(key),
    ),
  );
  const metro = run(
    process.execPath,
    [
      'node_modules/expo/bin/cli',
      'start',
      '--dev-client',
      '--localhost',
      '--scheme',
      'gaute-dev',
      '--port',
      String(metroPort),
    ],
    {
      env: {
        ...env,
        EXPO_NO_DOTENV: '1',
        EXPO_NO_TELEMETRY: '1',
        APP_VARIANT: 'development',
        EXPO_PUBLIC_PREVIEW: '1',
        EXPO_PUBLIC_CONVEX_URL: origin,
      },
    },
  );
  metro.on('exit', (code) => {
    if (!stopping) void shutdown(code ?? 1);
  });
  await warmBundle();
  console.log(
    `Review session: backend ${origin}, Metro ${metroPort}` +
      (web ? ', web http://localhost:4791' : ' (web export skipped; pass --web)'),
  );
  // A bare launch stops at the dev launcher; this link connects it to Metro. The
  // flags keep the dev menu's floating button and sheets off the app's own controls.
  const devClientUrl = encodeURIComponent(
    `http://localhost:${metroPort}?__expo_disable_fab=1&__expo_disable_auto_launch=1&__expo_disable_onboarding=1`,
  );
  console.log(
    `Open with the T3 device command: open dev.stef.gaute.dev "gaute-dev://expo-development-client/?url=${devClientUrl}"`,
  );
  console.log(
    'Stop the session (Metro, preview and the backend it started) with Ctrl-C or SIGTERM.',
  );
}
// The dev client times out on a cold 20 MB bundle; build it once before the
// device asks so the first launch connects within seconds.
async function warmBundle() {
  const started = Date.now();
  const bundle = `http://localhost:${metroPort}/node_modules/expo-router/entry.bundle?platform=android&dev=true&hot=false&lazy=true&transform.engine=hermes&transform.routerRoot=src%2Fapp&app=dev.stef.gaute.dev`;
  while (Date.now() - started < 120_000) {
    try {
      if ((await fetch(`http://localhost:${metroPort}/status`)).ok) break;
    } catch {}
    await sleep(500);
  }
  const response = await fetch(bundle, { signal: AbortSignal.timeout(900_000) });
  await response.arrayBuffer();
  if (!response.ok) throw Error(`Metro could not build the Android bundle (${response.status}).`);
  console.log(`Android bundle ready in ${Math.round((Date.now() - started) / 1000)}s.`);
}
