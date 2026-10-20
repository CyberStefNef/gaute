import assert from 'node:assert/strict';
import { test } from 'node:test';
import { access, mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { splitNativeExport } from '../scripts/split-native-export.mjs';

async function fixture(t: { after: (cleanup: () => Promise<void>) => void }) {
  const root = await mkdtemp(path.join(tmpdir(), 'gaute-export-'));
  t.after(() => rm(root, { recursive: true, force: true }));
  const web = path.join(root, 'web');
  const native = path.join(root, 'native');
  const bundle = '_expo/static/js/android/entry.hbc';
  const asset = 'assets/1234';
  const webFiles = ['index.html', '_expo/static/js/web/entry.js', 'assets/icon.1234.png'];
  const metadata = { fileMetadata: { android: { bundle, assets: [{ path: asset, ext: 'png' }] } } };
  async function write(file: string, bytes: string | Buffer) {
    await mkdir(path.dirname(file), { recursive: true });
    await writeFile(file, bytes);
  }
  await write(path.join(web, 'metadata.json'), JSON.stringify(metadata));
  await write(path.join(web, bundle), Buffer.from([0, 255, 17, 32]));
  await write(path.join(web, asset), 'native bitmap');
  for (const file of webFiles) await write(path.join(web, file), 'web:' + file);
  await write(path.join(native, 'obsolete-native-bundle'), 'old export');
  return { root, web, native, bundle, asset, metadata, webFiles, write };
}

test('shared Expo export preserves native bytes and keeps Android bundles out of the web/PWA payload', async (t) => {
  const f = await fixture(t);
  await splitNativeExport(f.web, f.native);
  assert.deepEqual(await readFile(path.join(f.native, f.bundle)), Buffer.from([0, 255, 17, 32]));
  assert.equal(await readFile(path.join(f.native, f.asset), 'utf8'), 'native bitmap');
  assert.deepEqual(
    JSON.parse(await readFile(path.join(f.native, 'metadata.json'), 'utf8')),
    f.metadata,
  );
  for (const file of [f.bundle, f.asset, 'metadata.json'])
    await assert.rejects(access(path.join(f.web, file)), { code: 'ENOENT' });
  for (const file of f.webFiles)
    assert.equal(await readFile(path.join(f.web, file), 'utf8'), 'web:' + file);
  await assert.rejects(access(path.join(f.native, 'obsolete-native-bundle')), { code: 'ENOENT' });
});

test('an incomplete Android export cannot discard the previous native payload or alter the website', async (t) => {
  const f = await fixture(t);
  await rm(path.join(f.web, f.asset));
  await assert.rejects(splitNativeExport(f.web, f.native), { code: 'ENOENT' });
  await access(path.join(f.web, f.bundle));
  assert.equal(await readFile(path.join(f.native, 'obsolete-native-bundle'), 'utf8'), 'old export');
});

test('missing Android metadata and escaping asset paths fail before modifying either output', async (t) => {
  const f = await fixture(t);
  for (const metadata of [
    { fileMetadata: {} },
    { fileMetadata: { android: { bundle: f.bundle, assets: [{ path: '../private' }] } } },
    { fileMetadata: { android: { bundle: '/absolute', assets: [] } } },
  ]) {
    await f.write(path.join(f.web, 'metadata.json'), JSON.stringify(metadata));
    await assert.rejects(splitNativeExport(f.web, f.native));
    await access(path.join(f.web, f.bundle));
    await access(path.join(f.native, 'obsolete-native-bundle'));
  }
});

test('repeated native asset references move one file and retain the SDK metadata', async (t) => {
  const f = await fixture(t);
  f.metadata.fileMetadata.android.assets.push({ path: f.asset, ext: 'png' });
  await f.write(path.join(f.web, 'metadata.json'), JSON.stringify(f.metadata));
  await splitNativeExport(f.web, f.native);
  assert.equal(await readFile(path.join(f.native, f.asset), 'utf8'), 'native bitmap');
  assert.deepEqual(
    JSON.parse(await readFile(path.join(f.native, 'metadata.json'), 'utf8')),
    f.metadata,
  );
});
test('a combined export separates iOS and Android bundles and moves shared assets once', async (t) => {
  const f = await fixture(t);
  const ios = { bundle: '_expo/static/js/ios/entry.hbc', assets: [{ path: f.asset, ext: 'png' }] };
  const metadata = { fileMetadata: { ...f.metadata.fileMetadata, ios } };
  await f.write(path.join(f.web, ios.bundle), Buffer.from([1, 2, 3]));
  await f.write(path.join(f.web, 'metadata.json'), JSON.stringify(metadata));
  await splitNativeExport(f.web, f.native);
  assert.deepEqual(await readFile(path.join(f.native, ios.bundle)), Buffer.from([1, 2, 3]));
  await access(path.join(f.native, f.bundle));
  assert.equal(await readFile(path.join(f.native, f.asset), 'utf8'), 'native bitmap');
  await assert.rejects(access(path.join(f.web, ios.bundle)), { code: 'ENOENT' });
  for (const file of f.webFiles) await access(path.join(f.web, file));
});
