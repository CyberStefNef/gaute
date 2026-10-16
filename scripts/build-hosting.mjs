import { cp, mkdir, readFile, rm } from 'node:fs/promises';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import path from 'node:path';

const root = fileURLToPath(new URL('../', import.meta.url));
await import('./build-web.mjs');
await import('./prepare-apk-download.mjs');
const result = spawnSync('npm', ['--prefix', 'hosting', 'run', 'build'], {
  cwd: root, stdio: 'inherit', env: process.env,
});
if (result.error) throw result.error;
if (result.status !== 0) process.exit(result.status ?? 1);

// Sites packages root dist; preserve the Worker's relative asset paths.
const dist = path.join(root, 'dist');
await rm(dist, { recursive: true, force: true });
await cp(path.join(root, 'hosting/dist'), dist, { recursive: true });
await mkdir(path.join(dist, '.openai'), { recursive: true });
await cp(path.join(root, '.openai/hosting.json'), path.join(dist, '.openai/hosting.json'));
await cp(path.join(root, 'drizzle'), path.join(dist, '.openai/drizzle'), { recursive: true });
const manifest = JSON.parse(await readFile(path.join(dist, '.openai/hosting.json'), 'utf8'));
console.log(`Hosted build staged in dist for ${manifest.project_id}`);
