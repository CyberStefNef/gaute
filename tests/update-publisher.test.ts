import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, rmSync, chmodSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { createHash, verify, X509Certificate } from 'node:crypto';
import { expoUpdate } from '../server/hosted/files';
import {
  ANDROID_RUNTIME_COMPATIBILITY,
  compatibleAndroidRuntimes,
} from '../scripts/deploy/android-runtime-compatibility.mjs';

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
    androidRuntime = 'android-runtime',
    packageName = 'dev.stef.gaute',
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
          GAUTE_RUNTIME_VERSION: androidRuntime,
          GAUTE_IOS_RUNTIME_VERSION: runtime,
          TEST_IOS_RUNTIME: runtime,
          TEST_ANDROID_RUNTIME: androidRuntime,
          TEST_ANDROID_PACKAGE: packageName,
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
    assert.equal(manifest.runtimeVersion, platform + '-runtime');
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
    const runtime = platform + '-runtime';
    const result = rollback(platform, runtime);
    assert.equal(result.status, 0, result.stderr);
    const prefix = platform === 'ios' ? 'updates/ios' : 'updates';
    const file = path.join(root, prefix, 'rollbacks', runtime + '.json');
    const payload = JSON.parse(readFileSync(file, 'utf8'));
    const response = expoUpdate(request(platform, runtime), path.join(root, 'updates'));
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
        expoUpdate(request(platform, runtime, accept), path.join(root, 'updates')).status,
        406,
      );
    }
    const headRequest = new Request(request(platform, runtime), { method: 'HEAD' });
    assert.equal(await expoUpdate(headRequest, path.join(root, 'updates')).text(), '');
    assert.equal(
      expoUpdate(request(platform, 'other-runtime'), path.join(root, 'updates')).status,
      204,
    );
    const wrongPlatform = platform === 'ios' ? 'android' : 'ios';
    assert.equal(
      expoUpdate(request(wrongPlatform, runtime), path.join(root, 'updates')).status,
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
    assert.equal(expoUpdate(request(platform, runtime), path.join(root, 'updates')).status, 503);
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
  const approved = ANDROID_RUNTIME_COMPATIBILITY[0];
  const bridgeFile = path.join(root, 'updates/runtimes', approved.installedRuntime + '.json');
  assert.equal(
    publish('ios-next-runtime', ['--platform', 'android'], approved.publishedRuntime).status,
    0,
  );
  const current = JSON.parse(
    JSON.parse(readFileSync(path.join(root, 'updates/current.json'), 'utf8')).manifest,
  );
  const bridgePayload = JSON.parse(readFileSync(bridgeFile, 'utf8'));
  const bridge = JSON.parse(bridgePayload.manifest);
  assert.deepEqual(current.extra.compatibleRuntimeVersions, [approved.installedRuntime]);
  assert.ok(Object.values(current.metadata).every((value) => typeof value === 'string'));
  assert.equal(bridge.runtimeVersion, approved.installedRuntime);
  assert.equal(bridge.extra.expoClient.runtimeVersion, approved.installedRuntime);
  assert.equal(bridge.metadata.platform, 'android');
  assert.equal(bridge.metadata.compatibleNativeRuntimeVersion, approved.publishedRuntime);
  assert.ok(Object.values(bridge.metadata).every((value) => typeof value === 'string'));
  assert.notEqual(bridge.id, current.id);
  assert.deepEqual(bridge.launchAsset, current.launchAsset);
  assert.deepEqual(bridge.assets, current.assets);
  assert.ok(
    verify(
      'RSA-SHA256',
      Buffer.from(bridgePayload.manifest),
      publicKey,
      Buffer.from(bridgePayload.signature, 'base64'),
    ),
  );
  assert.equal(
    expoUpdate(request('android', approved.installedRuntime), path.join(root, 'updates')).status,
    200,
  );
  assert.equal(
    expoUpdate(request('ios', approved.installedRuntime), path.join(root, 'updates')).status,
    204,
  );
  assert.equal(
    publish('ios-next-runtime', ['--platform', 'android'], approved.publishedRuntime).status,
    0,
  );
  assert.notEqual(JSON.parse(JSON.parse(readFileSync(bridgeFile, 'utf8')).manifest).id, bridge.id);
  for (const [runtime, packageName] of [
    ['future-unknown-runtime', 'dev.stef.gaute'],
    [approved.publishedRuntime, 'dev.stef.gautesbeercorner'],
    ['gaute-native-5', 'dev.stef.gaute'],
  ]) {
    rmSync(bridgeFile, { force: true });
    assert.deepEqual(compatibleAndroidRuntimes(runtime, packageName), []);
    assert.equal(
      publish('ios-next-runtime', ['--platform', 'android'], runtime, packageName).status,
      0,
    );
    assert.equal(
      JSON.parse(JSON.parse(readFileSync(path.join(root, 'updates/current.json'), 'utf8')).manifest)
        .extra.compatibleRuntimeVersions,
      undefined,
    );
    assert.throws(() => readFileSync(bridgeFile), /ENOENT/);
  }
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
