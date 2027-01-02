import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import {
  downloadPlayState,
  publishedPlay,
  publishMaps,
  publishRelease,
  storeBackup,
  uploadPlayState,
} from '../scripts/deploy/cloudflare.mjs';
import {
  nativePublicationAllowed,
  publishedNativeFromOutput,
} from '../scripts/native-release-needed.mjs';
import { publishLiveCatalogue } from '../scripts/publish-live-catalogue';
import { syntheticCatalogue } from './fixtures/catalogue';

const androidRuntime = 'a'.repeat(40);
const iosRuntime = 'ios-runtime';
function folder(t: { after(action: () => void): void }) {
  const root = mkdtempSync(path.join(tmpdir(), 'gaute-cloudflare-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  return root;
}
/** Runs the wrangler commands the scripts use against objects in memory. */
function cloudflare(objects: Record<string, string> = {}) {
  const calls: string[] = [];
  const state = { failPut: '', failGet: false };
  const ok = (output = '') => ({ ok: true, output, error: '' });
  const failed = (error: string) => ({ ok: false, output: '', error });
  const run = (args: string[]) => {
    const option = (name: string) => args[args.indexOf(name) + 1]!;
    if (args[0] === 'r2' && args[1] === 'object') {
      assert.ok(args.includes('--remote'), 'Local storage must never stand in for production');
      const key = args[3]!.replace(/^gaute-files\//, '');
      calls.push(`${args[2]} ${key}`);
      if (args[2] === 'get') {
        if (state.failGet) return failed('network unreachable');
        return key in objects ? ok(objects[key]) : failed('The specified key does not exist.');
      }
      if (args[2] === 'delete') delete objects[key];
      else {
        if (key === state.failPut) {
          state.failPut = '';
          return failed('storage outage');
        }
        objects[key] = readFileSync(option('--file'), 'utf8');
      }
      return ok();
    }
    if (args[0] === 'r2' && args[1] === 'bulk') {
      const list = JSON.parse(readFileSync(option('--filename'), 'utf8'));
      for (const { key, file } of list) objects[key] = readFileSync(file, 'utf8');
      calls.push('bulk ' + list.map((entry: { key: string }) => entry.key).sort());
      return ok();
    }
    calls.push(args[0]!);
    return ok();
  };
  return { objects, calls, state, run };
}
function release(root: string, runNumber: number, name: string) {
  const write = (file: string, text: string) => {
    mkdirSync(path.dirname(path.join(root, file)), { recursive: true });
    writeFileSync(path.join(root, file), text);
  };
  write('release.json', JSON.stringify({ sourceCommit: name, runNumber, runAttempt: 1 }));
  write('updates/assets/' + name, 'bundle ' + name);
  for (const [platform, runtime] of [
    ['android', androidRuntime],
    ['ios', iosRuntime],
  ] as const) {
    const packet = JSON.stringify({
      manifest: JSON.stringify({
        id: name + platform,
        runtimeVersion: runtime,
        metadata: { platform },
        extra: {
          expoClient: { runtimeVersion: runtime, android: { package: 'dev.stef.gaute' } },
        },
      }),
      signature: 'signed',
    });
    const prefix = platform === 'ios' ? 'updates/ios/' : 'updates/';
    write(prefix + 'current.json', packet);
    write(prefix + `runtimes/${runtime}.json`, packet);
  }
  const files = (readdirSync(root, { recursive: true, withFileTypes: true }) as any[])
    .filter((entry) => entry.isFile())
    .map((entry) => path.relative(root, path.join(entry.parentPath, entry.name)));
  write(
    'SHA256SUMS',
    files
      .map(
        (file) =>
          createHash('sha256')
            .update(readFileSync(path.join(root, file)))
            .digest('hex') +
          '  ' +
          file,
      )
      .join('\n') + '\n',
  );
  return root;
}
const healthy = async () => {};

test('a release publishes assets, the Worker, then manifests, and an older run changes nothing', async (t) => {
  const cloud = cloudflare();
  const next = release(folder(t), 8, 'next');
  assert.equal(await publishRelease(next, { run: cloud.run, healthy }), true);
  const order = [
    'bulk updates/assets/next',
    'deploy',
    `put updates/runtimes/${androidRuntime}.json`,
  ];
  const positions = [...order, 'put updates/current.json', 'put updates/ios/current.json'].map(
    (call) => cloud.calls.indexOf(call),
  );
  assert.ok(positions.every((position) => position >= 0));
  assert.ok(positions[0]! < positions[1]! && positions[1]! < positions[2]!);
  assert.equal(
    cloud.objects['updates/current.json'],
    readFileSync(path.join(next, 'updates/current.json'), 'utf8'),
  );
  assert.equal(JSON.parse(cloud.objects['release.json']!).runNumber, 8);

  const before = { ...cloud.objects };
  const older = release(folder(t), 7, 'older');
  assert.equal(await publishRelease(older, { run: cloud.run, healthy }), false);
  assert.deepEqual(cloud.objects, before);
});

test('a failed release restores the Worker and both platforms, and unreadable state stops it early', async (t) => {
  const cloud = cloudflare();
  await publishRelease(release(folder(t), 1, 'first'), { run: cloud.run, healthy });
  const manifests = () =>
    Object.fromEntries(
      Object.entries(cloud.objects).filter(
        ([key]) => key === 'release.json' || (key.startsWith('updates/') && key.endsWith('.json')),
      ),
    );
  const before = manifests();
  const second = release(folder(t), 2, 'second');

  cloud.state.failPut = 'updates/ios/current.json';
  await assert.rejects(
    () => publishRelease(second, { run: cloud.run, healthy }),
    /restored the previous application/,
  );
  assert.deepEqual(manifests(), before);
  assert.equal(cloud.calls.at(-1), 'rollback');

  await assert.rejects(
    () =>
      publishRelease(second, {
        run: cloud.run,
        healthy: async () => {
          throw Error('no answer');
        },
      }),
    /restored the previous application/,
  );
  assert.deepEqual(manifests(), before);

  // A network error is not an empty bucket: treating it as one would forget what to restore.
  cloud.state.failGet = true;
  cloud.calls.length = 0;
  await assert.rejects(() => publishRelease(second, { run: cloud.run, healthy }), /Could not read/);
  assert.equal(cloud.calls.includes('deploy'), false);

  cloud.state.failGet = false;
  writeFileSync(path.join(second, 'updates/assets/second'), 'changed');
  await assert.rejects(() => publishRelease(second, { run: cloud.run, healthy }), /checksum/);
});

test('maps publish their immutable files before the manifest and never reuse a version', (t) => {
  const root = folder(t);
  mkdirSync(path.join(root, 'releases/v2'), { recursive: true });
  writeFileSync(path.join(root, 'releases/v2/oslo.pmtiles'), 'map');
  writeFileSync(path.join(root, 'manifest.json'), JSON.stringify({ version: 'v2' }));
  const cloud = cloudflare({ 'maps/manifest.json': '{"version":"v1"}' });
  publishMaps(root, { run: cloud.run });
  assert.deepEqual(cloud.calls.slice(-2), [
    'bulk maps/releases/v2/oslo.pmtiles',
    'put maps/manifest.json',
  ]);
  assert.throws(() => publishMaps(root, { run: cloud.run }), /already published/);
});

test('Play records survive the bucket and reach both release checks as single JSON lines', (t) => {
  const root = folder(t);
  const record = (versionCode: number, runtime: string) => ({
    packageName: 'dev.stef.gaute',
    track: 'alpha',
    versionCode,
    runtimeVersion: runtime,
    buildFingerprint: runtime,
  });
  const published = record(1051, androidRuntime);
  const pending = record(1052, 'b'.repeat(40));
  const cloud = cloudflare({
    'play-release.json': JSON.stringify(published, null, 2),
    'play-candidates.json': JSON.stringify([published]),
  });
  downloadPlayState(root, { run: cloud.run });
  writeFileSync(
    path.join(root, 'play-candidates', pending.runtimeVersion + '.json'),
    JSON.stringify(pending, null, 2),
  );
  uploadPlayState('candidates', root, { run: cloud.run });
  assert.deepEqual(JSON.parse(cloud.objects['play-candidates.json']!), [published, pending]);

  const again = folder(t);
  downloadPlayState(again, { run: cloud.run });
  const output = publishedPlay(again, pending.runtimeVersion);
  assert.equal(output.trim().split('\n').length, 2);
  assert.deepEqual(publishedNativeFromOutput(output), published);
  const candidate = JSON.parse(output.split('\n')[1]!.slice('GAUTE_PLAY_CANDIDATE='.length));
  assert.equal(
    nativePublicationAllowed(
      pending.runtimeVersion,
      published,
      'workflow_dispatch',
      'true',
      candidate,
    ),
    false,
  );
  assert.match(publishedPlay(again, 'c'.repeat(40)), /GAUTE_PLAY_CANDIDATE=null\n$/);
  assert.throws(() => publishedPlay(again, '../x'), /Invalid native fingerprint/);
});

test('backups go to the private bucket under their own time', (t) => {
  const file = path.join(folder(t), 'export.zip');
  writeFileSync(file, 'export');
  const cloud = cloudflare();
  storeBackup(file, { run: cloud.run, now: new Date('2027-01-02T03:04:05Z') });
  assert.deepEqual(Object.keys(cloud.objects), ['gaute-backups/convex/2027-01-02T030405.zip']);
});

test('a full catalogue replacement keeps cities, needs maps and restores the index on failure', () => {
  const active = structuredClone(syntheticCatalogue) as any;
  const objects: Record<string, string> = {
    'catalogue/current.json': '{"hash":"active"}',
    'catalogue/active.json': JSON.stringify(active),
  };
  let failPointer = false;
  const files = {
    get: (key: string) => objects[key] ?? null,
    put(key: string, text: string) {
      if (failPointer && key === 'catalogue/current.json') throw Error('storage outage');
      objects[key] = text;
    },
  };
  const imported: string[] = [];
  const publish = (next: unknown, activate = true) =>
    publishLiveCatalogue({
      input: JSON.stringify(next),
      activate,
      files,
      importIndex: (rows) => imported.push(rows[0]!.name),
    });
  const next = structuredClone(active);
  next.venues[0].name = 'Renamed example pub';

  assert.equal(publish(next, false).activated, false);
  assert.throws(() => publish(next));
  assert.equal(imported.length, 0);
  assert.equal(objects['catalogue/current.json'], '{"hash":"active"}');

  const cities = publish(next, false).cities.map((city) => city.id);
  const asset = { path: 'releases/t/a.pmtiles', bytes: 1, sha256: 'a'.repeat(64) };
  objects['maps/manifest.json'] = JSON.stringify({
    version: 't',
    createdAt: '2026-12-01T00:00:00Z',
    resources: { ...asset, path: 'releases/t/resources.zip' },
    overview: asset,
    cities: Object.fromEntries(
      cities.map((id) => [id, { ...asset, path: `releases/t/${id}.pmtiles` }]),
    ),
    cityBounds: Object.fromEntries(cities.map((id) => [id, [-180, -85, 180, 85]])),
  });
  failPointer = true;
  assert.throws(() => publish(next), /storage outage/);
  assert.deepEqual(imported, ['Renamed example pub', active.venues[0].name]);
  failPointer = false;
  const { hash } = publish(next);
  assert.equal(JSON.parse(objects['catalogue/current.json']!).hash, hash);
  assert.ok(objects[`catalogue/${hash}.json`]);

  const smaller = structuredClone(next);
  const removed = smaller.cities?.pop();
  if (removed) {
    smaller.venues = smaller.venues.filter((venue: any) => venue.city !== removed.id);
    assert.throws(() => publish(smaller), /omit published cities/);
  }
});
