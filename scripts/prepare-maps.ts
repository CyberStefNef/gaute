import { layers, namedFlavor } from '@protomaps/basemaps';
import { zipSync } from 'fflate';
import { mkdir, open, readFile, writeFile } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import path from 'node:path';
import { existsSync } from 'node:fs';
import { supportedMapBounds } from '../src/lib/map-startup';
import {
  parseMapManifest,
  resourcePath,
  type MapAsset,
  type MapBounds,
} from '../src/lib/map-download-schema';
import { CATALOGUE_CURRENCIES } from '../src/lib/cities';
import { mapArchiveBounds, mapCities } from './map-city-config';

async function main() {
  // Map data has its own manual workflow. Never import this from an app build.
  const citySource =
    process.env.GAUTE_MAP_CITIES ||
    process.env.GAUTE_MAP_CATALOGUE ||
    'https://gaute.beer/api/catalogue?full=1&cities=all&supportedCurrencies=' +
      CATALOGUE_CURRENCIES.join(',');
  const cityData = /^https?:\/\//.test(citySource)
    ? await (async () => {
        const response = await fetch(citySource, {
          cache: 'no-store',
          signal: AbortSignal.timeout(30_000),
        });
        if (!response.ok) throw new Error('Map city metadata request failed.');
        return response.json();
      })()
    : JSON.parse(await readFile(citySource, 'utf8'));
  const cities = mapCities(cityData);
  const root = path.resolve(process.env.GAUTE_MAP_OUTPUT || 'data/maps');
  const source =
    process.env.GAUTE_MAP_SOURCE ||
    (() => {
      throw new Error('Set GAUTE_MAP_SOURCE to a dated Protomaps v4 PMTiles build.');
    })();
  const version =
    process.env.GAUTE_MAP_VERSION ||
    new URL(source).pathname.split('/').pop()!.replace('.pmtiles', '') + '-v4';
  if (!/^[a-zA-Z0-9_-]+$/.test(version)) throw new Error('Invalid map version');
  const directory = path.join(root, 'releases', version);
  await mkdir(directory, { recursive: true });
  const asset = async (name: string): Promise<MapAsset> => {
    const bytes = await readFile(path.join(directory, name));
    return {
      path: `releases/${version}/${name}`,
      bytes: bytes.length,
      sha256: createHash('sha256').update(bytes).digest('hex'),
    };
  };
  const cityBounds: Record<string, MapBounds> = {};
  for (const [id, bounds, maxZoom] of [
    ['overview', supportedMapBounds(cities), 8],
    ...cities.map((city) => [city.id, city.bounds, 15]),
  ] as [string, number[], number][]) {
    console.log('Extracting', id);
    if (!existsSync(path.join(directory, id + '.pmtiles')))
      execFileSync(
        process.env.PMTILES_BIN || 'pmtiles',
        [
          'extract',
          source,
          path.join(directory, id + '.pmtiles'),
          '--bbox=' + bounds.join(','),
          '--maxzoom=' + maxZoom,
          '--download-threads=2',
        ],
        { stdio: 'inherit', env: { ...process.env, GOMAXPROCS: '1' } },
      );
    execFileSync(
      process.env.PMTILES_BIN || 'pmtiles',
      ['verify', path.join(directory, id + '.pmtiles')],
      { stdio: 'inherit', env: { ...process.env, GOMAXPROCS: '1' } },
    );
    const archive = await open(path.join(directory, id + '.pmtiles'), 'r');
    try {
      const bytes = new Uint8Array(127);
      const { bytesRead } = await archive.read(bytes, 0, bytes.length, 0);
      const extracted = mapArchiveBounds(bytes.subarray(0, bytesRead), bounds);
      if (id !== 'overview') cityBounds[id] = extracted;
    } finally {
      await archive.close();
    }
  }

  const styles = {
    light: layers('base', namedFlavor('light'), { lang: 'en' }),
    dark: layers('base', namedFlavor('dark'), { lang: 'en' }),
  };
  await writeFile('src/lib/map-layers.json', JSON.stringify(styles) + '\n');
  const fontNames = new Set<string>();
  function collectFonts(value: unknown) {
    if (typeof value === 'string' && value.startsWith('Noto ')) fontNames.add(value);
    else if (Array.isArray(value)) value.forEach(collectFonts);
    else if (value && typeof value === 'object') Object.values(value).forEach(collectFonts);
  }
  collectFonts(styles);
  const entries: Record<string, Uint8Array> = {};
  const jobs: [string, string][] = [];
  jobs.push(
    [
      'licenses/basemaps.txt',
      'https://raw.githubusercontent.com/protomaps/basemaps/main/LICENSE.md',
    ],
    [
      'licenses/fonts.txt',
      'https://raw.githubusercontent.com/protomaps/basemaps-assets/main/fonts/OFL.txt',
    ],
    ['licenses/sprites.txt', 'https://raw.githubusercontent.com/tangrams/icons/master/LICENSE.md'],
  );
  for (const font of fontNames)
    for (let start = 0; start < 65536; start += 256) {
      const name = `fonts/${font}/${start}-${start + 255}.pbf`;
      jobs.push([
        name,
        'https://protomaps.github.io/basemaps-assets/' +
          name.split('/').map(encodeURIComponent).join('/'),
      ]);
    }
  for (const theme of ['light', 'dark'])
    for (const scale of ['', '@2x'])
      for (const extension of ['json', 'png']) {
        const name = `sprites/${theme}${scale}.${extension}`;
        jobs.push([
          name,
          `https://protomaps.github.io/basemaps-assets/sprites/v4/${theme}${scale}.${extension}`,
        ]);
      }
  let next = 0;
  await Promise.all(
    Array.from({ length: 4 }, async () => {
      while (next < jobs.length) {
        const [name, url] = jobs[next++];
        resourcePath(name);
        const destination = path.join(directory, name);
        if (existsSync(destination)) entries[name] = new Uint8Array(await readFile(destination));
        else {
          const response = await fetch(url, { signal: AbortSignal.timeout(30_000) });
          if (!response.ok) throw new Error('Map resource download failed: ' + name);
          entries[name] = new Uint8Array(await response.arrayBuffer());
        }
        await mkdir(path.dirname(destination), { recursive: true });
        await writeFile(destination, entries[name]);
      }
    }),
  );
  await writeFile(path.join(directory, 'resources.zip'), zipSync(entries, { level: 6 }));
  const manifest = parseMapManifest({
    version,
    createdAt: new Date().toISOString(),
    resources: await asset('resources.zip'),
    overview: await asset('overview.pmtiles'),
    cities: Object.fromEntries(
      await Promise.all(cities.map(async ({ id }) => [id, await asset(id + '.pmtiles')])),
    ),
    cityBounds,
  });
  await writeFile(path.join(root, 'manifest.json'), JSON.stringify(manifest, null, 2) + '\n');
  await writeFile(path.join(directory, 'manifest.json'), JSON.stringify(manifest, null, 2) + '\n');
  console.log('Prepared maps outside the application bundle:', root);
}
void main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
