import { spawnSync } from 'node:child_process';
import { mkdirSync, rmSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { syntheticCatalogue } from '../tests/fixtures/catalogue';
import { hostedConfig, startServer } from '../server/hosted';

// Keep the web export, API catalogue and shared plans in a local preview folder.
// This command has no upload, publish, SSH or update step.
async function main() {
  const root = path.resolve('output/preview');
  const web = path.join(root, 'web');
  mkdirSync(root, { recursive: true });
  rmSync(web, { recursive: true, force: true });
  // Native review sessions only need the catalogue API; Metro serves the app.
  if (process.env.GAUTE_PREVIEW_EXPORT === '0') {
    mkdirSync(web, { recursive: true });
    writeFileSync(
      path.join(web, 'index.html'),
      '<!doctype html><title>Gaute preview</title><p>Web export skipped for this session.</p>',
    );
  } else exportWeb(web);
  writeFileSync(path.join(root, 'catalogue.json'), JSON.stringify(syntheticCatalogue));
  const config = hostedConfig({
    ...process.env,
    GAUTE_HOST: '0.0.0.0',
    GAUTE_PORT: process.env.GAUTE_PREVIEW_PORT || '4791',
    // Shared record pages (/r/<token>) read the same backend as the app.
    ...(process.env.EXPO_PUBLIC_CONVEX_URL
      ? { GAUTE_CONVEX_URL: process.env.EXPO_PUBLIC_CONVEX_URL }
      : {}),
    GAUTE_DATA_DIR: path.join(root, 'data'),
    GAUTE_WEB_DIR: web,
    GAUTE_CATALOGUE_FILE: path.join(root, 'catalogue.json'),
    GAUTE_PLAY_RELEASE_FILE: path.join(root, 'no-play-release.json'),
    GAUTE_UPDATES_DIR: path.join(root, 'no-updates'),
  });
  const service = await startServer(config);
  console.log(`Gaute preview: http://localhost:${config.port} (local data only)`);
  let stopping = false;
  for (const signal of ['SIGINT', 'SIGTERM'] as const)
    process.once(signal, () => {
      if (stopping) return;
      stopping = true;
      void service.close();
    });
}

function exportWeb(web: string) {
  const result = spawnSync(
    'npx',
    ['expo', 'export', '--platform', 'web', '--max-workers', '2', '--output-dir', web],
    {
      stdio: 'inherit',
      env: {
        ...process.env,
        CI: '1',
        EXPO_PUBLIC_PREVIEW: '1',
        EXPO_PUBLIC_CONVEX_URL: process.env.EXPO_PUBLIC_CONVEX_URL || 'http://127.0.0.1:3210',
      },
    },
  );
  if (result.error) throw result.error;
  if (result.status !== 0) process.exit(result.status ?? 1);
  if (process.env.GAUTE_PREVIEW_OFFLINE === '1') {
    const prepared = spawnSync(process.execPath, ['--import', 'tsx', 'scripts/prepare-web.ts'], {
      cwd: process.cwd(),
      stdio: 'inherit',
      env: { ...process.env, GAUTE_WEB_OUTPUT: web },
    });
    if (prepared.error) throw prepared.error;
    if (prepared.status !== 0) process.exit(prepared.status ?? 1);
  } else {
    // A previous app preview may have installed the production offline worker on
    // localhost. Replace it with an inert preview worker so it cannot keep serving
    // an older app shell. This file is generated only in the isolated preview.
    writeFileSync(
      path.join(web, 'sw.js'),
      `
self.addEventListener('install', event => event.waitUntil(self.skipWaiting()));
self.addEventListener('activate', event => event.waitUntil((async () => {
  for (const key of await caches.keys()) if (key.startsWith('gaute-shell-')) await caches.delete(key);
  await self.clients.claim();
})()));
`,
    );
  }
}
void main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
