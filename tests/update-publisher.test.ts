import test from 'node:test';
import assert from 'node:assert/strict';
import {
  mkdtempSync,
  mkdirSync,
  writeFileSync,
  readFileSync,
  rmSync,
  chmodSync,
  readdirSync,
  existsSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { createHash, verify, X509Certificate } from 'node:crypto';
import { readContained } from '../server/hosted/files';
import { expoUpdate as respond } from '../server/hosted/responses';

const expoUpdate = (request: Request, updates: string) =>
  respond(request, (name) => readContained(updates, name));

const androidRuntime = '0ac4c5310e30e8ff161253299ab56c63f72c8b1e';
const androidFingerprint = '80c36f6e4ba8009c610a7c345960b9320d5a4615';
const playRelease = {
  packageName: 'dev.stef.gaute',
  track: 'alpha',
  versionCode: 1051,
  runtimeVersion: androidRuntime,
  buildFingerprint: androidFingerprint,
};

test('the publisher and rollback tool sign platform-isolated payloads and reject key mismatch', async (t) => {
  const root = mkdtempSync(path.join(tmpdir(), 'gaute-ota-signing-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  for (const dir of ['certificates', 'dist-update', 'bin']) mkdirSync(path.join(root, dir));
  const signingKey = path.join(root, 'private.pem');
  const cert = path.join(root, 'certificates/update-certificate.pem');
  const certificate = spawnSync(
    'openssl',
    [
      'req',
      '-x509',
      '-newkey',
      'rsa:2048',
      '-nodes',
      '-keyout',
      signingKey,
      '-out',
      cert,
      '-subj',
      '/CN=Gaute test',
      '-days',
      '1',
    ],
    { stdio: 'ignore' },
  );
  assert.equal(certificate.status, 0);
  const mock = path.join(root, 'bin/npx');
  writeFileSync(
    mock,
    `#!/bin/sh
if [ "$1" = expo ]; then printf '{"version":"0.1.0","android":{"package":"%s"}}' "$TEST_ANDROID_PACKAGE"; exit 0; fi
if [ "$1" = expo-updates ] && [ "$2" = runtimeversion:resolve ]; then
  if [ "$4" = ios ]; then printf '{"runtimeVersion":"%s"}' "$TEST_IOS_RUNTIME";
  else printf '{"runtimeVersion":"%s"}' "$TEST_ANDROID_RUNTIME"; fi
  exit 0
fi
exit 99
`,
  );
  chmodSync(mock, 0o755);
  const bytes = Buffer.from('--color-background bg-background #FAF8FC #151019');
  writeFileSync(
    path.join(root, 'dist-update/android.hbc'),
    Buffer.concat([bytes, Buffer.from('android')]),
  );
  writeFileSync(path.join(root, 'dist-update/ios.hbc'), Buffer.concat([bytes, Buffer.from('ios')]));
  writeFileSync(path.join(root, 'dist-update/image'), 'shared bitmap');
  writeFileSync(
    path.join(root, 'dist-update/metadata.json'),
    JSON.stringify({
      fileMetadata: Object.fromEntries(
        ['android', 'ios'].map((platform) => [
          platform,
          { bundle: platform + '.hbc', assets: [{ path: 'image', ext: 'png' }] },
        ]),
      ),
    }),
  );
  const publish = (
    runtime = 'ios-runtime',
    args: string[] = [],
    fingerprint = androidFingerprint,
    packageName = 'dev.stef.gaute',
    environment: Record<string, string | undefined> = {},
  ) =>
    spawnSync(
      process.execPath,
      [
        '--experimental-strip-types',
        path.resolve('scripts/publish-update.ts'),
        '--skip-export',
        ...args,
      ],
      {
        cwd: root,
        encoding: 'utf8',
        env: {
          ...process.env,
          PATH: path.join(root, 'bin') + path.delimiter + process.env.PATH,
          GAUTE_UPDATE_KEY: signingKey,
          GAUTE_RUNTIME_VERSION: fingerprint,
          GAUTE_IOS_RUNTIME_VERSION: runtime,
          GAUTE_PUBLISHED_PLAY: 'GAUTE_PLAY_RELEASE=' + JSON.stringify(playRelease) + '\nSSH done',
          GAUTE_PLAY_RELEASE_FILE: '',
          TEST_IOS_RUNTIME: runtime,
          TEST_ANDROID_RUNTIME: fingerprint,
          TEST_ANDROID_PACKAGE: packageName,
          ...environment,
        },
      },
    );
  const first = publish();
  assert.equal(first.status, 0, first.stderr);
  const publicKey = new X509Certificate(readFileSync(cert)).publicKey;
  const payloads: Record<string, string> = {};
  for (const platform of ['android', 'ios']) {
    const prefix = platform === 'ios' ? 'updates/ios' : 'updates';
    const payload = JSON.parse(readFileSync(path.join(root, prefix, 'current.json'), 'utf8'));
    payloads[platform] = payload.manifest;
    assert.equal(
      verify(
        'RSA-SHA256',
        Buffer.from(payload.manifest),
        publicKey,
        Buffer.from(payload.signature, 'base64'),
      ),
      true,
    );
    const manifest = JSON.parse(payload.manifest);
    assert.equal(manifest.metadata.platform, platform);
    assert.equal(manifest.runtimeVersion, platform === 'android' ? androidRuntime : 'ios-runtime');
    const assetFile = path.join(
      root,
      'updates/assets',
      new URL(manifest.launchAsset.url).pathname.split('/').at(-1)!,
    );
    assert.equal(
      createHash('sha256').update(readFileSync(assetFile)).digest('base64url'),
      manifest.launchAsset.hash,
    );
    const tampered = payload.manifest.replace(platform, 'wrong-platform');
    assert.equal(
      verify(
        'RSA-SHA256',
        Buffer.from(tampered),
        publicKey,
        Buffer.from(payload.signature, 'base64'),
      ),
      false,
    );
  }
  const second = publish('ios-next-runtime', ['--platform', 'ios']);
  assert.equal(second.status, 0, second.stderr);
  assert.equal(
    JSON.parse(readFileSync(path.join(root, 'updates/current.json'), 'utf8')).manifest,
    payloads.android,
  );
  assert.equal(
    JSON.parse(readFileSync(path.join(root, 'updates/ios/runtimes/ios-runtime.json'), 'utf8'))
      .manifest,
    payloads.ios,
  );
  assert.equal(
    JSON.parse(
      JSON.parse(readFileSync(path.join(root, 'updates/ios/current.json'), 'utf8')).manifest,
    ).runtimeVersion,
    'ios-next-runtime',
  );
  const previous = readFileSync(path.join(root, 'updates/ios/current.json'), 'utf8');
  const rollback = (platform: string, runtime: string) =>
    spawnSync(
      process.execPath,
      [
        '--experimental-strip-types',
        path.resolve('scripts/rollback-update.ts'),
        '--platform',
        platform,
        '--runtime',
        runtime,
      ],
      { cwd: root, encoding: 'utf8', env: { ...process.env, GAUTE_UPDATE_KEY: signingKey } },
    );
  const request = (platform: string, runtime: string, accept = 'multipart/mixed') =>
    new Request('https://gaute.beer/updates', {
      headers: { 'expo-platform': platform, 'expo-runtime-version': runtime, accept },
    });
  for (const platform of ['android', 'ios']) {
    const runtime = platform === 'android' ? androidRuntime : 'ios-runtime';
    const result = rollback(platform, runtime);
    assert.equal(result.status, 0, result.stderr);
    const prefix = platform === 'ios' ? 'updates/ios' : 'updates';
    const file = path.join(root, prefix, 'rollbacks', runtime + '.json');
    const payload = JSON.parse(readFileSync(file, 'utf8'));
    const response = await expoUpdate(request(platform, runtime), path.join(root, 'updates'));
    assert.equal(response.status, 200);
    assert.match(response.headers.get('content-type')!, /^multipart\/mixed/);
    const body = await response.text();
    assert.match(body, /name="directive"/);
    const signedBody = body.split('\r\n\r\n')[1].split('\r\n--')[0];
    const signature = /expo-signature: sig="([^"]+)"/.exec(body)![1];
    assert.equal(signedBody, payload.directive, 'Serve precisely the bytes that were signed');
    assert.equal(
      verify('RSA-SHA256', Buffer.from(signedBody), publicKey, Buffer.from(signature, 'base64')),
      true,
    );
    const directive = JSON.parse(signedBody);
    assert.equal(directive.type, 'rollBackToEmbedded');
    assert.deepEqual(directive.extra, { platform, runtimeVersion: runtime });
    assert.ok(Date.parse(directive.parameters.commitTime) <= Date.now());
    assert.equal(
      verify(
        'RSA-SHA256',
        Buffer.from(signedBody.replace('rollBackToEmbedded', 'other')),
        publicKey,
        Buffer.from(signature, 'base64'),
      ),
      false,
    );
    for (const accept of ['application/expo+json', 'application/json, multipart/mixed;q=0']) {
      assert.equal(
        (await expoUpdate(request(platform, runtime, accept), path.join(root, 'updates'))).status,
        406,
      );
    }
    const headRequest = new Request(request(platform, runtime), { method: 'HEAD' });
    assert.equal(await (await expoUpdate(headRequest, path.join(root, 'updates'))).text(), '');
    assert.equal(
      (await expoUpdate(request(platform, 'other-runtime'), path.join(root, 'updates'))).status,
      204,
    );
    const wrongPlatform = platform === 'ios' ? 'android' : 'ios';
    assert.equal(
      (await expoUpdate(request(wrongPlatform, runtime), path.join(root, 'updates'))).status,
      204,
    );
    writeFileSync(
      file,
      JSON.stringify({
        ...payload,
        directive: JSON.stringify({
          ...directive,
          extra: { ...directive.extra, platform: wrongPlatform },
        }),
      }),
    );
    assert.equal(
      (await expoUpdate(request(platform, runtime), path.join(root, 'updates'))).status,
      503,
    );
    writeFileSync(file, JSON.stringify(payload));
  }
  assert.notEqual(rollback('web', 'ios-runtime').status, 0);
  assert.notEqual(rollback('ios', '../private').status, 0);
  const rollbackFile = path.join(root, 'updates/ios/rollbacks/ios-runtime.json');
  const previousRollback = readFileSync(rollbackFile, 'utf8');
  assert.equal(publish('ios-next-runtime', ['--platform', 'ios']).status, 0);
  assert.equal(
    readFileSync(rollbackFile, 'utf8'),
    previousRollback,
    'Publishing must not silently cancel recovery',
  );
  const canonicalFile = path.join(root, 'updates/runtimes', androidRuntime + '.json');
  const canonicalPayload = readFileSync(canonicalFile, 'utf8');
  const current = JSON.parse(
    JSON.parse(readFileSync(path.join(root, 'updates/current.json'), 'utf8')).manifest,
  );
  assert.equal(current.runtimeVersion, androidRuntime);
  assert.equal(current.extra.expoClient.runtimeVersion, androidRuntime);
  assert.deepEqual(current.metadata, { channel: 'production', platform: 'android' });
  assert.deepEqual(Object.keys(current.extra), ['expoClient']);
  assert.deepEqual(readdirSync(path.join(root, 'updates/runtimes')), [androidRuntime + '.json']);
  assert.equal(
    existsSync(path.join(root, 'updates/runtimes', androidFingerprint + '.json')),
    false,
  );

  const futureFingerprint = 'f'.repeat(40);
  const future = publish('ios-next-runtime', ['--platform', 'android'], futureFingerprint);
  assert.equal(future.status, 0, future.stderr);
  const futureCurrent = JSON.parse(
    JSON.parse(readFileSync(path.join(root, 'updates/current.json'), 'utf8')).manifest,
  );
  assert.equal(futureCurrent.runtimeVersion, futureFingerprint);
  assert.equal(futureCurrent.extra.expoClient.runtimeVersion, futureFingerprint);
  assert.deepEqual(Object.keys(futureCurrent.extra), ['expoClient']);
  assert.equal(readFileSync(canonicalFile, 'utf8'), canonicalPayload);
  const futureFile = path.join(root, 'updates/runtimes', futureFingerprint + '.json');
  rmSync(futureFile);
  const newer = publish('ios-next-runtime', ['--platform', 'android'], 'e'.repeat(40));
  assert.equal(newer.status, 0, newer.stderr);
  assert.equal(
    existsSync(futureFile),
    false,
    'Do not recreate a previous Android runtime fallback',
  );
  assert.equal(readFileSync(canonicalFile, 'utf8'), canonicalPayload);

  const recordFile = path.join(root, 'play-release.json');
  writeFileSync(recordFile, JSON.stringify(playRelease));
  const fromFile = publish(
    'ios-next-runtime',
    ['--platform', 'android'],
    androidFingerprint,
    'dev.stef.gaute',
    { GAUTE_PUBLISHED_PLAY: '', GAUTE_PLAY_RELEASE_FILE: recordFile },
  );
  assert.equal(fromFile.status, 0, fromFile.stderr);
  assert.equal(
    JSON.parse(JSON.parse(readFileSync(canonicalFile, 'utf8')).manifest).runtimeVersion,
    androidRuntime,
  );
  const beforeRejected = readFileSync(path.join(root, 'updates/current.json'), 'utf8');
  for (const invalid of [
    {},
    { ...playRelease, packageName: 'dev.stef.gautesbeercorner' },
    { ...playRelease, track: 'internal' },
    { ...playRelease, runtimeVersion: '../private' },
    { ...playRelease, buildFingerprint: undefined },
    { ...playRelease, versionCode: 0 },
  ]) {
    const rejected = publish(
      'ios-next-runtime',
      ['--platform', 'android'],
      androidFingerprint,
      'dev.stef.gaute',
      { GAUTE_PUBLISHED_PLAY: 'GAUTE_PLAY_RELEASE=' + JSON.stringify(invalid) },
    );
    assert.notEqual(rejected.status, 0);
    assert.match(rejected.stderr, /Missing or invalid published Play release/);
    assert.equal(readFileSync(path.join(root, 'updates/current.json'), 'utf8'), beforeRejected);
  }
  const missing = publish(
    'ios-next-runtime',
    ['--platform', 'android'],
    androidFingerprint,
    'dev.stef.gaute',
    { GAUTE_PUBLISHED_PLAY: '' },
  );
  assert.notEqual(missing.status, 0);
  assert.match(missing.stderr, /Missing or ambiguous Play publication record/);
  const wrongPackage = publish(
    'ios-next-runtime',
    ['--platform', 'android'],
    androidFingerprint,
    'dev.stef.gautesbeercorner',
  );
  assert.notEqual(wrongPackage.status, 0);
  assert.match(wrongPackage.stderr, /package does not match/);
  const changedDuringExport = publish(
    'ios-next-runtime',
    ['--platform', 'android'],
    androidFingerprint,
    'dev.stef.gaute',
    { TEST_ANDROID_RUNTIME: 'd'.repeat(40) },
  );
  assert.notEqual(changedDuringExport.status, 0);
  assert.match(changedDuringExport.stderr, /fingerprint changed while preparing/);
  assert.equal(readFileSync(path.join(root, 'updates/current.json'), 'utf8'), beforeRejected);
  const iosWithoutPlay = publish(
    'ios-next-runtime',
    ['--platform', 'ios'],
    androidFingerprint,
    'dev.stef.gaute',
    { GAUTE_PUBLISHED_PLAY: '' },
  );
  assert.equal(iosWithoutPlay.status, 0, iosWithoutPlay.stderr);
  spawnSync('openssl', ['genrsa', '-out', signingKey, '2048'], { stdio: 'ignore' });
  const rollbackMismatch = rollback('ios', 'ios-runtime');
  assert.notEqual(rollbackMismatch.status, 0);
  assert.match(rollbackMismatch.stderr, /does not match the trusted certificate/);
  assert.equal(readFileSync(rollbackFile, 'utf8'), previousRollback);
  const beforeMismatch = readFileSync(path.join(root, 'updates/ios/current.json'), 'utf8');
  const mismatch = publish('ios-next-runtime', ['--platform', 'ios']);
  assert.notEqual(mismatch.status, 0);
  assert.match(mismatch.stderr, /does not match the trusted certificate/);
  assert.notEqual(beforeMismatch, previous);
  assert.equal(readFileSync(path.join(root, 'updates/ios/current.json'), 'utf8'), beforeMismatch);
});
