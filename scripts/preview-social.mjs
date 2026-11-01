import { readFileSync } from 'node:fs';
import { spawn } from 'node:child_process';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const runtime = JSON.parse(
  readFileSync(path.join(root, 'output/application-preview.json'), 'utf8'),
);
const url = new URL(runtime.origin);
if (url.protocol !== 'http:' || url.hostname !== 'localhost')
  throw Error('Start the isolated application backend first.');
const env = Object.fromEntries(
  Object.entries(process.env).filter(
    ([key]) => !/^(EXPO_PUBLIC_|CONVEX_|BETTER_AUTH_|GAUTE_)/.test(key),
  ),
);
const preview = spawn(process.execPath, ['--import', 'tsx', 'scripts/preview.ts'], {
  cwd: root,
  stdio: 'inherit',
  env: {
    ...env,
    CI: '1',
    EXPO_NO_DOTENV: '1',
    APP_VARIANT: 'development',
    EXPO_PUBLIC_PREVIEW: '1',
    EXPO_PUBLIC_SOCIAL_ENABLED: '1',
    EXPO_PUBLIC_CONVEX_URL: runtime.origin,
    GAUTE_PREVIEW_PORT: '4791',
    GAUTE_PREVIEW_OFFLINE: process.env.GAUTE_PREVIEW_OFFLINE === '1' ? '1' : '0',
  },
});
console.log(
  `Application preview: ${runtime.origin} (actual application, synthetic local social data)`,
);
for (const signal of ['SIGINT', 'SIGTERM']) process.on(signal, () => preview.kill(signal));
preview.on('exit', (code) => {
  process.exitCode = code ?? 1;
});
preview.on('error', () => {
  console.error('Could not start the application preview.');
  process.exitCode = 1;
});
