import { execFileSync, spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { splitNativeExport } from './split-native-export.mjs';

const root = fileURLToPath(new URL('../', import.meta.url));
const includeNative = process.argv.includes('--native');
execFileSync(process.execPath, ['--import', 'tsx', 'scripts/assemble-catalogue.ts'], {
  cwd: root,
  stdio: 'inherit',
});
const result = spawnSync(
  'npx',
  [
    'expo',
    'export',
    '--clear',
    '--platform',
    'web',
    ...(includeNative ? ['--platform', 'android', '--platform', 'ios'] : []),
    '--max-workers',
    '2',
    '--output-dir',
    'web-build',
  ],
  { cwd: root, stdio: 'inherit', env: { ...process.env, CI: '1', NODE_ENV: 'production' } },
);
if (result.error) throw result.error;
if (result.status !== 0) process.exit(result.status ?? 1);
if (includeNative) await splitNativeExport('web-build', 'dist-update');
const prepared = spawnSync(process.execPath, ['--import', 'tsx', 'scripts/prepare-web.ts'], {
  cwd: root,
  stdio: 'inherit',
});
if (prepared.error) throw prepared.error;
if (prepared.status !== 0) process.exit(prepared.status ?? 1);
console.log('Expo web app built in web-build');
