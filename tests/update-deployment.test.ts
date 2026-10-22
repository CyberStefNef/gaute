import test from 'node:test';
import assert from 'node:assert/strict';
import {
  mkdtempSync,
  mkdirSync,
  readFileSync,
  writeFileSync,
  rmSync,
  symlinkSync,
  readlinkSync,
  chmodSync,
  readdirSync,
  existsSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { spawnSync } from 'node:child_process';
import { ANDROID_RUNTIME_COMPATIBILITY } from '../scripts/deploy/android-runtime-compatibility.mjs';
import { updateRuntimePlan } from '../scripts/deploy/update-runtime-plan.mjs';

test('code deployment preserves the independently published catalogue and venue index', () => {
  const workflow = readFileSync('.github/workflows/ci.yml', 'utf8');
  const deploy = workflow.slice(workflow.indexOf('\n  deploy:'));
  assert.match(deploy, /npx convex deploy --yes/);
  assert.doesNotMatch(deploy, /convex import[^\n]*--table venues|api\/catalogue/);
});

test('activation publishes both OTA platforms and rollback restores both after a partial failure', (t) => {
  for (const failIos of [false, true]) {
    const root = mkdtempSync(path.join(tmpdir(), 'gaute-ota-deploy-'));
    t.after(() => rmSync(root, { recursive: true, force: true }));
    const app = path.join(root, 'app'),
      state = path.join(root, 'state');
    mkdirSync(path.join(state, 'backups'), { recursive: true });
    const old = path.join(app, 'releases/github-1-1-' + 'a'.repeat(40));
    const next = path.join(app, 'releases/github-2-1-' + 'b'.repeat(40));
    const write = (file: string, value: string) => {
      mkdirSync(path.dirname(file), { recursive: true });
      writeFileSync(file, value);
    };
    write(path.join(old, 'release.json'), JSON.stringify({ runNumber: 1, runAttempt: 1 }));
    write(path.join(next, 'release.json'), JSON.stringify({ runNumber: 2, runAttempt: 1 }));
    write(path.join(next, 'web/index.html'), 'Gaute');
    write(path.join(next, 'updates/assets/asset'), 'content addressed');
    mkdirSync(path.join(state, 'updates/assets'), { recursive: true });
    const previous: Record<string, string> = {};
    const approved = ANDROID_RUNTIME_COMPATIBILITY[0];
    const runtimeFor = (platform: string) =>
      platform === 'android' ? approved.publishedRuntime : 'ios-runtime';
    for (const platform of ['android', 'ios']) {
      const prefix = platform === 'ios' ? 'updates/ios' : 'updates';
      const payload = (id: string) =>
        JSON.stringify({
          manifest: JSON.stringify({
            id,
            runtimeVersion: runtimeFor(platform),
            metadata: {
              platform,
              ...(platform === 'android'
                ? { compatibleRuntimeVersions: [approved.installedRuntime] }
                : {}),
            },
            extra: { expoClient: { android: { package: 'dev.stef.gaute' } } },
            launchAsset: { hash: 'same-launch' },
            assets: [],
          }),
          signature: 'signed',
        });
      previous[platform] = payload('old-' + platform);
      for (const relative of ['current.json', 'runtimes/' + runtimeFor(platform) + '.json']) {
        write(path.join(state, prefix, relative), previous[platform]);
        write(path.join(next, prefix, relative), payload('new-' + platform));
      }
    }
    const aliasPayload = (id: string) =>
      JSON.stringify({
        manifest: JSON.stringify({
          id,
          runtimeVersion: approved.installedRuntime,
          metadata: {
            platform: 'android',
            compatibleNativeRuntimeVersion: approved.publishedRuntime,
          },
          extra: {
            expoClient: {
              runtimeVersion: approved.installedRuntime,
              android: { package: 'dev.stef.gaute' },
            },
          },
          launchAsset: { hash: 'same-launch' },
          assets: [],
        }),
        signature: 'signed-alias',
      });
    const aliasRelative = 'updates/runtimes/' + approved.installedRuntime + '.json';
    write(path.join(state, aliasRelative), aliasPayload('old-bridge'));
    write(path.join(next, aliasRelative), aliasPayload('new-bridge'));
    for (const name of ['update-runtime-plan.mjs', 'android-runtime-compatibility.mjs'])
      write(
        path.join(next, 'scripts/deploy', name),
        readFileSync('scripts/deploy/' + name, 'utf8'),
      );
    assert.deepEqual(updateRuntimePlan(path.join(next, 'updates')), [
      ['android', approved.publishedRuntime],
      ['android', approved.installedRuntime],
      ['ios', 'ios-runtime'],
    ]);
    const validAlias = readFileSync(path.join(next, aliasRelative), 'utf8');
    for (const invalid of [
      { metadata: { platform: 'ios', compatibleNativeRuntimeVersion: approved.publishedRuntime } },
      {
        metadata: { platform: 'android', compatibleNativeRuntimeVersion: 'unknown-future-runtime' },
      },
      { runtimeVersion: 'gaute-native-5' },
      { launchAsset: { hash: 'different-native-code' } },
    ]) {
      const payload = JSON.parse(validAlias);
      payload.manifest = JSON.stringify({ ...JSON.parse(payload.manifest), ...invalid });
      write(path.join(next, aliasRelative), JSON.stringify(payload));
      assert.throws(() => updateRuntimePlan(path.join(next, 'updates')), /Invalid audited/);
    }
    write(path.join(next, aliasRelative), validAlias);
    write(path.join(root, 'service.env'), 'GAUTE_WEB_DIR=previous\nGAUTE_APK_FILE=previous\n');
    mkdirSync(path.join(root, 'systemd'));
    symlinkSync(old, path.join(app, 'current'));
    for (const name of [
      'prune-releases.mjs',
      'gaute-release-cleanup.service',
      'gaute-release-cleanup.timer',
    ])
      write(path.join(next, 'scripts/deploy', name), 'fixture');
    const files: string[] = [];
    function collect(directory: string) {
      for (const entry of readdirSync(directory, { withFileTypes: true })) {
        const file = path.join(directory, entry.name);
        if (entry.isDirectory()) collect(file);
        else files.push(file);
      }
    }
    collect(next);
    write(
      path.join(next, 'SHA256SUMS'),
      files
        .map(
          (file) =>
            createHash('sha256').update(readFileSync(file)).digest('hex') +
            '  ' +
            path.relative(next, file),
        )
        .join('\n') + '\n',
    );
    const script = readFileSync('scripts/deploy/install-release.sh', 'utf8')
      .replaceAll('/opt/gaute', app)
      .replaceAll('/var/lib/gaute', state)
      .replaceAll('/etc/gaute/gaute.env', path.join(root, 'service.env'))
      .replaceAll('/etc/systemd/system/', path.join(root, 'systemd/'))
      .replaceAll('/usr/local/bin/node', process.execPath);
    assert.equal(script.includes('/opt/gaute'), false);
    write(path.join(root, 'activate.sh'), script);
    for (const [name, body] of Object.entries({
      sudo: '#!/bin/sh\nif [ "$1" = -n ]; then shift; fi\nexec "$@"\n',
      systemctl: '#!/bin/sh\nexit 0\n',
      curl: '#!/bin/sh\nexit 0\n',
      install:
        '#!/bin/sh\nif [ "$GAUTE_TEST_FAIL_IOS" = 1 ]; then case "$*" in *updates/ios/runtimes*) exit 23;; esac; fi\nexec /usr/bin/install "$@"\n',
    })) {
      const file = path.join(root, 'bin', name);
      write(file, body);
      chmodSync(file, 0o755);
    }
    const result = spawnSync('bash', [path.join(root, 'activate.sh'), next], {
      encoding: 'utf8',
      env: {
        ...process.env,
        PATH: path.join(root, 'bin') + path.delimiter + process.env.PATH,
        GAUTE_TEST_FAIL_IOS: failIos ? '1' : '0',
      },
    });
    assert.equal(result.status, failIos ? 1 : 0, result.stdout + result.stderr);
    assert.equal(readlinkSync(path.join(app, 'current')), failIos ? old : next);
    for (const platform of ['android', 'ios']) {
      const prefix = platform === 'ios' ? 'updates/ios' : 'updates';
      const current = readFileSync(path.join(state, prefix, 'current.json'), 'utf8');
      assert.equal(
        JSON.parse(JSON.parse(current).manifest).id,
        (failIos ? 'old-' : 'new-') + platform,
      );
      assert.equal(
        readFileSync(
          path.join(state, prefix, 'runtimes/' + runtimeFor(platform) + '.json'),
          'utf8',
        ),
        current,
      );
    }
    assert.equal(
      JSON.parse(JSON.parse(readFileSync(path.join(state, aliasRelative), 'utf8')).manifest).id,
      failIos ? 'old-bridge' : 'new-bridge',
    );
    assert.equal(existsSync(path.join(next, '.activated')), !failIos);
  }
});
