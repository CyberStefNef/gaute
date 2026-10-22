import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  mkdtempSync,
  readFileSync,
  realpathSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { publishCatalogue } from '../scripts/publish-catalogue';
import { BOOTSTRAP_CITIES } from '../src/lib/cities';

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
        municipalityCode: '1283',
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
        assert.deepEqual(venues, [{ key: 'helsingborg-new-pub', name: 'New pub' }]);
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
