import { spawn } from 'node:child_process';
import { existsSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
if (!existsSync(path.join(root, 'output/native-auth/runtime.json')))
  throw Error('Start npm run test:social-auth -- --native first.');
const env = Object.fromEntries(
  Object.entries(process.env).filter(
    ([key]) => !/^(EXPO_PUBLIC_|CONVEX_|BETTER_AUTH_|GAUTE_)/.test(key),
  ),
);
const metro = spawn(
  process.execPath,
  [path.join(root, 'node_modules/expo/bin/cli'), 'start', '--go', '--localhost', '--port', '4794'],
  {
    cwd: path.join(root, 'validation/native-auth'),
    env: {
      ...env,
      CI: '1',
      EXPO_NO_DOTENV: '1',
      EXPO_NO_TELEMETRY: '1',
      NODE_OPTIONS: `${env.NODE_OPTIONS || ''} --dns-result-order=ipv4first`,
    },
    stdio: 'inherit',
  },
);
for (const signal of ['SIGINT', 'SIGTERM']) process.on(signal, () => metro.kill(signal));
metro.on('error', () => {
  console.error('Could not start the isolated native auth preview.');
  process.exitCode = 1;
});
metro.on('exit', (code) => {
  process.exitCode = code ?? 1;
});
