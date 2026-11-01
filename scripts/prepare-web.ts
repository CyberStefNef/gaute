import { readFile, writeFile, readdir, mkdir } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import { createRequire } from 'node:module';
import path from 'node:path';
import { publicPages, publicSitemap, serviceWorkerSource } from './web-public';
import { clientCatalogue } from '../src/lib/client-catalogue';
import { appleAppAssociation } from './apple-app-links.cjs';

async function main() {
  const root = path.resolve(process.env.GAUTE_WEB_OUTPUT || 'web-build');
  await mkdir(path.join(root, '.well-known'), { recursive: true });
  await writeFile(
    path.join(root, '.well-known/apple-app-site-association'),
    JSON.stringify(
      appleAppAssociation(process.env.GAUTE_APPLE_TEAM_ID, process.env.GAUTE_APPLE_APP_ID_PREFIX),
    ),
  );
  const template = await readFile(path.join(root, 'index.html'), 'utf8');
  // The hosted API renders venue metadata from live catalogue data. Retain the
  // untouched Expo shell so prices and direct links never depend on a code build.
  await writeFile(path.join(root, '.app-template.html'), template);
  const catalogue = clientCatalogue(JSON.parse(await readFile('src/data/catalogue.json', 'utf8')));
  const pages = publicPages(template, catalogue);
  for (const [route, html] of pages) {
    const file = path.join(root, route === '/' ? 'index.html' : route.slice(1) + '.html');
    await mkdir(path.dirname(file), { recursive: true });
    await writeFile(file, html);
  }
  await writeFile(path.join(root, 'sitemap.xml'), publicSitemap(catalogue));
  const mapLibreVersion = createRequire(import.meta.url)('maplibre-gl/package.json').version;
  const files = [
    '/index.html',
    '/manifest.webmanifest',
    '/favicon.ico',
    '/pwa.js',
    '/appearance.js',
    `/maplibre-worker.mjs?v=${mapLibreVersion}`,
  ];
  async function assets(dir: string) {
    for (const entry of await readdir(path.join(root, dir), { withFileTypes: true })) {
      const name = dir + '/' + entry.name;
      if (entry.isDirectory()) await assets(name);
      else if (!/\.(?:map|svg)$/.test(name)) files.push('/' + name);
    }
  }
  for (const dir of ['_expo', 'assets', 'brand']) await assets(dir);
  files.push('/brand/favicon.svg');
  files.sort();
  const hash = createHash('sha256');
  for (const file of files)
    hash.update(file).update(await readFile(path.join(root, file.split('?', 1)[0].slice(1))));
  await writeFile(
    path.join(root, 'sw.js'),
    serviceWorkerSource(hash.digest('hex').slice(0, 16), files),
  );
  console.log(
    'Prepared public HTML for ' +
      catalogue.venues.length +
      ' venues and a versioned offline app shell.',
  );
}
void main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
