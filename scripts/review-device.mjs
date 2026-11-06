import { spawn, spawnSync } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

// One command for an emulator review session: isolated backend, port forwards
// and Metro. UI actions stay with the T3 device tools; this never drives the app.
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const descriptor = path.join(root, 'output/application-preview.json');
const metroPort = 4794;
// --prove reruns the full social/auth proof suite before serving (about ten
// minutes); --web also exports the web app. Both are off for quick sessions.
const prove = process.argv.includes('--prove');
const web = process.argv.includes('--web');
// Every running emulator gets the forwards, so a second device needs no extra setup.
const emulators = () =>
  process.env.ANDROID_SERIAL
    ? [process.env.ANDROID_SERIAL]
    : (spawnSync('adb', ['devices'], { encoding: 'utf8' }).stdout ?? '')
        .split('\n')
        .flatMap((line) => /^(emulator-\d+)\s+device$/.exec(line)?.[1] ?? []);
const children = new Set();

function run(command, args, options = {}) {
  const child = spawn(command, args, { cwd: root, stdio: 'inherit', ...options });
  children.add(child);
  child.on('error', () => process.exit(1));
  child.on('exit', () => children.delete(child));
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
      env: { ...process.env, GAUTE_PROOF_HOLD_MINUTES: '120' },
    },
  );
  backend.on('exit', (code) => {
    console.error(`The isolated backend stopped (exit ${code}).`);
    process.exit(code ?? 1);
  });
  const deadline = Date.now() + 10 * 60_000;
  while (Date.now() < deadline) {
    await new Promise((resolve) => setTimeout(resolve, 2000));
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

const origin = await backendOrigin();
const backendPort = new URL(origin).port;
const ports = [backendPort, metroPort];
if (!emulators().length) console.log('Waiting for an emulator; open one with the T3 device tools.');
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
  for (const child of children) child.kill('SIGTERM');
  process.exit(code ?? 1);
});
// The dev client times out on a cold 20 MB bundle; build it once before the
// device asks so the first launch connects within seconds.
async function warmBundle() {
  const started = Date.now();
  const bundle = `http://localhost:${metroPort}/node_modules/expo-router/entry.bundle?platform=android&dev=true&hot=false&lazy=true&transform.engine=hermes&transform.routerRoot=src%2Fapp&app=dev.stef.gaute.dev`;
  while (Date.now() - started < 120_000) {
    try {
      if ((await fetch(`http://localhost:${metroPort}/status`)).ok) break;
    } catch {}
    await new Promise((resolve) => setTimeout(resolve, 500));
  }
  const response = await fetch(bundle, { signal: AbortSignal.timeout(900_000) });
  await response.arrayBuffer();
  if (!response.ok) throw Error(`Metro could not build the Android bundle (${response.status}).`);
  console.log(`Android bundle ready in ${Math.round((Date.now() - started) / 1000)}s.`);
}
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
for (const signal of ['SIGINT', 'SIGTERM'])
  process.on(signal, () => {
    for (const child of children) child.kill(signal);
    process.exit(0);
  });
