import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { build } from 'esbuild';
import {
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readlinkSync,
  realpathSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { publishCatalogue } from '../scripts/publish-catalogue';
import { BOOTSTRAP_CITIES } from '../src/lib/cities';

const helsingborgBounds: [number, number, number, number] = [12.62, 56, 12.85, 56.15];
function mapManifest(ids = ['oslo', 'helsingborg']) {
  const asset = (name: string) => ({
    path: 'releases/test/' + name,
    bytes: 100,
    sha256: 'a'.repeat(64),
  });
  return {
    version: 'test',
    createdAt: '2026-10-22',
    resources: asset('resources.zip'),
    overview: asset('overview.pmtiles'),
    cities: Object.fromEntries(ids.map((id) => [id, asset(id + '.pmtiles')])),
    cityBounds: Object.fromEntries(
      ids.map((id) => [id, id === 'helsingborg' ? helsingborgBounds : BOOTSTRAP_CITIES[id].bounds]),
    ),
  };
}
function fixture() {
  const root = mkdtempSync(path.join(os.tmpdir(), 'gaute-publish-catalogue-'));
  const inputFile = path.join(root, 'input.json');
  const storeDir = path.join(root, 'catalogues');
  const activeLink = path.join(root, 'data-current');
  const packet = {
    fetchedAt: '2026-10-22',
    source: 'Reviewed venue data',
    cities: [
      BOOTSTRAP_CITIES.oslo,
      {
        ...BOOTSTRAP_CITIES.lund,
        id: 'helsingborg',
        name: 'Helsingborg',
        center: { latitude: 56.0465, longitude: 12.6945 },
        bounds: helsingborgBounds,
      },
    ],
    venues: [
      {
        id: 'helsingborg-new-pub',
        city: 'helsingborg',
        name: 'New pub',
        address: 'Main street',
        latitude: 56.0465,
        longitude: 12.6945,
        offers: [],
      },
    ],
  };
  writeFileSync(inputFile, JSON.stringify(packet));
  return {
    root,
    inputFile,
    storeDir,
    activeLink,
    packet,
    cleanup: () => rmSync(root, { recursive: true, force: true }),
  };
}

test('the bundled publisher executes through the deployed current-release symlink', async () => {
  const f = fixture();
  try {
    const release = path.join(f.root, 'release');
    mkdirSync(release);
    await build({
      entryPoints: ['scripts/publish-catalogue.ts'],
      bundle: true,
      platform: 'node',
      format: 'esm',
      outfile: path.join(release, 'publish-catalogue.mjs'),
    });
    symlinkSync(release, path.join(f.root, 'current'));
    const output = execFileSync(
      process.execPath,
      [
        path.join(f.root, 'current', 'publish-catalogue.mjs'),
        '--input',
        f.inputFile,
        '--store',
        f.storeDir,
      ],
      { encoding: 'utf8' },
    );
    const result = JSON.parse(output);
    assert.equal(result.activated, false);
    assert.equal(result.venues, 1);
    assert.equal(
      JSON.parse(readFileSync(path.join(result.directory, 'catalogue.json'), 'utf8')).venues[0]
        .city,
      'helsingborg',
    );
  } finally {
    f.cleanup();
  }
});

test('catalogue publication validates and stages immutable complete metadata without activation', async () => {
  const f = fixture();
  try {
    const prepared = await publishCatalogue({ inputFile: f.inputFile, storeDir: f.storeDir });
    assert.equal(prepared.activated, false);
    assert.equal(prepared.venues, 1);
    assert.equal(prepared.cities[1].id, 'helsingborg');
    const stored = JSON.parse(
      readFileSync(path.join(prepared.directory, 'catalogue.json'), 'utf8'),
    );
    assert.equal(stored.cities[1].id, 'helsingborg');
    assert.equal(stored.venues[0].city, 'helsingborg');
    assert.deepEqual(
      await publishCatalogue({ inputFile: f.inputFile, storeDir: f.storeDir }),
      prepared,
      'Same bytes reuse their immutable version',
    );
  } finally {
    f.cleanup();
  }
});

test('activation imports the venue index before atomically switching the catalogue pointer', async () => {
  const f = fixture();
  try {
    writeFileSync(path.join(f.root, 'catalogue.json'), JSON.stringify(f.packet));
    symlinkSync(f.root, f.activeLink);
    const result = await publishCatalogue({
      ...f,
      activeLink: f.activeLink,
      loadMapManifest: async () => mapManifest(),
      importVenues: async (venues, file) => {
        assert.equal(
          realpathSync(f.activeLink),
          f.root,
          'Previous catalogue remains active during import',
        );
        // Coordinates travel with the index so venue reports can check proximity.
        assert.deepEqual(venues, [
          { key: 'helsingborg-new-pub', name: 'New pub', latitude: 56.0465, longitude: 12.6945 },
        ]);
        assert.deepEqual(JSON.parse(readFileSync(file, 'utf8')), venues);
      },
    });
    assert.equal(result.activated, true);
    assert.equal(realpathSync(f.activeLink), result.directory);
  } finally {
    f.cleanup();
  }
});

test('invalid metadata and failed venue index imports leave the current catalogue unchanged', async () => {
  const f = fixture();
  try {
    writeFileSync(path.join(f.root, 'catalogue.json'), JSON.stringify(f.packet));
    symlinkSync(f.root, f.activeLink);
    await assert.rejects(
      publishCatalogue({ ...f, activeLink: f.activeLink }),
      /Convex venue index/,
    );
    await assert.rejects(
      publishCatalogue({
        ...f,
        activeLink: f.activeLink,
        loadMapManifest: async () => mapManifest(),
        importVenues: async () => {
          throw Error('Import unavailable');
        },
      }),
      /Import unavailable/,
    );
    assert.equal(realpathSync(f.activeLink), f.root);
    f.packet.venues[0].city = 'not-defined';
    writeFileSync(f.inputFile, JSON.stringify(f.packet));
    await assert.rejects(
      publishCatalogue({ inputFile: f.inputFile, storeDir: f.storeDir }),
      /Unknown catalogue city/,
    );
    assert.equal(realpathSync(f.activeLink), f.root);
  } finally {
    f.cleanup();
  }
});

test('city activation requires published map archives before modifying the venue index', async () => {
  const f = fixture();
  let imports = 0;
  try {
    writeFileSync(path.join(f.root, 'catalogue.json'), JSON.stringify(f.packet));
    symlinkSync(f.root, f.activeLink);
    await assert.rejects(
      publishCatalogue({
        ...f,
        activeLink: f.activeLink,
        loadMapManifest: async () => mapManifest(['oslo']),
        importVenues: async () => {
          imports++;
        },
      }),
      /Missing downloadable maps.*helsingborg.*staged catalogue/,
    );
    assert.equal(imports, 0);
    assert.equal(realpathSync(f.activeLink), f.root);
    await assert.rejects(
      publishCatalogue({
        ...f,
        activeLink: f.activeLink,
        loadMapManifest: async () => ({ version: 'broken' }),
        importVenues: async () => {
          imports++;
        },
      }),
    );
    assert.equal(imports, 0);
    assert.equal(realpathSync(f.activeLink), f.root);
  } finally {
    f.cleanup();
  }
});

test('unchanged original six cities can publish against a legacy manifest without bounds metadata', async () => {
  const f = fixture();
  try {
    f.packet.cities = Object.values(BOOTSTRAP_CITIES);
    f.packet.venues[0].city = 'oslo';
    writeFileSync(f.inputFile, JSON.stringify(f.packet));
    writeFileSync(path.join(f.root, 'catalogue.json'), JSON.stringify(f.packet));
    symlinkSync(f.root, f.activeLink);
    const legacy = mapManifest(Object.keys(BOOTSTRAP_CITIES));
    const { cityBounds: _bounds, ...manifest } = legacy;
    const result = await publishCatalogue({
      ...f,
      activeLink: f.activeLink,
      loadMapManifest: async () => manifest,
      importVenues: async () => {},
    });
    assert.equal(result.activated, true);
    assert.equal(result.cities.length, 6);
    assert.equal(realpathSync(f.activeLink), result.directory);
  } finally {
    f.cleanup();
  }
});

test('new cities and same-ID expansions require sufficient published archive bounds before index changes', async () => {
  const f = fixture();
  let imports = 0;
  const activate = (manifest: unknown) =>
    publishCatalogue({
      ...f,
      activeLink: f.activeLink,
      loadMapManifest: async () => manifest,
      importVenues: async () => {
        imports++;
      },
    });
  try {
    writeFileSync(path.join(f.root, 'catalogue.json'), JSON.stringify(f.packet));
    symlinkSync(f.root, f.activeLink);
    const { cityBounds: _bounds, ...missingBounds } = mapManifest();
    await assert.rejects(activate(missingBounds), /map bounds.*helsingborg.*explicit bounds/);
    const tooNarrow = mapManifest();
    tooNarrow.cityBounds.helsingborg = [12.65, 56, 12.85, 56.15];
    await assert.rejects(activate(tooNarrow), /map bounds.*helsingborg/);
    assert.equal(imports, 0);
    assert.equal(realpathSync(f.activeLink), f.root);

    f.packet.cities = [
      f.packet.cities[1],
      {
        ...BOOTSTRAP_CITIES.oslo,
        bounds: [10.5, 59.8, 10.98, 60.04],
      },
    ];
    f.packet.venues[0].city = 'oslo';
    writeFileSync(f.inputFile, JSON.stringify(f.packet));
    await assert.rejects(activate(missingBounds), /map bounds.*oslo.*explicit bounds/);
    assert.equal(imports, 0);
    assert.equal(realpathSync(f.activeLink), f.root);
    const expanded = mapManifest();
    expanded.cityBounds.oslo = [10.4, 59.7, 11, 60.1];
    const result = await activate(expanded);
    assert.equal(result.activated, true);
    assert.equal(imports, 1);
    assert.equal(realpathSync(f.activeLink), result.directory);
  } finally {
    f.cleanup();
  }
});

test('initial activation accepts equivalent quantized coverage with no existing active link', async () => {
  const f = fixture();
  try {
    const manifest = mapManifest();
    manifest.cityBounds.helsingborg = [12.6200001, 56.0000001, 12.8499999, 56.1499999];
    let imports = 0;
    const result = await publishCatalogue({
      ...f,
      activeLink: f.activeLink,
      loadMapManifest: async () => manifest,
      importVenues: async () => {
        assert.throws(() => readlinkSync(f.activeLink), { code: 'ENOENT' });
        imports++;
      },
    });
    assert.equal(result.activated, true);
    assert.equal(imports, 1);
    assert.equal(realpathSync(f.activeLink), result.directory);
  } finally {
    f.cleanup();
  }
});

function eightCityFixture() {
  const f = fixture();
  const german = ['hamburg', 'berlin'].map((id) => ({
    ...BOOTSTRAP_CITIES.oslo,
    id,
    name: id,
    localName: id,
    country: 'Germany',
    countryCode: 'DE',
    currency: 'EUR' as const,
    timeZone: 'Europe/Berlin',
  }));
  const venue = f.packet.venues[0];
  const nordicVenues = Array.from({ length: 5263 }, (_, i) => ({
    ...venue,
    id: 'oslo-test-' + i,
    city: 'oslo',
  }));
  const active = {
    ...f.packet,
    cities: [...Object.values(BOOTSTRAP_CITIES), ...german],
    venues: [
      ...nordicVenues,
      ...german.flatMap((city, index) =>
        Array.from({ length: index === 0 ? 98 : 83 }, (_, i) => ({
          ...venue,
          id: city.id + '-test-' + i,
          city: city.id,
        })),
      ),
    ],
  };
  writeFileSync(path.join(f.root, 'catalogue.json'), JSON.stringify(active));
  symlinkSync(f.root, f.activeLink);
  const incoming = {
    ...active,
    cities: Object.values(BOOTSTRAP_CITIES),
    venues: [
      ...nordicVenues,
      ...Array.from({ length: 7 }, (_, i) => ({
        ...venue,
        id: 'oslo-added-' + i,
        city: 'oslo',
      })),
    ],
  };
  writeFileSync(f.inputFile, JSON.stringify(incoming));
  return { ...f, active, incoming };
}

test('rejects the eight-city/5444 to six-city/5270 legacy HTTP regression before import', async () => {
  const f = eightCityFixture();
  let imports = 0;
  try {
    assert.equal(f.active.cities.length, 8);
    assert.equal(f.active.venues.length, 5444);
    assert.equal(f.incoming.cities.length, 6);
    assert.equal(f.incoming.venues.length, 5270);
    const original = readFileSync(path.join(f.activeLink, 'catalogue.json'), 'utf8');
    const activate = (retireCities?: string[]) =>
      publishCatalogue({
        ...f,
        retireCities,
        // Coverage is complete for the incoming packet; it cannot catch this loss.
        loadMapManifest: async () => mapManifest(Object.keys(BOOTSTRAP_CITIES)),
        importVenues: async () => {
          imports++;
        },
      });
    await assert.rejects(activate(), /omit published cities: hamburg, berlin/);
    await assert.rejects(activate(['hamburg']), /omit published cities: berlin/);
    assert.equal(imports, 0);
    assert.equal(realpathSync(f.activeLink), f.root);
    assert.equal(readFileSync(path.join(f.activeLink, 'catalogue.json'), 'utf8'), original);
    // Staging remains possible even when the candidate cannot be activated.
    assert.equal(
      (await publishCatalogue({ inputFile: f.inputFile, storeDir: f.storeDir })).activated,
      false,
    );
    const result = await activate(['hamburg', 'berlin']);
    assert.equal(result.cities.length, 6);
    assert.equal(imports, 1);
    assert.equal(realpathSync(f.activeLink), result.directory);
  } finally {
    f.cleanup();
  }
});

test('retaining all published cities permits revised records and individual venue removals', async () => {
  const f = eightCityFixture();
  try {
    const revised = {
      ...f.active,
      venues: f.active.venues.slice(1).map((venue) => ({ ...venue, name: 'Revised pub' })),
    };
    writeFileSync(f.inputFile, JSON.stringify(revised));
    const manifest = mapManifest(Object.keys(BOOTSTRAP_CITIES));
    for (const city of f.active.cities.slice(6)) {
      manifest.cities[city.id] = {
        ...manifest.cities.oslo,
        path: 'releases/test/' + city.id + '.pmtiles',
      };
      manifest.cityBounds[city.id] = city.bounds;
    }
    let imports = 0;
    const result = await publishCatalogue({
      ...f,
      loadMapManifest: async () => manifest,
      importVenues: async (venues) => {
        imports++;
        assert.equal(venues.length, 5443);
        assert.equal(venues[0].name, 'Revised pub');
        assert.equal(realpathSync(f.activeLink), f.root);
      },
    });
    assert.equal(imports, 1);
    assert.equal(result.cities.length, 8);
    assert.equal(realpathSync(f.activeLink), result.directory);
  } finally {
    f.cleanup();
  }
});

test('a reviewed retired-ID correction never reuses an earlier index for identical catalogue bytes', async () => {
  const f = fixture();
  try {
    const old = await publishCatalogue({ inputFile: f.inputFile, storeDir: f.storeDir });
    const result = await publishCatalogue({
      ...f,
      activeLink: f.activeLink,
      venueIdRedirects: { 'retired-pub-id': 'helsingborg-new-pub' },
      loadMapManifest: async () => mapManifest(),
      importVenues: async (venues, file) => {
        assert.deepEqual(JSON.parse(readFileSync(file, 'utf8')), venues);
        assert.ok(venues.some((row) => row.key === 'retired-pub-id'));
        assert.equal(
          (JSON.parse(readFileSync(file, 'utf8')) as { canonicalKey?: string }[])[1].canonicalKey,
          'helsingborg-new-pub',
        );
      },
    });
    assert.equal(result.sha256, old.sha256);
    assert.equal(result.directory, old.directory);
    assert.equal(result.venues, 1, 'A redirect is not another physical venue');
  } finally {
    f.cleanup();
  }
});

test('legacy metadata-less active catalogues still protect all six bootstrap cities', async () => {
  const f = fixture();
  try {
    writeFileSync(
      path.join(f.root, 'catalogue.json'),
      JSON.stringify({ fetchedAt: f.packet.fetchedAt, source: f.packet.source, venues: [] }),
    );
    symlinkSync(f.root, f.activeLink);
    let imports = 0;
    const activate = () =>
      publishCatalogue({
        ...f,
        loadMapManifest: async () => mapManifest(Object.keys(BOOTSTRAP_CITIES)),
        importVenues: async () => {
          imports++;
        },
      });
    await assert.rejects(activate(), /omit published cities:.*lund/);
    assert.equal(imports, 0);
    assert.equal(realpathSync(f.activeLink), f.root);
    writeFileSync(
      f.inputFile,
      JSON.stringify({ ...f.packet, cities: Object.values(BOOTSTRAP_CITIES), venues: [] }),
    );
    assert.equal((await activate()).activated, true);
    assert.equal(imports, 1);
  } finally {
    f.cleanup();
  }
});

test('unreadable or malformed active state fails closed, including with retirement opt-in', async () => {
  for (const state of [
    'dangling',
    'missing-file',
    'invalid-json',
    'invalid-catalogue',
    'bad-cities',
  ]) {
    const f = fixture();
    let imports = 0;
    try {
      symlinkSync(state === 'dangling' ? path.join(f.root, 'absent') : f.root, f.activeLink);
      const originalTarget = readlinkSync(f.activeLink);
      if (state === 'invalid-json') writeFileSync(path.join(f.root, 'catalogue.json'), '{');
      if (state === 'invalid-catalogue') writeFileSync(path.join(f.root, 'catalogue.json'), '{}');
      if (state === 'bad-cities')
        writeFileSync(
          path.join(f.root, 'catalogue.json'),
          JSON.stringify({ ...f.packet, cities: [] }),
        );
      await assert.rejects(
        publishCatalogue({
          ...f,
          retireCities: Object.keys(BOOTSTRAP_CITIES),
          loadMapManifest: async () => mapManifest(),
          importVenues: async () => {
            imports++;
          },
        }),
        (error: unknown) => error instanceof Error,
        state,
      );
      assert.equal(imports, 0, state);
      assert.equal(readlinkSync(f.activeLink), originalTarget, state);
      assert.equal(
        readFileSync(f.inputFile, 'utf8'),
        JSON.stringify(f.packet),
        'Staging input remains untouched',
      );
      // A broken live state must not block a staging-only operation.
      assert.equal(
        (await publishCatalogue({ inputFile: f.inputFile, storeDir: f.storeDir })).activated,
        false,
      );
    } finally {
      f.cleanup();
    }
  }
});

test('catalogue publication remains readable to the service under a private operator umask', async () => {
  const f = fixture();
  const previous = process.umask(0o077);
  try {
    const result = await publishCatalogue({ inputFile: f.inputFile, storeDir: f.storeDir });
    const { statSync } = await import('node:fs');
    assert.equal(statSync(result.directory).mode & 0o777, 0o755);
    assert.equal(statSync(path.join(result.directory, 'catalogue.json')).mode & 0o777, 0o644);
    assert.equal(statSync(path.join(result.directory, 'venues.json')).mode & 0o777, 0o644);
  } finally {
    process.umask(previous);
    rmSync(f.root, { recursive: true, force: true });
  }
});
